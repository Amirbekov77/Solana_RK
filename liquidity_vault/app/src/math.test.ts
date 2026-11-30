import { describe, expect, it } from "vitest";
import { assetsForWithdrawal, formatTokenAmount, minimumAmountOut, parseTokenAmount, sharesForDeposit } from "./math";

describe("vault share accounting", () => {
  it("mints one share unit per asset unit for the first deposit", () => {
    expect(sharesForDeposit(250n, 0n, 0n)).toBe(250n);
  });

  it("prices later deposits against assets already held", () => {
    expect(sharesForDeposit(110n, 1100n, 1000n)).toBe(100n);
  });

  it("withdraws assets proportionally", () => {
    expect(assetsForWithdrawal(100n, 1210n, 1100n)).toBe(110n);
  });

  it("applies the default one-percent slippage limit using integer math", () => {
    expect(minimumAmountOut(1000n)).toBe(990n);
    expect(minimumAmountOut(99n)).toBe(98n);
  });

  it("rejects invalid slippage bounds", () => {
    expect(() => minimumAmountOut(100n, 10_000n)).toThrow();
    expect(() => minimumAmountOut(0n)).toThrow();
  });

  it("rejects amounts below token precision", () => {
    expect(() => parseTokenAmount("1.0000001", 6)).toThrow();
  });

  it("formats raw token amounts without floating point arithmetic", () => {
    expect(formatTokenAmount(1234567n, 6)).toBe("1.2345");
  });
});
