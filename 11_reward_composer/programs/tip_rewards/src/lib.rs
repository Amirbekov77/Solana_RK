//! Reworked reward composition — same nested CPI flow and PDA mint authority.
use anchor_lang::prelude::*;
use anchor_spl::associated_token::AssociatedToken;
use anchor_spl::token::{self, Mint, MintTo, Token, TokenAccount};
use tip_jar::cpi::accounts::SendTip;
use tip_jar::program::TipJar;
use tip_jar::TipVaultRecord;

declare_id!("CQvQzgw8V9rFgAqmBS4E1qNCgQMHe7agWXhkKNwgZs8r");
pub const REWARD_DECIMALS: u8 = 6;
pub const REWARD_TOKENS_PER_SOL: u64 = 100;
pub const CONFIG_SEED: &[u8] = b"config";
pub const REWARD_MINT_SEED: &[u8] = b"reward_mint";
pub const MINT_AUTHORITY_SEED: &[u8] = b"mint_authority";

pub fn calculateRewardUnits(lamports: u64) -> Result<u64> {
    let scale = REWARD_TOKENS_PER_SOL as u128 * 10u128.pow(REWARD_DECIMALS as u32);
    let result = (lamports as u128)
        .checked_mul(scale)
        .ok_or(RewardComposerError::ArithmeticOverflow)?
        / 1_000_000_000u128;
    u64::try_from(result).map_err(|_| error!(RewardComposerError::ArithmeticOverflow))
}

#[program]
pub mod tip_rewards {
    use super::*;

    pub fn init_rewards(ctx: Context<InitRewards>) -> Result<()> {
        let setup = &mut ctx.accounts.config;
        setup.admin = ctx.accounts.admin.key();
        setup.reward_mint = ctx.accounts.reward_mint.key();
        setup.total_tips_routed = 0;
        setup.total_lamports_routed = 0;
        setup.total_rewards_minted = 0;
        setup.bump = ctx.bumps.config;
        setup.mint_authority_bump = ctx.bumps.mint_authority;
        Ok(())
    }

    pub fn tip_with_reward(ctx: Context<TipWithReward>, lamports: u64, note: String) -> Result<()> {
        let incentive = calculateRewardUnits(lamports)?;
        require!(incentive > 0, RewardComposerError::TipTooSmall);

        tip_jar::cpi::tip(
            CpiContext::new(
                ctx.accounts.tip_jar_program.to_account_info(),
                SendTip {
                    jar: ctx.accounts.jar.to_account_info(),
                    tipper: ctx.accounts.tipper.to_account_info(),
                    recipient: ctx.accounts.recipient.to_account_info(),
                    system_program: ctx.accounts.system_program.to_account_info(),
                },
            ),
            lamports,
            note,
        )?;

        let authority_bump = [ctx.accounts.config.mint_authority_bump];
        let signing_seeds: &[&[&[u8]]] = &[&[MINT_AUTHORITY_SEED, &authority_bump]];
        token::mint_to(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.to_account_info(),
                MintTo {
                    mint: ctx.accounts.reward_mint.to_account_info(),
                    to: ctx.accounts.tipper_reward_account.to_account_info(),
                    authority: ctx.accounts.mint_authority.to_account_info(),
                },
                signing_seeds,
            ),
            incentive,
        )?;

        let setup = &mut ctx.accounts.config;
        setup.total_tips_routed = setup
            .total_tips_routed
            .checked_add(1)
            .ok_or(RewardComposerError::ArithmeticOverflow)?;
        setup.total_lamports_routed = setup
            .total_lamports_routed
            .checked_add(lamports)
            .ok_or(RewardComposerError::ArithmeticOverflow)?;
        setup.total_rewards_minted = setup
            .total_rewards_minted
            .checked_add(incentive)
            .ok_or(RewardComposerError::ArithmeticOverflow)?;

        emit!(IncentiveMintEvent {
            tipper: ctx.accounts.tipper.key(),
            jar: ctx.accounts.jar.key(),
            tip_lamports: lamports,
            reward_units: incentive,
        });
        Ok(())
    }
}

#[derive(Accounts)]
pub struct InitRewards<'info> {
    #[account(init,payer=admin,space=RewardRegistry::SPACE,seeds=[CONFIG_SEED],bump)]
    pub config: Account<'info, RewardRegistry>,
    #[account(init,payer=admin,seeds=[REWARD_MINT_SEED],bump,mint::decimals=REWARD_DECIMALS,mint::authority=mint_authority)]
    pub reward_mint: Account<'info, Mint>,
    /// CHECK: PDA mint authority.
    #[account(seeds=[MINT_AUTHORITY_SEED],bump)]
    pub mint_authority: UncheckedAccount<'info>,
    #[account(mut)]
    pub admin: Signer<'info>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct TipWithReward<'info> {
    #[account(mut,seeds=[CONFIG_SEED],bump=config.bump,has_one=reward_mint)]
    pub config: Account<'info, RewardRegistry>,
    #[account(mut)]
    pub jar: Account<'info, TipVaultRecord>,
    /// CHECK: Bound to the jar owner in the instruction.
    #[account(mut,address=jar.owner @ RewardComposerError::InvalidRecipient)]
    pub recipient: UncheckedAccount<'info>,
    #[account(mut)]
    pub tipper: Signer<'info>,
    #[account(mut,seeds=[REWARD_MINT_SEED],bump)]
    pub reward_mint: Account<'info, Mint>,
    /// CHECK: Verified by PDA seeds.
    #[account(seeds=[MINT_AUTHORITY_SEED],bump=config.mint_authority_bump)]
    pub mint_authority: UncheckedAccount<'info>,
    #[account(init_if_needed,payer=tipper,associated_token::mint=reward_mint,associated_token::authority=tipper)]
    pub tipper_reward_account: Account<'info, TokenAccount>,
    pub tip_jar_program: Program<'info, TipJar>,
    pub token_program: Program<'info, Token>,
    pub associated_token_program: Program<'info, AssociatedToken>,
    pub system_program: Program<'info, System>,
}

#[account]
pub struct RewardRegistry {
    pub admin: Pubkey,
    pub reward_mint: Pubkey,
    pub total_tips_routed: u64,
    pub total_lamports_routed: u64,
    pub total_rewards_minted: u64,
    pub bump: u8,
    pub mint_authority_bump: u8,
}
impl RewardRegistry {
    pub const SPACE: usize = 8 + 32 + 32 + 8 + 8 + 8 + 1 + 1;
}
#[event]
pub struct IncentiveMintEvent {
    pub tipper: Pubkey,
    pub jar: Pubkey,
    pub tip_lamports: u64,
    pub reward_units: u64,
}
#[error_code]
pub enum RewardComposerError {
    #[msg("Tip is too small to earn any reward")]
    TipTooSmall,
    #[msg("Recipient does not match the jar owner")]
    InvalidRecipient,
    #[msg("Arithmetic overflow")]
    ArithmeticOverflow,
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn reward_math() {
        assert_eq!(calculateRewardUnits(1_000_000_000).unwrap(), 100_000_000);
        assert_eq!(calculateRewardUnits(500_000_000).unwrap(), 50_000_000);
        assert_eq!(calculateRewardUnits(9).unwrap(), 0);
    }
}
