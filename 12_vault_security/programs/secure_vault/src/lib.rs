//! Reworked secure vault implementation — all original security checks preserved.
use anchor_lang::prelude::*;
use anchor_lang::system_program;
declare_id!("6igRCJBV2PQaEkVnLhLfe71tUsWdktA11dcebVKnCSEh");

#[program]
pub mod secure_vault {
    use super::*;

    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        ctx.accounts.config.admin = ctx.accounts.admin.key();
        ctx.accounts.config.bump = ctx.bumps.config;
        ctx.accounts.vault.bump = ctx.bumps.vault;
        Ok(())
    }

    pub fn open_ledger(ctx: Context<OpenLedger>) -> Result<()> {
        let holder = &mut ctx.accounts.ledger;
        holder.owner = ctx.accounts.owner.key();
        holder.balance = 0;
        holder.bump = ctx.bumps.ledger;
        Ok(())
    }

    pub fn deposit(ctx: Context<Deposit>, units: u64) -> Result<()> {
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.owner.to_account_info(),
                    to: ctx.accounts.vault.to_account_info(),
                },
            ),
            units,
        )?;
        let holder = &mut ctx.accounts.ledger;
        holder.balance = holder
            .balance
            .checked_add(units)
            .ok_or(VaultSecurityError::Overflow)?;
        ctx.accounts.vault.total_deposits = ctx
            .accounts
            .vault
            .total_deposits
            .checked_add(units)
            .ok_or(VaultSecurityError::Overflow)?;
        Ok(())
    }

    pub fn withdraw(ctx: Context<Withdraw>, units: u64) -> Result<()> {
        let holder = &mut ctx.accounts.ledger;
        require!(
            holder.balance >= units,
            VaultSecurityError::InsufficientBalance
        );
        holder.balance = holder
            .balance
            .checked_sub(units)
            .ok_or(VaultSecurityError::InsufficientBalance)?;
        ctx.accounts.vault.total_deposits = ctx
            .accounts
            .vault
            .total_deposits
            .checked_sub(units)
            .ok_or(VaultSecurityError::Overflow)?;
        shift_lamports(
            &ctx.accounts.vault.to_account_info(),
            &ctx.accounts.destination,
            units,
        )
    }

    pub fn transfer_credit(ctx: Context<TransferCredit>, units: u64) -> Result<()> {
        let source = &mut ctx.accounts.from_ledger;
        require!(
            source.balance >= units,
            VaultSecurityError::InsufficientBalance
        );
        source.balance = source
            .balance
            .checked_sub(units)
            .ok_or(VaultSecurityError::InsufficientBalance)?;
        let target = &mut ctx.accounts.to_ledger;
        target.balance = target
            .balance
            .checked_add(units)
            .ok_or(VaultSecurityError::Overflow)?;
        Ok(())
    }

    pub fn emergency_withdraw(ctx: Context<EmergencyWithdraw>, units: u64) -> Result<()> {
        shift_lamports(
            &ctx.accounts.vault.to_account_info(),
            &ctx.accounts.admin.to_account_info(),
            units,
        )
    }
}

fn shift_lamports(from: &AccountInfo, to: &AccountInfo, units: u64) -> Result<()> {
    **from.try_borrow_mut_lamports()? = from
        .lamports()
        .checked_sub(units)
        .ok_or(VaultSecurityError::InsufficientVaultFunds)?;
    **to.try_borrow_mut_lamports()? = to
        .lamports()
        .checked_add(units)
        .ok_or(VaultSecurityError::Overflow)?;
    Ok(())
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(init,payer=admin,space=8+Config::INIT_SPACE,seeds=[b"config"],bump)]
    pub config: Account<'info, Config>,
    #[account(init,payer=admin,space=8+Vault::INIT_SPACE,seeds=[b"vault"],bump)]
    pub vault: Account<'info, Vault>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct OpenLedger<'info> {
    #[account(init,payer=owner,space=8+MemberCredit::INIT_SPACE,seeds=[b"ledger",owner.key().as_ref()],bump)]
    pub ledger: Account<'info, MemberCredit>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut,seeds=[b"vault"],bump=vault.bump)]
    pub vault: Account<'info, Vault>,
    #[account(mut,seeds=[b"ledger",owner.key().as_ref()],bump=ledger.bump)]
    pub ledger: Account<'info, MemberCredit>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}
#[derive(Accounts)]
pub struct Withdraw<'info> {
    #[account(mut,seeds=[b"vault"],bump=vault.bump)]
    pub vault: Account<'info, Vault>,
    #[account(mut,seeds=[b"ledger",authority.key().as_ref()],bump=ledger.bump,constraint=ledger.owner==authority.key()@VaultSecurityError::Unauthorized)]
    pub ledger: Account<'info, MemberCredit>,
    pub authority: Signer<'info>,
    /// CHECK: Withdraw destination selected by signer.
    #[account(mut)]
    pub destination: UncheckedAccount<'info>,
}
#[derive(Accounts)]
pub struct TransferCredit<'info> {
    #[account(mut,seeds=[b"ledger",owner.key().as_ref()],bump=from_ledger.bump,has_one=owner)]
    pub from_ledger: Account<'info, MemberCredit>,
    #[account(mut,seeds=[b"ledger",to_ledger.owner.as_ref()],bump=to_ledger.bump)]
    pub to_ledger: Account<'info, MemberCredit>,
    pub owner: Signer<'info>,
}
#[derive(Accounts)]
pub struct EmergencyWithdraw<'info> {
    #[account(seeds=[b"config"],bump=config.bump,has_one=admin@VaultSecurityError::Unauthorized)]
    pub config: Account<'info, Config>,
    #[account(mut,seeds=[b"vault"],bump=vault.bump)]
    pub vault: Account<'info, Vault>,
    #[account(mut)]
    pub admin: Signer<'info>,
}

#[account]
#[derive(InitSpace)]
pub struct Config {
    pub admin: Pubkey,
    pub bump: u8,
}
#[account]
#[derive(InitSpace)]
pub struct Vault {
    pub total_deposits: u64,
    pub bump: u8,
}
#[account]
#[derive(InitSpace)]
pub struct MemberCredit {
    pub owner: Pubkey,
    pub balance: u64,
    pub bump: u8,
}
#[error_code]
pub enum VaultSecurityError {
    #[msg("Insufficient ledger balance")]
    InsufficientBalance,
    #[msg("Vault does not hold enough lamports")]
    InsufficientVaultFunds,
    #[msg("Unauthorized")]
    Unauthorized,
    #[msg("Arithmetic overflow")]
    Overflow,
}
