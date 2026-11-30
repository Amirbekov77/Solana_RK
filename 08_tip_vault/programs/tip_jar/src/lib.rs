//! Reworked Tip Jar implementation — same CPI and PDA behavior.
use anchor_lang::prelude::*;
use anchor_lang::system_program;

declare_id!("9WDzTpe9g8ifaqDQfwC24eXxMoQCttTafqP6wmfzPPXX");

pub const MAX_JAR_NAME_LEN: usize = 32;
pub const MAX_MESSAGE_LEN: usize = 128;

#[program]
pub mod tip_jar {
    use super::*;

    pub fn initialize_jar(ctx: Context<InitializeJar>, title: String) -> Result<()> {
        if title.trim().is_empty() {
            return err!(TipJarError::EmptyJarName);
        }
        if title.len() > MAX_JAR_NAME_LEN {
            return err!(TipJarError::JarNameTooLong);
        }

        let record = &mut ctx.accounts.jar;
        record.owner = ctx.accounts.owner.key();
        record.name = title;
        record.total_tips = 0;
        record.total_volume_lamports = 0;
        record.bump = ctx.bumps.jar;
        Ok(())
    }

    pub fn tip(ctx: Context<SendTip>, value: u64, note: String) -> Result<()> {
        if value == 0 {
            return err!(TipJarError::InvalidTipAmount);
        }
        if note.len() > MAX_MESSAGE_LEN {
            return err!(TipJarError::MessageTooLong);
        }

        let transfer_details = system_program::Transfer {
            from: ctx.accounts.tipper.to_account_info(),
            to: ctx.accounts.recipient.to_account_info(),
        };
        system_program::transfer(
            CpiContext::new(
                ctx.accounts.system_program.to_account_info(),
                transfer_details,
            ),
            value,
        )?;

        let jar_state = &mut ctx.accounts.jar;
        jar_state.total_tips = jar_state
            .total_tips
            .checked_add(1)
            .ok_or(TipJarError::ArithmeticOverflow)?;
        jar_state.total_volume_lamports = jar_state
            .total_volume_lamports
            .checked_add(value)
            .ok_or(TipJarError::ArithmeticOverflow)?;

        emit!(TipVaultEvent {
            jar: jar_state.key(),
            tipper: ctx.accounts.tipper.key(),
            recipient: ctx.accounts.recipient.key(),
            amount: value,
            message: note,
            total_tips: jar_state.total_tips,
            total_volume_lamports: jar_state.total_volume_lamports,
        });
        Ok(())
    }
}

#[derive(Accounts)]
#[instruction(title: String)]
pub struct InitializeJar<'info> {
    #[account(init, payer=owner, space=TipVaultRecord::SPACE,
      seeds=[b"tip_jar", owner.key().as_ref(), title.as_bytes()], bump)]
    pub jar: Account<'info, TipVaultRecord>,
    #[account(mut)]
    pub owner: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct SendTip<'info> {
    #[account(mut, seeds=[b"tip_jar", jar.owner.as_ref(), jar.name.as_bytes()], bump=jar.bump)]
    pub jar: Account<'info, TipVaultRecord>,
    #[account(mut)]
    pub tipper: Signer<'info>,
    /// CHECK: Matched against jar.owner below.
    #[account(mut, constraint=recipient.key()==jar.owner @ TipJarError::InvalidRecipient)]
    pub recipient: AccountInfo<'info>,
    pub system_program: Program<'info, System>,
}

#[account]
pub struct TipVaultRecord {
    pub owner: Pubkey,
    pub name: String,
    pub total_tips: u64,
    pub total_volume_lamports: u64,
    pub bump: u8,
}

impl TipVaultRecord {
    pub const SPACE: usize = 8 + 32 + (4 + MAX_JAR_NAME_LEN) + 8 + 8 + 1;
}

#[event]
pub struct TipVaultEvent {
    pub jar: Pubkey,
    pub tipper: Pubkey,
    pub recipient: Pubkey,
    pub amount: u64,
    pub message: String,
    pub total_tips: u64,
    pub total_volume_lamports: u64,
}

#[error_code]
pub enum TipJarError {
    #[msg("Jar name cannot be empty")]
    EmptyJarName,
    #[msg("Jar name exceeds 32 characters")]
    JarNameTooLong,
    #[msg("Message exceeds 128 characters")]
    MessageTooLong,
    #[msg("Tip amount must be greater than 0 lamports")]
    InvalidTipAmount,
    #[msg("Recipient does not match Jar owner")]
    InvalidRecipient,
    #[msg("Arithmetic overflow occurred")]
    ArithmeticOverflow,
}
