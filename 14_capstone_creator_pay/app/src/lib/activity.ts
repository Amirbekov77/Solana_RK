/** Time-bucketing helpers, copied from module 10 (10_blockchain_dashboard/src/lib/solana.ts). */
import type { ConfirmedSignatureInfo } from "@solana/web3.js";

export interface ActivityBucket {
  start: number; // unix seconds
  ok: number;
  failed: number;
}

/**
 * Group signatures into fixed time buckets (e.g. 1h). Empty buckets between the first and last
 * activity are kept so gaps are visible on the chart instead of being silently collapsed.
 */
export function bucketSignatures(
  sigs: Pick<ConfirmedSignatureInfo, "blockTime" | "err">[],
  bucketSeconds: number
): ActivityBucket[] {
  const timed = sigs.filter((s) => typeof s.blockTime === "number") as { blockTime: number; err: unknown }[];
  if (timed.length === 0) return [];
  const floor = (t: number) => Math.floor(t / bucketSeconds) * bucketSeconds;
  const min = floor(Math.min(...timed.map((s) => s.blockTime)));
  const max = floor(Math.max(...timed.map((s) => s.blockTime)));
  const buckets = new Map<number, ActivityBucket>();
  for (let t = min; t <= max; t += bucketSeconds) buckets.set(t, { start: t, ok: 0, failed: 0 });
  for (const s of timed) {
    const b = buckets.get(floor(s.blockTime))!;
    if (s.err) b.failed++;
    else b.ok++;
  }
  return [...buckets.values()];
}

/** Choose a bucket size giving roughly 12–48 bars for the observed time span. */
export function pickBucketSeconds(sigs: Pick<ConfirmedSignatureInfo, "blockTime">[]): number {
  const times = sigs.map((s) => s.blockTime).filter((t): t is number => typeof t === "number");
  if (times.length < 2) return 3600;
  const span = Math.max(...times) - Math.min(...times);
  const options = [60, 300, 900, 3600, 6 * 3600, 86400, 7 * 86400];
  return options.find((o) => span / o <= 48) ?? options[options.length - 1];
}

export function successRate(sigs: Pick<ConfirmedSignatureInfo, "err">[]): number {
  if (sigs.length === 0) return 0;
  return sigs.filter((s) => !s.err).length / sigs.length;
}

export function formatBucketLabel(start: number, bucketSeconds: number): string {
  const d = new Date(start * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  if (bucketSeconds >= 86400) return `${pad(d.getDate())}.${pad(d.getMonth() + 1)}`;
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export const shorten = (s: string, n = 4) => (s.length > 2 * n + 1 ? `${s.slice(0, n)}…${s.slice(-n)}` : s);

