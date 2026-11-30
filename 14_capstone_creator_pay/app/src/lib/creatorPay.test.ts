import { describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
import { PLATFORM, PROGRAM_ID, REWARD_MINT, creatorPda, parseTipEvents, tipSolAccounts, tipStableAccounts, toBaseUnits } from "./creatorPay";
import { decodePriceUpdateV2, usdToLamports, withinSlippage } from "./pyth";
import pythFixture from "./pyth_sol_usd.json";
import tipLogs from "./tip_logs.json";
import tipSolLogs from "./tip_sol_logs.json";

describe("creator_pay client", () => {
  it("derives PDAs for the deployed program id", () => {
    expect(PROGRAM_ID.toBase58()).toBe("Fv3WvmspvcUCd7HJ8Kb2NeNvmTXmuEFvF2qVZqBsRQkV");
    const a = Keypair.generate().publicKey;
    expect(creatorPda(a).equals(creatorPda(a))).toBe(true);
    expect(creatorPda(a).equals(creatorPda(Keypair.generate().publicKey))).toBe(false);
    expect(PLATFORM.equals(REWARD_MINT)).toBe(false);
  });

  it("tip account maps always pay the creator's own wallet / token account", () => {
    const creator = Keypair.generate().publicKey;
    const fan = Keypair.generate().publicKey;
    const mint = Keypair.generate().publicKey;
    expect(tipSolAccounts(creator, fan).creatorWallet.equals(creator)).toBe(true);
    const s = tipStableAccounts(creator, fan, mint);
    expect(s.creator.equals(creatorPda(creator))).toBe(true);
    expect(s.creatorStable.equals(s.tipperStable)).toBe(false);
  });

  it("decodes TipEvent from real program logs (seeded demo)", () => {
    const events = parseTipEvents(tipLogs.logs);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ asset: tipLogs.expected.asset, amount: tipLogs.expected.amount, message: tipLogs.expected.message, reward: 15 });
  });

  it("labels SOL tips as SOL (regression: enum variant decodes as { Sol: {} })", () => {
    const [e] = parseTipEvents(tipSolLogs.logs);
    expect(e).toMatchObject(tipSolLogs.expected);
  });

  it("exact decimal → base units", () => {
    expect(toBaseUnits("2.5", 6)).toBe(2_500_000n);
    expect(() => toBaseUnits("1.1234567", 6)).toThrow();
    expect(() => toBaseUnits("abc", 6)).toThrow();
  });
});

describe("pyth pricing", () => {
  it("decodes the mainnet PriceUpdateV2 fixture (same bytes as week 9)", () => {
    const bytes = Uint8Array.from(atob(pythFixture.data_base64), (c) => c.charCodeAt(0));
    const p = decodePriceUpdateV2(bytes);
    expect(p.verification).toBe("Full");
    expect(p.exponent).toBe(-8);
    expect(p.usd).toBeGreaterThan(1);
  });

  it("usd → lamports and slippage guard", () => {
    expect(usdToLamports(500n, { price: 10_000_000_000n, exponent: -8 })).toBe(50_000_000n); // $5 @ $100
    expect(withinSlippage(1_000_000n, 1_010_000n, 100)).toBe(true);
    expect(withinSlippage(1_000_000n, 1_010_001n, 100)).toBe(false);
  });
});
