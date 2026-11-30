/**
 * Browser client for the creator_pay program: PDAs, account maps, reads and event decoding.
 * Mirrors ../../scripts/client.ts (kept separate so the app bundles a single copy of web3.js).
 */
import { AnchorProvider, BorshCoder, EventParser, Program, type Idl } from "@coral-xyz/anchor";
import { Connection, Keypair, PublicKey, SystemProgram } from "@solana/web3.js";
import { ASSOCIATED_TOKEN_PROGRAM_ID, TOKEN_2022_PROGRAM_ID, TOKEN_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import idlJson from "../idl/creator_pay.json";

export const IDL = idlJson as Idl;
export const PROGRAM_ID = new PublicKey((idlJson as any).address);
export const STABLE_DECIMALS = 6;
export const REWARD_DECIMALS = 6;
export const LAMPORTS_PER_SOL = 1_000_000_000;

const pda = (...seeds: Buffer[]) => PublicKey.findProgramAddressSync(seeds, PROGRAM_ID)[0];
export const PLATFORM = pda(Buffer.from("platform"));
export const REWARD_MINT = pda(Buffer.from("reward_mint"));
export const MINT_AUTHORITY = pda(Buffer.from("mint_authority"));
export const creatorPda = (authority: PublicKey) => pda(Buffer.from("creator"), authority.toBuffer());

/** Read-only program instance (no wallet needed for fetches). */
export function readOnlyProgram(connection: Connection): Program<any> {
  const dummy = Keypair.generate();
  const wallet = {
    publicKey: dummy.publicKey,
    signTransaction: async () => {
      throw new Error("read-only");
    },
    signAllTransactions: async () => {
      throw new Error("read-only");
    },
  };
  return new Program(IDL as any, new AnchorProvider(connection, wallet as any, { commitment: "confirmed" })) as Program<any>;
}

export interface CreatorView {
  pda: string;
  authority: string;
  handle: string;
  bio: string;
  totalTips: number;
  totalSolLamports: number;
  totalStableUnits: number;
  createdAt: number;
}

const toView = (pubkey: PublicKey, a: any): CreatorView => ({
  pda: pubkey.toBase58(),
  authority: a.authority.toBase58(),
  handle: a.handle,
  bio: a.bio,
  totalTips: a.totalTips.toNumber(),
  totalSolLamports: a.totalSolLamports.toNumber(),
  totalStableUnits: a.totalStableUnits.toNumber(),
  createdAt: a.createdAt.toNumber(),
});

/** The IDL is plain JSON (no generated types), so account namespaces are accessed dynamically. */
const accounts = (program: Program<any>) => program.account as any;

export async function fetchCreators(program: Program<any>): Promise<CreatorView[]> {
  const all: { publicKey: PublicKey; account: any }[] = await accounts(program).creator.all();
  return all.map((c) => toView(c.publicKey, c.account)).sort((a, b) => b.totalTips - a.totalTips);
}

export async function fetchCreator(program: Program<any>, authority: PublicKey): Promise<CreatorView | null> {
  const key = creatorPda(authority);
  const a = await accounts(program).creator.fetchNullable(key);
  return a ? toView(key, a) : null;
}

export async function fetchPlatform(program: Program<any>) {
  const p: any = await accounts(program).platform.fetchNullable(PLATFORM);
  return p ? { admin: p.admin as PublicKey, stableMint: p.stableMint as PublicKey, creators: p.creators.toNumber() as number } : null;
}

// ---------- account maps (same as scripts/client.ts) ----------
function rewardAccounts(tipper: PublicKey) {
  return {
    rewardMint: REWARD_MINT,
    mintAuthority: MINT_AUTHORITY,
    tipperRewardAccount: getAssociatedTokenAddressSync(REWARD_MINT, tipper),
    tokenProgram: TOKEN_PROGRAM_ID,
    associatedTokenProgram: ASSOCIATED_TOKEN_PROGRAM_ID,
    systemProgram: SystemProgram.programId,
  };
}

export const registerAccounts = (authority: PublicKey) => ({
  platform: PLATFORM,
  creator: creatorPda(authority),
  authority,
  systemProgram: SystemProgram.programId,
});

export const tipSolAccounts = (creatorAuthority: PublicKey, tipper: PublicKey) => ({
  platform: PLATFORM,
  creator: creatorPda(creatorAuthority),
  creatorWallet: creatorAuthority,
  tipper,
  ...rewardAccounts(tipper),
});

export const tipStableAccounts = (creatorAuthority: PublicKey, tipper: PublicKey, stableMint: PublicKey) => ({
  platform: PLATFORM,
  creator: creatorPda(creatorAuthority),
  stableMint,
  tipperStable: getAssociatedTokenAddressSync(stableMint, tipper, false, TOKEN_2022_PROGRAM_ID),
  creatorStable: getAssociatedTokenAddressSync(stableMint, creatorAuthority, false, TOKEN_2022_PROGRAM_ID),
  tipper,
  stableTokenProgram: TOKEN_2022_PROGRAM_ID,
  ...rewardAccounts(tipper),
});

// ---------- tips feed (Anchor events) ----------
export interface TipView {
  signature: string;
  blockTime: number | null;
  tipper: string;
  asset: "SOL" | "tUSD";
  amount: number; // human units
  reward: number;
  message: string;
}

export function parseTipEvents(logs: string[]): Omit<TipView, "signature" | "blockTime">[] {
  const parser = new EventParser(PROGRAM_ID, new BorshCoder(IDL));
  const out: Omit<TipView, "signature" | "blockTime">[] = [];
  for (const e of parser.parseLogs(logs)) {
    if (e.name !== "TipEvent") continue;
    const d: any = e.data;
    // Enum variants decode as { Sol: {} } / { Stable: {} } (IDL casing) — compare case-insensitively.
    const sol = Object.keys(d.asset)[0]?.toLowerCase() === "sol";
    out.push({
      tipper: d.tipper.toBase58(),
      asset: sol ? "SOL" : "tUSD",
      amount: Number(d.amount.toString()) / (sol ? LAMPORTS_PER_SOL : 10 ** STABLE_DECIMALS),
      reward: Number(d.reward_units.toString()) / 10 ** REWARD_DECIMALS,
      message: d.message,
    });
  }
  return out;
}

/** Latest tips for an address (a creator PDA, or the program for a global feed). */
export async function fetchTips(connection: Connection, address: PublicKey, limit = 20): Promise<TipView[]> {
  const sigs = await connection.getSignaturesForAddress(address, { limit });
  const out: TipView[] = [];
  for (const s of sigs.filter((x) => !x.err)) {
    const tx = await connection.getTransaction(s.signature, { maxSupportedTransactionVersion: 0, commitment: "confirmed" });
    for (const t of parseTipEvents(tx?.meta?.logMessages ?? [])) out.push({ signature: s.signature, blockTime: s.blockTime ?? null, ...t });
  }
  return out;
}

/** Decimal string → integer base units (exact). Same rule as week 13's toBaseUnits. */
export function toBaseUnits(amount: string, decimals: number): bigint {
  if (!/^\d+(\.\d+)?$/.test(amount)) throw new Error("Введите число, например 2.50");
  const [whole, frac = ""] = amount.split(".");
  if (frac.length > decimals) throw new Error(`Максимум ${decimals} знаков после запятой`);
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(frac.padEnd(decimals, "0") || "0");
}
