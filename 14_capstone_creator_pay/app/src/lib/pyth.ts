/**
 * SOL/USD from the Pyth on-chain push oracle (mainnet, read-only) — same decoder as week 9
 * (09_defi_integration/src/defi.ts), plus the USD → lamports conversion and slippage guard.
 */
import { Connection, PublicKey } from "@solana/web3.js";

export const PYTH_SOL_USD_ACCOUNT = new PublicKey("7UVimffxr9ow1uXYxsr4LHAcV58mLzhmwaeKvJ1pjLiE");
export const PYTH_SOL_USD_FEED_ID = "ef0d8b6fda2ceba41da15d4095d1da392a0d2f8ed0c6c7bc0f4cfac8c280b56d";
/** Dev: same-origin Vite proxy (see vite.config.ts); production: VITE_MAINNET_RPC (keyed provider). */
export const MAINNET_RPC: string =
  (import.meta as any).env?.VITE_MAINNET_RPC ??
  (typeof window !== "undefined" ? `${window.location.origin}/mainnet-rpc` : "https://api.mainnet-beta.solana.com");

export interface PythPrice {
  price: bigint;
  conf: bigint;
  exponent: number;
  publishTime: number;
  usd: number;
}

export function decodePriceUpdateV2(data: Uint8Array): PythPrice & { feedId: string; verification: "Full" | "Partial" } {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  let o = 8 + 32;
  const tag = data[o];
  if (tag !== 0 && tag !== 1) throw new Error(`Unknown verification level ${tag}`);
  o += tag === 0 ? 2 : 1;
  const feedId = Array.from(data.subarray(o, o + 32), (b) => b.toString(16).padStart(2, "0")).join("");
  o += 32;
  const price = view.getBigInt64(o, true);
  const conf = view.getBigUint64(o + 8, true);
  const exponent = view.getInt32(o + 16, true);
  const publishTime = Number(view.getBigInt64(o + 20, true));
  return { feedId, verification: tag === 1 ? "Full" : "Partial", price, conf, exponent, publishTime, usd: Number(price) * 10 ** exponent };
}

export async function fetchSolUsd(maxAgeSeconds = 120): Promise<PythPrice> {
  const info = await new Connection(MAINNET_RPC).getAccountInfo(PYTH_SOL_USD_ACCOUNT);
  if (!info) throw new Error("Pyth account not found");
  const p = decodePriceUpdateV2(info.data);
  if (p.feedId !== PYTH_SOL_USD_FEED_ID || p.verification !== "Full") throw new Error("Unexpected Pyth feed");
  if (Date.now() / 1000 - p.publishTime > maxAgeSeconds) throw new Error("Цена Pyth устарела");
  if (Number(p.conf) / Number(p.price) > 0.01) throw new Error("Слишком широкий доверительный интервал цены");
  return p;
}

/** lamports = cents * 1e9 * 10^-exp / (price * 100), rounded down. */
export function usdToLamports(usdCents: bigint, p: Pick<PythPrice, "price" | "exponent">): bigint {
  return (usdCents * 1_000_000_000n * 10n ** BigInt(-p.exponent)) / (p.price * 100n);
}

/** Abort if the fresh quote costs more than the quote the user saw + slippageBps. */
export function withinSlippage(quotedLamports: bigint, freshLamports: bigint, slippageBps: number): boolean {
  return freshLamports * 10_000n <= quotedLamports * BigInt(10_000 + slippageBps);
}
