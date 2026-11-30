import { useEffect, useState } from "react";
import { useConnection } from "@solana/wallet-adapter-react";
import { type ConfirmedSignatureInfo } from "@solana/web3.js";
import { useCreatorPay } from "../App";
import { type CreatorView, LAMPORTS_PER_SOL, PROGRAM_ID, STABLE_DECIMALS, fetchCreators } from "../lib/creatorPay";
import { bucketSignatures, pickBucketSeconds } from "../lib/activity";
import { humanError } from "../config";
import ActivityChart from "./ActivityChart";

export default function Explore() {
  const { connection } = useConnection();
  const { program, version } = useCreatorPay();
  const [creators, setCreators] = useState<CreatorView[] | null>(null);
  const [sigs, setSigs] = useState<ConfirmedSignatureInfo[]>([]);
  const [error, setError] = useState("");

  useEffect(() => {
    Promise.all([fetchCreators(program), connection.getSignaturesForAddress(PROGRAM_ID, { limit: 200 })])
      .then(([c, s]) => {
        setCreators(c);
        setSigs(s);
      })
      .catch((e) => setError(humanError(e)));
  }, [program, connection, version]);

  if (error) return <div className="error">{error}</div>;
  if (!creators) return <p className="muted">Загрузка…</p>;

  const totals = creators.reduce(
    (t, c) => ({ tips: t.tips + c.totalTips, sol: t.sol + c.totalSolLamports, usd: t.usd + c.totalStableUnits }),
    { tips: 0, sol: 0, usd: 0 }
  );
  const bucketSeconds = pickBucketSeconds(sigs);

  return (
    <>
      <section className="hero">
        <h1>Поддержите авторов напрямую</h1>
        <p className="muted">SOL по курсу Pyth или стейблкоин tUSD — мгновенно, без посредников, с наградами RWD за каждую поддержку.</p>
      </section>

      <section className="tiles">
        <div className="tile">
          <span className="tile-label">Авторов</span>
          <span className="tile-value">{creators.length}</span>
        </div>
        <div className="tile">
          <span className="tile-label">Чаевых</span>
          <span className="tile-value">{totals.tips}</span>
        </div>
        <div className="tile">
          <span className="tile-label">Объём в SOL</span>
          <span className="tile-value">{(totals.sol / LAMPORTS_PER_SOL).toLocaleString(undefined, { maximumFractionDigits: 3 })}</span>
        </div>
        <div className="tile">
          <span className="tile-label">Объём в tUSD</span>
          <span className="tile-value">{(totals.usd / 10 ** STABLE_DECIMALS).toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
        </div>
      </section>

      <section className="cards">
        {creators.length === 0 && <p className="muted">Пока нет авторов. Создайте первую страницу во вкладке «Моя страница».</p>}
        {creators.map((c) => (
          <a key={c.pda} href={`#/c/${c.authority}`} className="card">
            <div className="avatar" aria-hidden>
              {c.handle.slice(0, 1).toUpperCase()}
            </div>
            <div className="card-body">
              <strong>@{c.handle}</strong>
              <p className="muted small">{c.bio || "—"}</p>
              <p className="small">
                {c.totalTips} чаевых · {(c.totalSolLamports / LAMPORTS_PER_SOL).toLocaleString(undefined, { maximumFractionDigits: 3 })} SOL ·{" "}
                {(c.totalStableUnits / 10 ** STABLE_DECIMALS).toLocaleString(undefined, { maximumFractionDigits: 2 })} tUSD
              </p>
            </div>
          </a>
        ))}
      </section>

      <section className="panel">
        <h2>Активность платформы</h2>
        <p className="muted small">Транзакции программы во времени (последние {sigs.length})</p>
        <ActivityChart buckets={bucketSignatures(sigs, bucketSeconds)} bucketSeconds={bucketSeconds} />
      </section>
    </>
  );
}
