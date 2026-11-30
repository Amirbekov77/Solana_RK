//! Creator Pay — Capstone (weeks 14–16).
//!
//! A non-custodial tipping platform for creators. It brings the course modules together:
//!   • Creator profile PDA  [b"creator", authority]                     — weeks 6 & 8
//!   • SOL tips via System Program CPI, USD-priced off-chain with Pyth   — weeks 8 & 9
//!   • Stablecoin tips via token_interface::transfer_checked (Token-2022) — weeks 7 & 13
//!   • Reward token minted by a PDA mint authority (invoke_signed)       — week 11
//!   • Security checklist from the exploit lab                           — week 12
//!       Signer on every actor, seeds + has_one on every user account, typed Account<T> everywhere,
//!       checked arithmetic, input length limits, explicit mint/owner constraints on token accounts.
//!
//! Funds never sit in the program: tips go straight from the fan's wallet to the creator's wallet.
use anchor_lang::prelude::*;
use anchor_lang::system_program;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount};
use anchor_spl::token_interface::{
    self, Mint as IMint, TokenAccount as ITokenAccount, TokenInterface, TransferChecked,
};

declare_id!("Fv3WvmspvcUCd7HJ8Kb2NeNvmTXmuEFvF2qVZqBsRQkV");

pub const MAX_HANDLE_LEN: usize = 32;
pub const MAX_BIO_LEN: usize = 160;
pub const MAX_MESSAGE_LEN: usize = 140;
pub const REWARD_DECIMALS: u8 = 6;
pub const REWARD_TOKENS_PER_SOL: u64 = 100;

pub const PLATFORM_SEED: &[u8] = b"platform";
pub const CREATOR_SEED: &[u8] = b"creator";
pub const REWARD_MINT_SEED: &[u8] = b"reward_mint";
pub const MINT_AUTHORITY_SEED: &[u8] = b"mint_authority";

#[program]
pub mod creator_pay {
    use super::*;

    pub fn init_platform(ctx: Context<InitPlatform>) -> Result<()> {
        let p = &mut ctx.accounts.platform;
        p.admin = ctx.accounts.admin.key();
        p.reward_mint = ctx.accounts.reward_mint.key();
        p.stable_mint = ctx.accounts.stable_mint.key();
        p.creators = 0;
        p.bump = ctx.bumps.platform;
        p.mint_authority_bump = ctx.bumps.mint_authority;
        Ok(())
    }

    pub fn register_creator(ctx: Context<RegisterCreator>, handle: String, bio: String) -> Result<()> {
        validate_handle(&handle)?;
        require!(bio.len() <= MAX_BIO_LEN, CreatorPayError::BioTooLong);

        let c = &mut ctx.accounts.creator;
        c.authority = ctx.accounts.authority.key();
        c.handle = handle;
        c.bio = bio;
        c.total_tips = 0;
        c.total_sol_lamports = 0;
        c.total_stable_units = 0;
        c.created_at = Clock::get()?.unix_timestamp;
        c.bump = ctx.bumps.creator;

        let p = &mut ctx.accounts.platform;
        p.creators = p.creators.checked_add(1).ok_or(CreatorPayError::Overflow)?;
        emit!(CreatorRegistered { creator: c.key(), authority: c.authority, handle: c.handle.clone() });
        Ok(())
    }

    pub fn update_profile(ctx: Context<UpdateProfile>, bio: String) -> Result<()> {
        require!(bio.len() <= MAX_BIO_LEN, CreatorPayError::BioTooLong);
        ctx.accounts.creator.bio = bio;
        Ok(())
    }

    pub fn tip_sol(ctx: Context<TipSol>, lamports: u64, message: String) -> Result<()> {
        require!(lamports > 0, CreatorPayError::ZeroAmount);
        require!(
            message.len() <= MAX_MESSAGE_LEN,
            CreatorPayError::MessageTooLong
        );

        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                system_program::Transfer {
                    from: ctx.accounts.tipper.to_account_info(),
                    to: ctx.accounts.creator_wallet.to_account_info(),
                },
            ),
            lamports,
        )?;

        // 100 reward tokens per SOL: units = lamports * 100 * 10^6 / 10^9
        let reward = mul_div(lamports, REWARD_TOKENS_PER_SOL * 10u64.pow(REWARD_DECIMALS as u32), 1_000_000_000)?;
        let a = &ctx.accounts;
        mint_reward(&a.token_program, &a.reward_mint, &a.tipper_reward_account, &a.mint_authority, a.platform.mint_authority_bump, reward)?;

        let c = &mut ctx.accounts.creator;
        c.total_tips = c.total_tips.checked_add(1).ok_or(CreatorPayError::Overflow)?;
        c.total_sol_lamports = c.total_sol_lamports.checked_add(lamports).ok_or(CreatorPayError::Overflow)?;
        emit!(TipEvent {
            creator: c.key(),
            tipper: ctx.accounts.tipper.key(),
            asset: TipAsset::Sol,
            amount: lamports,
            reward_units: reward,
            message,
            total_tips: c.total_tips,
        });
        Ok(())
    }

    pub fn tip_stable(ctx: Context<TipStable>, amount: u64, message: String) -> Result<()> {
        require!(amount > 0, CreatorPayError::ZeroAmount);
        require!(
            message.len() <= MAX_MESSAGE_LEN,
            CreatorPayError::MessageTooLong
        );

        let mint = &ctx.accounts.stable_mint;
        token_interface::transfer_checked(
            CpiContext::new(
                ctx.accounts.stable_token_program.to_account_info(),
                TransferChecked {
                    from: ctx.accounts.tipper_stable.to_account_info(),
                    mint: mint.to_account_info(),
                    to: ctx.accounts.creator_stable.to_account_info(),
                    authority: ctx.accounts.tipper.to_account_info(),
                },
            ),
            amount,
            mint.decimals,
        )?;

        // 1 reward token per 1 stablecoin unit, normalized to the reward mint's decimals.
        let reward = mul_div(amount, 10u64.pow(REWARD_DECIMALS as u32), 10u64.pow(mint.decimals as u32))?;
        let a = &ctx.accounts;
        mint_reward(&a.token_program, &a.reward_mint, &a.tipper_reward_account, &a.mint_authority, a.platform.mint_authority_bump, reward)?;

        let c = &mut ctx.accounts.creator;
        c.total_tips = c.total_tips.checked_add(1).ok_or(CreatorPayError::Overflow)?;
        c.total_stable_units = c.total_stable_units.checked_add(amount).ok_or(CreatorPayError::Overflow)?;
        emit!(TipEvent {
            creator: c.key(),
            tipper: ctx.accounts.tipper.key(),
            asset: TipAsset::Stable,
            amount,
            reward_units: reward,
            message,
            total_tips: c.total_tips,
        });
        Ok(())
    }
}

// ----------------------------------------------------------------------------------------------
// Helpers
// ----------------------------------------------------------------------------------------------

pub fn mul_div(a: u64, mul: u64, div: u64) -> Result<u64> {
    let v = (a as u128)
        .checked_mul(mul as u128)
        .ok_or(CreatorPayError::Overflow)?
        / div as u128;
    u64::try_from(v).map_err(|_| error!(CreatorPayError::Overflow))
}

/// Handles are lowercase ASCII letters, digits, '-' and '_' (URL-safe, no homoglyph tricks).
pub fn validate_handle(handle: &str) -> Result<()> {
    require!(!handle.is_empty(), CreatorPayError::InvalidHandle);
    require!(
        handle.len() <= MAX_HANDLE_LEN,
        CreatorPayError::HandleTooLong
    );
    require!(
        handle
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'_'),
        CreatorPayError::InvalidHandle
    );
    Ok(())
}

fn mint_reward<'info>(
    token_program: &Program<'info, Token>,
    reward_mint: &Account<'info, Mint>,
    to: &Account<'info, TokenAccount>,
    mint_authority: &UncheckedAccount<'info>,
    mint_authority_bump: u8,
    amount: u64,
) -> Result<()> {
    if amount == 0 {
        return Ok(()); // dust tips are allowed, they just earn nothing
    }
    let bump = [mint_authority_bump];
    let seeds: &[&[&[u8]]] = &[&[MINT_AUTHORITY_SEED, &bump]];
    token::mint_to(
        CpiContext::new_with_signer(
            token_program.to_account_info(),
            MintTo {
                mint: reward_mint.to_account_info(),
                to: to.to_account_info(),
                authority: mint_authority.to_account_info(),
            },
            seeds,
        ),
        amount,
    )
}

// ----------------------------------------------------------------------------------------------
// Accounts
// ----------------------------------------------------------------------------------------------

#[derive(Accounts)]
pub struct InitPlatform<'info> {
    #[account(init, payer = admin, space = 8 + Platform::INIT_SPACE, seeds = [PLATFORM_SEED], bump)]
    pub platform: Account<'info, Platform>,

    #[account(
        init,
        payer = admin,
        seeds = [REWARD_MINT_SEED],
        bump,
        mint::decimals = REWARD_DECIMALS,
        mint::authority = mint_authority,
    )]
    pub reward_mint: Account<'info, Mint>,

    /// CHECK: data-less PDA used only as the reward mint authority.
    #[account(seeds = [MINT_AUTHORITY_SEED], bump)]
    pub mint_authority: UncheckedAccount<'info>,

    /// The accepted stablecoin (SPL Token or Token-2022), e.g. tUSD from week 13.
    pub stable_mint: InterfaceAccount<'info, IMint>,

    #[account(mut)]
    pub admin: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct RegisterCreator<'info> {
    #[account(mut, seeds = [PLATFORM_SEED], bump = platform.bump)]
    pub platform: Account<'info, Platform>,

    // `init` makes registration one-per-wallet: a second call fails because the PDA already exists.
    #[account(init, payer = authority, space = 8 + Creator::INIT_SPACE, seeds = [CREATOR_SEED, authority.key().as_ref()], bump)]
    pub creator: Account<'info, Creator>,

    #[account(mut)]
    pub authority: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct UpdateProfile<'info> {
    #[account(mut, seeds = [CREATOR_SEED, authority.key().as_ref()], bump = creator.bump, has_one = authority @ CreatorPayError::Unauthorized)]
    pub creator: Account<'info, Creator>,
    pub authority: Signer<'info>,
}

#[derive(Accounts)]
pub struct TipSol<'info> {
    #[account(seeds = [PLATFORM_SEED], bump = platform.bump, has_one = reward_mint)]
    pub platform: Account<'info, Platform>,

    #[account(mut, seeds = [CREATOR_SEED, creator.authority.as_ref()], bump = creator.bump)]
    pub creator: Account<'info, Creator>,

    /// CHECK: the creator's wallet; must equal creator.authority (no redirect of funds).
    #[account(mut, address = creator.authority @ CreatorPayError::InvalidRecipient)]
    pub creator_wallet: UncheckedAccount<'info>,

    #[account(mut)]
    pub tipper: Signer<'info>,

    #[account(mut, seeds = [REWARD_MINT_SEED], bump)]
    pub reward_mint: Account<'info, Mint>,

    /// CHECK: PDA mint authority, verified by seeds.
    #[account(seeds = [MINT_AUTHORITY_SEED], bump = platform.mint_authority_bump)]
    pub mint_authority: UncheckedAccount<'info>,

    #[account(
        init_if_needed,
        payer = tipper,
        associated_token::mint = reward_mint,
        associated_token::authority = tipper,
        associated_token::token_program = token_program,
    )]
    pub tipper_reward_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TipStable<'info> {
    #[account(seeds = [PLATFORM_SEED], bump = platform.bump, has_one = reward_mint, has_one = stable_mint)]
    pub platform: Account<'info, Platform>,

    #[account(mut, seeds = [CREATOR_SEED, creator.authority.as_ref()], bump = creator.bump)]
    pub creator: Account<'info, Creator>,

    #[account(mint::token_program = stable_token_program)]
    pub stable_mint: InterfaceAccount<'info, IMint>,

    #[account(mut, token::mint = stable_mint, token::authority = tipper, token::token_program = stable_token_program)]
    pub tipper_stable: InterfaceAccount<'info, ITokenAccount>,

    #[account(
        mut,
        token::mint = stable_mint,
        token::authority = creator.authority, // wrong owner → ConstraintTokenOwner
        token::token_program = stable_token_program,
    )]
    pub creator_stable: InterfaceAccount<'info, ITokenAccount>,

    #[account(mut)]
    pub tipper: Signer<'info>,

    pub stable_token_program: Interface<'info, TokenInterface>,

    #[account(mut, seeds = [REWARD_MINT_SEED], bump)]
    pub reward_mint: Account<'info, Mint>,

    /// CHECK: PDA mint authority, verified by seeds.
    #[account(seeds = [MINT_AUTHORITY_SEED], bump = platform.mint_authority_bump)]
    pub mint_authority: UncheckedAccount<'info>,

    #[account(
        init_if_needed,
        payer = tipper,
        associated_token::mint = reward_mint,
        associated_token::authority = tipper,
        associated_token::token_program = token_program,
    )]
    pub tipper_reward_account: Account<'info, TokenAccount>,

    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

// ----------------------------------------------------------------------------------------------
// State, events, errors
// ----------------------------------------------------------------------------------------------

#[account]
#[derive(InitSpace)]
pub struct Platform {
    pub admin: Pubkey,
    pub reward_mint: Pubkey,
    pub stable_mint: Pubkey,
    pub creators: u64,
    pub bump: u8,
    pub mint_authority_bump: u8,
}

#[account]
#[derive(InitSpace)]
pub struct Creator {
    pub authority: Pubkey,
    #[max_len(MAX_HANDLE_LEN)]
    pub handle: String,
    #[max_len(MAX_BIO_LEN)]
    pub bio: String,
    pub total_tips: u64,
    pub total_sol_lamports: u64,
    pub total_stable_units: u64,
    pub created_at: i64,
    pub bump: u8,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq)]
pub enum TipAsset {
    Sol,
    Stable,
}

#[event]
pub struct CreatorRegistered {
    pub creator: Pubkey,
    pub authority: Pubkey,
    pub handle: String,
}

#[event]
pub struct TipEvent {
    pub creator: Pubkey,
    pub tipper: Pubkey,
    pub asset: TipAsset,
    pub amount: u64,
    pub reward_units: u64,
    pub message: String,
    pub total_tips: u64,
}

#[error_code]
pub enum CreatorPayError {
    #[msg("Handle must be 1-32 chars of a-z, 0-9, '-' or '_'")]
    InvalidHandle,
    #[msg("Handle exceeds 32 characters")]
    HandleTooLong,
    #[msg("Bio exceeds 160 characters")]
    BioTooLong,
    #[msg("Message exceeds 140 characters")]
    MessageTooLong,
    #[msg("Amount must be greater than zero")]
    ZeroAmount,
    #[msg("Recipient does not belong to the creator")]
    InvalidRecipient,
    #[msg("Only the profile owner can do this")]
    Unauthorized,
    #[msg("Arithmetic overflow")]
    Overflow,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewards_math() {
        let per_sol = REWARD_TOKENS_PER_SOL * 10u64.pow(REWARD_DECIMALS as u32);
        assert_eq!(
            mul_div(1_000_000_000, per_sol, 1_000_000_000).unwrap(),
            100_000_000
        );
        assert_eq!(
            mul_div(25_000_000, 1_000_000, 1_000_000).unwrap(),
            25_000_000
        ); // 25 tUSD (6 dp) → 25 RWD
        assert_eq!(
            mul_div(25_000_000_000, 1_000_000, 1_000_000_000).unwrap(),
            25_000_000
        ); // 25 units of a 9-dp coin
        assert!(mul_div(u64::MAX, u64::MAX, 1).is_err());
    }

    #[test]
    fn handles() {
        assert!(validate_handle("alice_dev-01").is_ok());
        assert!(validate_handle("").is_err());
        assert!(validate_handle("Alice").is_err());
        assert!(validate_handle("аlice").is_err()); // Cyrillic 'а' homoglyph
        assert!(validate_handle(&"a".repeat(33)).is_err());
    }
}
