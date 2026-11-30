import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { AnchorProvider, Program } from "@coral-xyz/anchor";
import { useAnchorWallet, useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import { LAMPORTS_PER_SOL, PublicKey } from "@solana/web3.js";
import { TOKEN_2022_PROGRAM_ID, getAssociatedTokenAddressSync } from "@solana/spl-token";
import { IDL, REWARD_MINT, fetchPlatform, readOnlyProgram } from "./lib/creatorPay";
import { IS_LOCAL, humanError } from "./config";
import Explore from "./components/Explore";
import CreatorPage from "./components/CreatorPage";
import MyPage from "./components/MyPage";

interface Ctx {
  program: Program<any>; // signs with the connected wallet, or read-only
  stableMint: PublicKey | null;
  refresh: () => void;
  version: number;
}
const CreatorPayContext = createContext<Ctx | null>(null);
export const useCreatorPay = () => useContext(CreatorPayContext)!;

function useHashRoute() {
  const [hash, setHash] = useState(window.location.hash || "#/");
  useEffect(() => {
    const on = () => setHash(window.location.hash || "#/");
    window.addEventListener("hashchange", on);
    return () => window.removeEventListener("hashchange", on);
  }, []);
  return hash;
}

function Balances({ stableMint, version }: { stableMint: PublicKey | null; version: number }) {
  const { connection } = useConnection();
  const { publicKey } = useWallet();
  const [b, setB] = useState<{ sol: number; tusd: number; rwd: number } | null>(null);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    if (!publicKey) return setB(null);
    const tokenBal = async (ata: PublicKey) => {
      try {
        return (await connection.getTokenAccountBalance(ata)).value.uiAmount ?? 0;
      } catch {
        return 0;
      }
    };
    setB({
      sol: (await connection.getBalance(publicKey)) / LAMPORTS_PER_SOL,
      tusd: stableMint ? await tokenBal(getAssociatedTokenAddressSync(stableMint, publicKey, false, TOKEN_2022_PROGRAM_ID)) : 0,
      rwd: await tokenBal(getAssociatedTokenAddressSync(REWARD_MINT, publicKey)),
    });
  }, [connection, publicKey, stableMint]);

  useEffect(() => {
    void load();
  }, [load, version]);

  if (!publicKey || !b) return null;
  const airdrop = async () => {
    setMsg("…");
    try {
      const sig = await connection.requestAirdrop(publicKey, 2 * LAMPORTS_PER_SOL);
      await connection.confirmTransaction({ signature: sig, ...(await connection.getLatestBlockhash()) }, "confirmed");
      setMsg("");
      await load();
    } catch (e) {
      setMsg(humanError(e));
    }
  };
  return (
    <div className="balances">
      <span title="SOL">{b.sol.toLocaleString(undefined, { maximumFractionDigits: 3 })} SOL</span>
      <span title="Стейблкоин tUSD">{b.tusd.toLocaleString(undefined, { maximumFractionDigits: 2 })} tUSD</span>
      <span title="Награды за поддержку авторов" className="rwd">
        {b.rwd.toLocaleString(undefined, { maximumFractionDigits: 2 })} RWD
      </span>
      {IS_LOCAL && (
        <button className="ghost small" onClick={airdrop}>
          +2 SOL
        </button>
      )}
      {msg && <span className="muted small">{msg}</span>}
    </div>
  );
}

export default function App() {
  const { connection } = useConnection();
  const anchorWallet = useAnchorWallet();
  const [stableMint, setStableMint] = useState<PublicKey | null>(null);
  const [platformError, setPlatformError] = useState("");
  const [version, setVersion] = useState(0);
  const refresh = useCallback(() => setVersion((v) => v + 1), []);
  const hash = useHashRoute();

  const program = useMemo(
    (): Program<any> =>
      anchorWallet ? (new Program(IDL as any, new AnchorProvider(connection, anchorWallet, { commitment: "confirmed" })) as Program<any>) : readOnlyProgram(connection),
    [connection, anchorWallet]
  );

  useEffect(() => {
    fetchPlatform(program)
      .then((p) => (p ? setStableMint(p.stableMint) : setPlatformError("Платформа не инициализирована: запустите scripts/seed_demo.ts")))
      .catch((e) => setPlatformError(`RPC недоступен: ${humanError(e)}`));
  }, [program]);

  const creatorMatch = hash.match(/^#\/c\/([1-9A-HJ-NP-Za-km-z]{32,44})/);
  const view = creatorMatch ? <CreatorPage authority={creatorMatch[1]} /> : hash.startsWith("#/me") ? <MyPage /> : <Explore />;

  return (
    <CreatorPayContext.Provider value={{ program, stableMint, refresh, version }}>
      <header className="topbar">
        <a href="#/" className="brand">
          <span className="logo" aria-hidden>
            ◎
          </span>
          Creator Pay
        </a>
        <nav>
          <a href="#/" className={!creatorMatch && !hash.startsWith("#/me") ? "active" : ""}>
            Авторы
          </a>
          <a href="#/me" className={hash.startsWith("#/me") ? "active" : ""}>
            Моя страница
          </a>
        </nav>
        <div className="spacer" />
        <Balances stableMint={stableMint} version={version} />
        <WalletMultiButton />
      </header>
      <main className="page">
        {platformError && (
          <div className="error" role="alert">
            {platformError}
          </div>
        )}
        {view}
      </main>
      <footer className="muted small page">
        Чаевые уходят напрямую в кошелёк автора — программа не хранит средства. RPC: {connection.rpcEndpoint}
      </footer>
    </CreatorPayContext.Provider>
  );
}
