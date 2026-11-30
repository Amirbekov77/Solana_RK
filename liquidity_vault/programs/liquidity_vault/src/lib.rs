use anchor_lang::prelude::*;
use anchor_spl::{
    associated_token::AssociatedToken,
    token::{
        self, Burn, Mint, MintTo, Token, TokenAccount, TransferChecked,
    },
};

declare_id!("3HPSWsJ7eQC2twNqyjXajbVnhHma7yibFvPTRC8guVUq");

#[program]
pub mod liquidity_vault {
    use super::*;

    pub fn initialize_vault(ctx: Context<InitializeVault>) -> Result<()> {
        let vault = &mut ctx.accounts.vault;
        vault.admin = ctx.accounts.admin.key();
        vault.asset_mint = ctx.accounts.asset_mint.key();
        vault.share_mint = ctx.accounts.share_mint.key();
        vault.bump = ctx.bumps.vault;
        Ok(())
    }

    pub fn open_position(ctx: Context<OpenPosition>) -> Result<()> {
        let position = &mut ctx.accounts.position;
        position.authority = ctx.accounts.owner.key();
        position.total_deposited = 0;
        position.total_withdrawn = 0;
        position.bump = ctx.bumps.position;
        Ok(())
    }

    pub fn deposit(ctx: Context<Deposit>, amount: u64, min_shares_out: u64) -> Result<()> {
        require!(amount > 0, VaultError::ZeroAmount);

        let assets_before = ctx.accounts.vault_token.amount;
        let shares_before = ctx.accounts.share_mint.supply;
        let shares = quote_shares(amount, assets_before, shares_before)?;
        require!(shares > 0, VaultError::DepositTooSmall);
        require_minimum_output(shares, min_shares_out)?;

        token::transfer_checked(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.user_asset_account.to_account_info(),
                    mint: ctx.accounts.asset_mint.to_account_info(),
                    to: ctx.accounts.vault_token.to_account_info(),
                    authority: ctx.accounts.depositor.to_account_info(),
                },
            ),
            amount,
            ctx.accounts.asset_mint.decimals,
        )?;

        let vault_key = ctx.accounts.vault.key();
        let asset_mint_key = ctx.accounts.asset_mint.key();
        let bump = [ctx.accounts.vault.bump];
        let signer_seeds: &[&[u8]] = &[b"vault", asset_mint_key.as_ref(), &bump];
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.share_mint.to_account_info(),
                    to: ctx.accounts.user_share_account.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[signer_seeds],
            ),
            shares,
        )?;

        let position = &mut ctx.accounts.position;
        position.total_deposited = position
            .total_deposited
            .checked_add(amount)
            .ok_or(VaultError::ArithmeticOverflow)?;

        emit!(DepositEvent {
            vault: vault_key,
            user: ctx.accounts.depositor.key(),
            assets: amount,
            shares,
        });
        Ok(())
    }

    pub fn withdraw(ctx: Context<Withdraw>, shares: u64, min_assets_out: u64) -> Result<()> {
        require!(shares > 0, VaultError::ZeroAmount);
        require!(shares <= ctx.accounts.user_share_account.amount, VaultError::InsufficientShares);

        let supply = ctx.accounts.share_mint.supply;
        require!(supply > 0, VaultError::EmptyVault);
        let assets = if shares == supply {
            ctx.accounts.vault_token.amount
        } else {
            quote_assets(shares, ctx.accounts.vault_token.amount, supply)?
        };
        require!(assets > 0, VaultError::WithdrawalTooSmall);
        require_minimum_output(assets, min_assets_out)?;

        token::burn(
            CpiContext::new(
                ctx.accounts.token_program.to_account_info(),
                Burn {
                    mint: ctx.accounts.share_mint.to_account_info(),
                    from: ctx.accounts.user_share_account.to_account_info(),
                    authority: ctx.accounts.owner.to_account_info(),
                },
            ),
            shares,
        )?;

        let bump = [ctx.accounts.vault.bump];
        let asset_mint_key = ctx.accounts.asset_mint.key();
        let signer_seeds: &[&[u8]] = &[b"vault", asset_mint_key.as_ref(), &bump];
        token::transfer_checked(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.vault_token.to_account_info(),
                    mint: ctx.accounts.asset_mint.to_account_info(),
                    to: ctx.accounts.user_asset_account.to_account_info(),
                    authority: ctx.accounts.vault.to_account_info(),
                },
                &[signer_seeds],
            ),
            assets,
            ctx.accounts.asset_mint.decimals,
        )?;

        let position = &mut ctx.accounts.position;
        position.total_withdrawn = position
            .total_withdrawn
            .checked_add(assets)
            .ok_or(VaultError::ArithmeticOverflow)?;

        emit!(WithdrawEvent {
            vault: ctx.accounts.vault.key(),
            user: ctx.accounts.owner.key(),
            assets,
            shares,
        });
        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitializeVault<'info> {
    #[account(
        init,
        payer = admin,
        space = VaultState::SPACE,
        seeds = [b"vault", asset_mint.key().as_ref()],
        bump
    )]
    pub vault: Account<'info, VaultState>,
    #[account(
        init,
        payer = admin,
        seeds = [b"share_mint", vault.key().as_ref()],
        bump,
        mint::decimals = asset_mint.decimals,
        mint::authority = vault
    )]
    pub share_mint: Account<'info, Mint>,
    #[account(
        init,
        payer = admin,
        associated_token::mint = asset_mint,
        associated_token::authority = vault
    )]
    pub vault_token: Account<'info, TokenAccount>,
    pub asset_mint: Account<'info, Mint>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct OpenPosition<'info> {
    #[account(
        seeds = [b"vault", vault.asset_mint.as_ref()],
        bump = vault.bump
    )]
    pub vault: Account<'info, VaultState>,
    #[account(
        init,
        payer = owner,
        space = UserPosition::SPACE,
        seeds = [b"position", vault.key().as_ref(), owner.key().as_ref()],
        bump
    )]
    pub position: Account<'info, UserPosition>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(
        mut,
        seeds = [b"vault", asset_mint.key().as_ref()],
        bump = vault.bump,
        has_one = asset_mint,
        has_one = share_mint
    )]
    pub vault: Account<'info, VaultState>,
    #[account(
        mut,
        seeds = [b"share_mint", vault.key().as_ref()],
        bump,
        mint::authority = vault
    )]
    pub share_mint: Account<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = asset_mint,
        associated_token::authority = vault
    )]
    pub vault_token: Account<'info, TokenAccount>,
    pub asset_mint: Account<'info, Mint>,
    #[account(
        mut,
        token::mint = asset_mint,
        token::authority = depositor
    )]
    pub user_asset_account: Account<'info, TokenAccount>,
    #[account(
        init_if_needed,
        payer = depositor,
        associated_token::mint = share_mint,
        associated_token::authority = depositor
    )]
    pub user_share_account: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"position", vault.key().as_ref(), depositor.key().as_ref()],
        bump = position.bump,
        constraint = position.authority == depositor.key() @ VaultError::InvalidPositionOwner
    )]
    pub position: Account<'info, UserPosition>,
    #[account(mut)]
    pub depositor: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(
        mut,
        seeds = [b"vault", asset_mint.key().as_ref()],
        bump = vault.bump,
        has_one = asset_mint,
        has_one = share_mint
    )]
    pub vault: Account<'info, VaultState>,
    #[account(
        mut,
        seeds = [b"share_mint", vault.key().as_ref()],
        bump,
        mint::authority = vault
    )]
    pub share_mint: Account<'info, Mint>,
    #[account(
        mut,
        associated_token::mint = asset_mint,
        associated_token::authority = vault
    )]
    pub vault_token: Account<'info, TokenAccount>,
    pub asset_mint: Account<'info, Mint>,
    #[account(
        mut,
        token::mint = asset_mint,
        token::authority = owner
    )]
    pub user_asset_account: Account<'info, TokenAccount>,
    #[account(
        mut,
        associated_token::mint = share_mint,
        associated_token::authority = owner
    )]
    pub user_share_account: Account<'info, TokenAccount>,
    #[account(
        mut,
        seeds = [b"position", vault.key().as_ref(), owner.key().as_ref()],
        bump = position.bump,
        constraint = position.authority == owner.key() @ VaultError::InvalidPositionOwner
    )]
    pub position: Account<'info, UserPosition>,
    pub owner: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[account]
pub struct VaultState {
    pub admin: Pubkey,
    pub asset_mint: Pubkey,
    pub share_mint: Pubkey,
    pub bump: u8,
}

impl VaultState {
    pub const SPACE: usize = 8 + 32 + 32 + 32 + 1;
}

#[account]
pub struct UserPosition {
    pub authority: Pubkey,
    pub total_deposited: u64,
    pub total_withdrawn: u64,
    pub bump: u8,
}

impl UserPosition {
    pub const SPACE: usize = 8 + 32 + 8 + 8 + 1;
}

fn quote_shares(amount: u64, assets: u64, supply: u64) -> Result<u64> {
    if supply == 0 {
        return Ok(amount);
    }
    require!(assets > 0, VaultError::EmptyVault);
    let shares = (amount as u128)
        .checked_mul(supply as u128)
        .ok_or(VaultError::ArithmeticOverflow)?
        .checked_div(assets as u128)
        .ok_or(VaultError::ArithmeticOverflow)?;
    u64::try_from(shares).map_err(|_| error!(VaultError::ArithmeticOverflow))
}

fn quote_assets(shares: u64, assets: u64, supply: u64) -> Result<u64> {
    let amount = (shares as u128)
        .checked_mul(assets as u128)
        .ok_or(VaultError::ArithmeticOverflow)?
        .checked_div(supply as u128)
        .ok_or(VaultError::ArithmeticOverflow)?;
    u64::try_from(amount).map_err(|_| error!(VaultError::ArithmeticOverflow))
}

fn require_minimum_output(actual: u64, minimum: u64) -> Result<()> {
    require!(actual >= minimum, VaultError::SlippageExceeded);
    Ok(())
}

#[event]
pub struct DepositEvent {
    pub vault: Pubkey,
    pub user: Pubkey,
    pub assets: u64,
    pub shares: u64,
}

#[event]
pub struct WithdrawEvent {
    pub vault: Pubkey,
    pub user: Pubkey,
    pub assets: u64,
    pub shares: u64,
}

#[error_code]
pub enum VaultError {
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Deposit is too small to mint one share")]
    DepositTooSmall,
    #[msg("Withdrawal is too small to return one asset unit")]
    WithdrawalTooSmall,
    #[msg("Not enough share tokens")]
    InsufficientShares,
    #[msg("Vault has no outstanding shares")]
    EmptyVault,
    #[msg("User position does not belong to this wallet")]
    InvalidPositionOwner,
    #[msg("Arithmetic overflow")]
    ArithmeticOverflow,
    #[msg("Quoted output is below the caller's minimum")]
    SlippageExceeded,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn first_deposit_mints_one_share_per_asset_unit() {
        assert_eq!(quote_shares(25, 0, 0).unwrap(), 25);
    }

    #[test]
    fn later_deposits_preserve_proportional_ownership_after_yield() {
        assert_eq!(quote_shares(100, 1_100, 1_000).unwrap(), 90);
    }

    #[test]
    fn withdrawal_returns_proportional_assets() {
        assert_eq!(quote_assets(100, 1_100, 1_000).unwrap(), 110);
    }

    #[test]
    fn share_math_uses_wide_intermediates() {
        assert_eq!(quote_shares(u64::MAX, u64::MAX, u64::MAX).unwrap(), u64::MAX);
    }

    #[test]
    fn slippage_limits_accept_exact_quotes_and_reject_higher_minimums() {
        assert!(require_minimum_output(100, 100).is_ok());
        assert!(require_minimum_output(100, 101).is_err());
    }
}
