/**
 * Shared client helpers for creator_pay (used by tests, seed_demo.ts and faucet.ts).
 * PDA derivation and account maps live in one place so the tests exercise exactly what the app uses.
 */
import { Connection, Keypair, PublicKey, SystemProgram, Transaction, sendAndConfirmTransaction } from "@solana/web3.js";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  AccountState,
  ExtensionType,
  TOKEN_2022_PROGRAM_ID,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountIdempotent,
  createInitializeDefaultAccountStateInstruction,
  createInitializeMintInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMintLen,
  mintTo,
  thawAccount,
} from "@solana/spl-token";

export const STABLE_DECIMALS = 6;

const pda = (programId: PublicKey, ...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, programId)[0];

export function pdas(programId: PublicKey) {
  return {
    platform: pda(programId, Buffer.from("platform")),
    rewardMint: pda(programId, Buffer.from("reward_mint")),
    mintAuthority: pda(programId, Buffer.from("mint_authority")),
  };
}

export const creatorPda = (programId: PublicKey, authority: PublicKey) =>
  pda(programId, Buffer.from("creator"), authority.toBuffer());

export function registerAccounts(programId: PublicKey, authority: PublicKey) {
  return {
    platform: pdas(programId).platform,
    creator: creatorPda(programId, authority),
    authority,
    systemProgram: SystemProgram.programId,
  };
}

function rewardAccounts(programId: PublicKey, tipper: PublicKey) {
  const { rewardMint, mintAuthority } = pdas(programId);
  return {
    rewardMint,
    mintAuthority,
    tipperRewardAccount: getAssociatedTokenAddressSync(rewardMint, tipper),
    tokenProgram: TOKEN_PROGRAM_ID,
    associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
  };
}

export function tipSolAccounts(programId: PublicKey, creatorAuthority: PublicKey, tipper: PublicKey) {
  return {
    platform: pdas(programId).platform,
    creator: creatorPda(programId, creatorAuthority),
    creatorWallet: creatorAuthority,
    tipper,
    ...rewardAccounts(programId, tipper),
  };
}

export function tipStableAccounts(programId: PublicKey, creatorAuthority: PublicKey, tipper: PublicKey, stableMint: PublicKey) {
  return {
    platform: pdas(programId).platform,
    creator: creatorPda(programId, creatorAuthority),
    stableMint,
    tipperStable: getAssociatedTokenAddressSync(stableMint, tipper, false, TOKEN_2022_PROGRAM_ID),
    creatorStable: getAssociatedTokenAddressSync(stableMint, creatorAuthority, false, TOKEN_2022_PROGRAM_ID),
    tipper,
    stableTokenProgram: TOKEN_2022_PROGRAM_ID,
    ...rewardAccounts(programId, tipper),
  };
}

/** Week 13 design, reduced: Token-2022 stablecoin whose accounts are frozen until the issuer thaws (KYC). */
export async function createStablecoin(connection: Connection, issuer: Keypair): Promise<PublicKey> {
  const mint = Keypair.generate();
  const space = getMintLen([ExtensionType.DefaultAccountState]);
  const lamports = await connection.getMinimumBalanceForRentExemption(space);
  await sendAndConfirmTransaction(
    connection,
    new Transaction().add(
      SystemProgram.createAccount({ fromPubkey: issuer.publicKey, newAccountPubkey: mint.publicKey, space, lamports, programId: TOKEN_2022_PROGRAM_ID }),
      createInitializeDefaultAccountStateInstruction(mint.publicKey, AccountState.Frozen, TOKEN_2022_PROGRAM_ID),
      createInitializeMintInstruction(mint.publicKey, STABLE_DECIMALS, issuer.publicKey, issuer.publicKey, TOKEN_2022_PROGRAM_ID)
    ),
    [issuer, mint],
    { commitment: "confirmed" }
  );
  return mint.publicKey;
}

/** KYC-approve `owner` (create + thaw their ATA) and mint `amount` base units to it. */
export async function fundStable(connection: Connection, issuer: Keypair, mint: PublicKey, owner: PublicKey, amount: bigint) {
  const ata = await createAssociatedTokenAccountIdempotent(connection, issuer, mint, owner, { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
  const acc = await getAccount(connection, ata, "confirmed", TOKEN_2022_PROGRAM_ID);
  if (acc.isFrozen) await thawAccount(connection, issuer, ata, mint, issuer, [], { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
  if (amount > 0n) await mintTo(connection, issuer, mint, ata, issuer, amount, [], { commitment: "confirmed" }, TOKEN_2022_PROGRAM_ID);
  return ata;
}
