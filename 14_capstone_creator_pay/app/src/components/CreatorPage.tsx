import { useCallback, useEffect, useMemo, useState } from "react";
import { BN } from "@coral-xyz/anchor";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { useWalletModal } from "@solana/wallet-adapter-react-ui";
import { PublicKey } from "@solana/web3.js";
import { useCreatorPay } from "../App";
import {
  type CreatorView,
  type TipView,
  LAMPORTS_PER_SOL,
  STABLE_DECIMALS,
  creatorPda,
  fetchCreator,
  fetchTips,
  tipSolAccounts,
  tipStableAccounts,
  toBaseUnits,
} from "../lib/creatorPay";
import { type PythPrice, fetchSolUsd, usdToLamports, withinSlippage } from "../lib/pyth";
import { shorten } from "../lib/activity";
import { explorerTx, humanError } from "../config";

const SLIPPAGE_BPS = 100; // 1%
const PRESETS = ["1", "5", "10", "25"];

export default function CreatorPage({ authority }: { authority: string }) {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const { setVisible } = useWalletModal();
  const { program, stableMint, refresh, version } = useCreatorPay();
  const creatorKey = useMemo(() => new PublicKey(authority), [authority]);

  const [creator, setCreator] = useState<CreatorView | null | undefined>(undefined);
  const [tips, setTips] = useState<TipView[]>([]);
  const [price, setPrice] = useState<PythPrice | null>(null);
  const [priceError, setPriceError] = useState("");

  const [asset, setAsset] = useState<"SOL" | "tUSD">("SOL");
  const [usd, setUsd] = useState("5");
  const [message, setMessage] = useState("");
  const [status, setStatus] = useState<{ kind: "idle" | "busy" | "ok" | "error"; text?: string; sig?: string }>({ kind: "idle" });

  useEffect(() => {
    fetchCreator(program, creatorKey).then(setCreator).catch(() => setCreator(null));
    fetchTips(connection, creatorPda(creatorKey)).then(setTips).catch(() => setTips([]));
  }, [program, connection, creatorKey, version]);

  const loadPrice = useCallback(() => {
    fetchSolUsd()
      .then((p) => {
        setPrice(p);
        setPriceError("");
      })
      .catch((e) => setPriceError(humanError(e)));
  }, []);
  useEffect(() => {
    loadPrice();
    const t = setInterval(loadPrice, 30_000);
    return () => clearInterval(t);
  }, [loadPrice]);

  const quote = useMemo(() => {
    try {
      const cents = toBaseUnits(usd, 2);
      return { cents, lamports: price ? usdToLamports(cents, price) : null, error: "" };
    } catch (e: any) {
      return { cents: 0n, lamports: null, error: e.message as string };
    }
  }, [usd, price]);

  if (creator === undefined) return <p className="muted">Загрузка…</p>;
  if (creator === null) return <div className="error">Автор не найден. Возможно, страница ещё не создана.</div>;

  const isOwner = publicKey?.equals(creatorKey);

  const send = async () => {
    if (!publicKey) return setVisible(true);
    if (quote.error || quote.cents === 0n) return setStatus({ kind: "error", text: quote.error || "Введите сумму" });
    if (message.length > 140) return setStatus({ kind: "error", text: "Сообщение длиннее 140 символов" });
    setStatus({ kind: "busy", text: "Подпишите транзакцию в кошельке…" });
    try {
      let sig: string;
      if (asset === "SOL") {
        if (!quote.lamports) throw new Error("Нет цены SOL/USD");
        // Slippage guard: re-price right before sending; refuse if SOL got >1% more expensive for the fan.
        const fresh = usdToLamports(quote.cents, await fetchSolUsd());
        if (!withinSlippage(quote.lamports, fresh, SLIPPAGE_BPS)) throw new Error("Курс изменился больше чем на 1% — проверьте сумму и попробуйте снова");
        sig = await program.methods.tipSol(new BN(fresh.toString()), message).accountsStrict(tipSolAccounts(creatorKey, publicKey)).rpc();
      } else {
        if (!stableMint) throw new Error("Стейблкоин платформы не найден");
        const units = toBaseUnits(usd, STABLE_DECIMALS);
        sig = await program.methods.tipStable(new BN(units.toString()), message).accountsStrict(tipStableAccounts(creatorKey, publicKey, stableMint)).rpc();
      }
      setStatus({ kind: "ok", text: "Спасибо! Чаевые отправлены, награды RWD начислены.", sig });
      setMessage("");
      refresh();
    } catch (e) {
      setStatus({ kind: "error", text: humanError(e) });
    }
  };

  return (
    <div className="creator-layout">
      <section className="panel profile">
        <div className="avatar big" aria-hidden>
          {creator.handle.slice(0, 1).toUpperCase()}
        </div>
        <h1>@{creator.handle}</h1>
        <p>{creator.bio || <span className="muted">Без описания</span>}</p>
        <div className="stats">
          <div>
            <strong>{creator.totalTips}</strong>
            <span className="muted small">чаевых</span>
          </div>
          <div>
            <strong>{(creator.totalSolLamports / LAMPORTS_PER_SOL).toLocaleString(undefined, { maximumFractionDigits: 3 })}</strong>
            <span className="muted small">SOL</span>
          </div>
          <div>
            <strong>{(creator.totalStableUnits / 10 ** STABLE_DECIMALS).toLocaleString(undefined, { maximumFractionDigits: 2 })}</strong>
            <span className="muted small">tUSD</span>
          </div>
        </div>
        <p className="muted small mono">{shorten(authority, 6)}</p>
      </section>

      <section className="panel">
        <h2>Поддержать автора</h2>
        {isOwner && <p className="muted small">Это ваша страница — поделитесь ссылкой: {window.location.href}</p>}
        <div className="segmented" role="radiogroup" aria-label="Валюта">
          {(["SOL", "tUSD"] as const).map((a) => (
            <button key={a} role="radio" aria-checked={asset === a} className={asset === a ? "on" : ""} onClick={() => setAsset(a)}>
              {a === "SOL" ? "SOL по курсу USD" : "Стейблкоин tUSD"}
            </button>
          ))}
        </div>

        <label className="field">
          Сумма, $
          <input inputMode="decimal" value={usd} onChange={(e) => setUsd(e.target.value.replace(",", "."))} />
        </label>
        <div className="chips">
          {PRESETS.map((p) => (
            <button key={p} className={usd === p ? "chip on" : "chip"} onClick={() => setUsd(p)}>
              ${p}
            </button>
          ))}
        </div>

        {asset === "SOL" && (
          <p className="small quote">
            {priceError ? (
              <span className="warn">Цена недоступна: {priceError}</span>
            ) : price && quote.lamports !== null ? (
              <>
                ≈ <strong>{(Number(quote.lamports) / LAMPORTS_PER_SOL).toFixed(6)} SOL</strong> по курсу Pyth ${price.usd.toFixed(2)} · защита от
                проскальзывания 1%
              </>
            ) : (
              "Получаем курс SOL/USD…"
            )}
          </p>
        )}

        <label className="field">
          Сообщение автору <span className="muted small">({message.length}/140)</span>
          <textarea rows={2} value={message} maxLength={140} onChange={(e) => setMessage(e.target.value)} placeholder="Спасибо за контент!" />
        </label>

        <button className="primary" onClick={send} disabled={status.kind === "busy" || (asset === "SOL" && !price)}>
          {!publicKey ? "Подключить кошелёк" : status.kind === "busy" ? "Отправка…" : `Отправить $${usd || 0}`}
        </button>

        {status.kind === "ok" && (
          <div className="ok" role="status">
            {status.text}{" "}
            <a href={explorerTx(status.sig!)} target="_blank" rel="noreferrer">
              Транзакция ↗
            </a>
          </div>
        )}
        {status.kind === "error" && (
          <div className="error" role="alert">
            {status.text}
          </div>
        )}
        {status.kind === "busy" && <p className="muted small">{status.text}</p>}
      </section>

      <section className="panel feed">
        <h2>Последние чаевые</h2>
        {tips.length === 0 ? (
          <p className="muted">Будьте первым, кто поддержит автора.</p>
        ) : (
          <ul>
            {tips.map((t) => (
              <li key={t.signature}>
                <div>
                  <strong>
                    {t.amount.toLocaleString(undefined, { maximumFractionDigits: t.asset === "SOL" ? 4 : 2 })} {t.asset}
                  </strong>{" "}
                  <span className="muted small">
                    от {shorten(t.tipper)} · {t.blockTime ? new Date(t.blockTime * 1000).toLocaleString() : ""} · +{t.reward} RWD
                  </span>
                </div>
                {t.message && <p className="msg">«{t.message}»</p>}
                <a className="small" href={explorerTx(t.signature)} target="_blank" rel="noreferrer">
                  tx ↗
                </a>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
