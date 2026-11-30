export function sharesForDeposit(amount: bigint, assets: bigint, supply: bigint): bigint {
  if (amount <= 0n) throw new Error("Салым нөлден үлкен болуы керек.");
  if (supply === 0n) return amount;
  if (assets === 0n) throw new Error("Қоймада үлес бар, бірақ актив жоқ.");
  return (amount * supply) / assets;
}

export function assetsForWithdrawal(shares: bigint, assets: bigint, supply: bigint): bigint {
  if (shares <= 0n) throw new Error("Үлес саны нөлден үлкен болуы керек.");
  if (supply <= 0n) throw new Error("Айналымда үлес жоқ.");
  return (shares * assets) / supply;
}

export function minimumAmountOut(quotedAmount: bigint, slippageBps = 100n): bigint {
  if (quotedAmount <= 0n) throw new Error("Ең аз шығу сомасы нөлден үлкен болуы керек.");
  if (slippageBps < 0n || slippageBps >= 10_000n) throw new Error("Slippage шегі 0–99.99% аралығында болуы керек.");
  return (quotedAmount * (10_000n - slippageBps)) / 10_000n;
}

export function parseTokenAmount(value: string, decimals: number): bigint {
  const normalized = value.trim();
  if (!/^\d+(\.\d*)?$/.test(normalized)) throw new Error("Токен сомасын дұрыс енгізіңіз.");
  const [whole, fraction = ""] = normalized.split(".");
  if (fraction.length > decimals) throw new Error(`Ең көбі ${decimals} ондық таңба енгізіңіз.`);
  return BigInt(whole) * 10n ** BigInt(decimals) +
    BigInt((fraction + "0".repeat(decimals)).slice(0, decimals) || "0");
}

export function formatTokenAmount(value: bigint, decimals: number, precision = 4): string {
  const base = 10n ** BigInt(decimals);
  const whole = value / base;
  const fraction = (value % base).toString().padStart(decimals, "0").slice(0, precision).replace(/0+$/, "");
  return fraction ? `${whole.toLocaleString("en-US")}.${fraction}` : whole.toLocaleString("en-US");
}
