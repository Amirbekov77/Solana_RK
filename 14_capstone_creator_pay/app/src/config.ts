export const RPC_URL: string = (import.meta as any).env?.VITE_RPC_URL ?? "http://127.0.0.1:8899";
export const IS_LOCAL = /127\.0\.0\.1|localhost/.test(RPC_URL);

export function explorerTx(sig: string): string {
  const base = `https://explorer.solana.com/tx/${sig}`;
  if (RPC_URL.includes("devnet")) return `${base}?cluster=devnet`;
  if (RPC_URL.includes("mainnet")) return base;
  return `${base}?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
}

const MESSAGES: Record<string, string> = {
  InvalidHandle: "Ник: только a-z, 0-9, «-» и «_», до 32 символов",
  HandleTooLong: "Ник длиннее 32 символов",
  BioTooLong: "Описание длиннее 160 символов",
  MessageTooLong: "Сообщение длиннее 140 символов",
  ZeroAmount: "Сумма должна быть больше нуля",
  InvalidRecipient: "Получатель не принадлежит автору",
  Unauthorized: "Это может сделать только владелец страницы",
  ConstraintTokenOwner: "Токен-аккаунт не принадлежит автору",
  AccountNotInitialized: "Нет токен-аккаунта tUSD — пройдите KYC через faucet",
};

/** Maps Anchor / wallet / runtime errors to a short Russian message. */
export function humanError(e: any): string {
  const code = e?.error?.errorCode?.code;
  if (code && MESSAGES[code]) return MESSAGES[code];
  const text = [e?.message, ...(e?.logs ?? [])].join("\n");
  if (/already in use/.test(text)) return "Страница для этого кошелька уже создана";
  if (/frozen/i.test(text)) return "Аккаунт tUSD заморожен — нужен KYC (faucet)";
  if (/insufficient (funds|lamports)|0x1\b/i.test(text)) return "Недостаточно средств";
  if (/User rejected/i.test(text)) return "Транзакция отклонена в кошельке";
  return code ? `${code}: ${e.error.errorMessage}` : String(e?.message ?? e).split("\n")[0];
}
