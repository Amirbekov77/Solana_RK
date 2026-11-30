import { useCallback, useEffect, useMemo, useState } from "react";
import { useConnection, useWallet } from "@solana/wallet-adapter-react";
import { WalletMultiButton } from "@solana/wallet-adapter-react-ui";
import {
  ASSOCIATED_TOKEN_PROGRAM_ID,
  MINT_SIZE,
  TOKEN_PROGRAM_ID,
  createAssociatedTokenAccountInstruction,
  createInitializeMintInstruction,
  createMintToInstruction,
  getAccount,
  getAssociatedTokenAddressSync,
  getMinimumBalanceForRentExemptMint,
  getMint,
} from "@solana/spl-token";
import { Buffer } from "buffer";
import { ComputeBudgetProgram, Keypair, LAMPORTS_PER_SOL, PublicKey, SystemProgram, Transaction, TransactionInstruction } from "@solana/web3.js";
import { assetsForWithdrawal, formatTokenAmount, minimumAmountOut, parseTokenAmount, sharesForDeposit } from "./math";
import DemoDay from "./DemoDay";

const PROGRAM_ID = new PublicKey("3HPSWsJ7eQC2twNqyjXajbVnhHma7yibFvPTRC8guVUq");
const DEFAULT_RPC = "http://127.0.0.1:8899";
const CLUSTER = import.meta.env.VITE_CLUSTER || "localnet";
if (CLUSTER !== "localnet" && CLUSTER !== "devnet") {
  throw new Error("VITE_CLUSTER тек localnet немесе devnet болуы керек.");
}
const RPC_URL = import.meta.env.VITE_RPC_URL || (CLUSTER === "devnet" ? "https://api.devnet.solana.com" : DEFAULT_RPC);
const EXPLORER = CLUSTER === "devnet" ? "https://explorer.solana.com" : null;
const LOCALNET = CLUSTER === "localnet";

type VaultData = {
  address: PublicKey;
  shareMint: PublicKey;
  vaultToken: PublicKey;
  admin: PublicKey;
  decimals: number;
  assets: bigint;
  shares: bigint;
  walletAssets: bigint;
  walletShares: bigint;
  positionDeposited: bigint;
  positionWithdrawn: bigint;
};

type Activity = { title: string; detail: string; signature: string };

function deriveVault(mint: PublicKey) {
  const [vault] = PublicKey.findProgramAddressSync([Buffer.from("vault"), mint.toBuffer()], PROGRAM_ID);
  const [shareMint] = PublicKey.findProgramAddressSync([Buffer.from("share_mint"), vault.toBuffer()], PROGRAM_ID);
  return { vault, shareMint, vaultToken: getAssociatedTokenAddressSync(mint, vault, true) };
}

function derivePosition(vault: PublicKey, user: PublicKey) {
  const [position] = PublicKey.findProgramAddressSync(
    [Buffer.from("position"), vault.toBuffer(), user.toBuffer()],
    PROGRAM_ID,
  );
  return position;
}

async function discriminator(name: string) {
  const bytes = new TextEncoder().encode(`global:${name}`);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Buffer.from(digest).subarray(0, 8);
}

function formatError(error: unknown) {
  if (error instanceof Error) return error.message.replace(/^Error: /, "");
  return "Белгісіз қате. RPC байланысын тексеріңіз.";
}

function explorerAddress(address: PublicKey) {
  if (EXPLORER) return `${EXPLORER}/address/${address.toBase58()}?cluster=devnet`;
  return `https://explorer.solana.com/address/${address.toBase58()}?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
}

function explorerTransaction(signature: string) {
  if (EXPLORER) return `${EXPLORER}/tx/${signature}?cluster=devnet`;
  return `https://explorer.solana.com/tx/${signature}?cluster=custom&customUrl=${encodeURIComponent(RPC_URL)}`;
}

function shortKey(key: PublicKey) {
  const value = key.toBase58();
  return `${value.slice(0, 5)}…${value.slice(-5)}`;
}

function Amount({ value, decimals }: { value: bigint; decimals: number }) {
  return <>{formatTokenAmount(value, decimals)}</>;
}

export default function App() {
  const { connection } = useConnection();
  const wallet = useWallet();
  const [assetMintInput, setAssetMintInput] = useState(() => localStorage.getItem("canopy.assetMint") || "");
  const [vaultData, setVaultData] = useState<VaultData | null>(null);
  const [mintError, setMintError] = useState("");
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<"deposit" | "withdraw">("deposit");
  const [busy, setBusy] = useState(false);
  const [rpcReady, setRpcReady] = useState<boolean | null>(null);
  const [notice, setNotice] = useState<{ kind: "success" | "error"; message: string; signature?: string } | null>(null);
  const [activity, setActivity] = useState<Activity[]>([]);
  const [refreshVersion, setRefreshVersion] = useState(0);
  const assetMint = useMemo(() => {
    try {
      return assetMintInput.trim() ? new PublicKey(assetMintInput.trim()) : null;
    } catch {
      return null;
    }
  }, [assetMintInput]);

  useEffect(() => {
    let active = true;
    connection.getVersion()
      .then(() => { if (active) setRpcReady(true); })
      .catch(() => { if (active) setRpcReady(false); });
    return () => { active = false; };
  }, [connection]);

  const loadVault = useCallback(async () => {
    if (!assetMint) {
      setVaultData(null);
      setMintError(assetMintInput.trim() ? "Mint адресын тексеріп, қайта енгізіңіз." : "");
      return;
    }
    try {
      const { vault, shareMint, vaultToken } = deriveVault(assetMint);
      const mintInfo = await getMint(connection, assetMint);
      const [vaultInfo, walletAssetAddress] = await Promise.all([
        connection.getAccountInfo(vault),
        wallet.publicKey
          ? Promise.resolve(getAssociatedTokenAddressSync(assetMint, wallet.publicKey))
          : Promise.resolve(null),
      ]);
      if (!vaultInfo) {
        setVaultData(null);
        setMintError("");
        return;
      }
      if (!vaultInfo.owner.equals(PROGRAM_ID) || vaultInfo.data.length < 105) {
        throw new Error("Vault аккаунты осы бағдарламаға тиесілі емес немесе дерек пішімі жарамсыз.");
      }
      const storedMint = new PublicKey(vaultInfo.data.subarray(40, 72));
      const storedShare = new PublicKey(vaultInfo.data.subarray(72, 104));
      if (!storedMint.equals(assetMint) || !storedShare.equals(shareMint)) {
        throw new Error("Vault күйіндегі mint деректері сәйкес келмейді.");
      }
      const admin = new PublicKey(vaultInfo.data.subarray(8, 40));
      const positionAddress = wallet.publicKey ? derivePosition(vault, wallet.publicKey) : null;
      const [vaultAssetInfo, shareMintInfo, walletAssetInfo, walletShareInfo, positionInfo] = await Promise.all([
        connection.getAccountInfo(vaultToken),
        getMint(connection, shareMint),
        walletAssetAddress ? connection.getAccountInfo(walletAssetAddress) : Promise.resolve(null),
        wallet.publicKey
          ? connection.getAccountInfo(getAssociatedTokenAddressSync(shareMint, wallet.publicKey))
          : Promise.resolve(null),
        positionAddress ? connection.getAccountInfo(positionAddress) : Promise.resolve(null),
      ]);
      const tokenAmount = async (address: PublicKey, accountInfo: typeof vaultAssetInfo) =>
        accountInfo ? (await getAccount(connection, address)).amount : 0n;
      const assets = await tokenAmount(vaultToken, vaultAssetInfo);
      const walletAssets = walletAssetAddress ? await tokenAmount(walletAssetAddress, walletAssetInfo) : 0n;
      const walletSharesAddress = wallet.publicKey ? getAssociatedTokenAddressSync(shareMint, wallet.publicKey) : null;
      const walletShares = walletSharesAddress ? await tokenAmount(walletSharesAddress, walletShareInfo) : 0n;
      let positionDeposited = 0n;
      let positionWithdrawn = 0n;
      if (positionInfo) {
        if (!positionInfo.owner.equals(PROGRAM_ID) || positionInfo.data.length < 57) {
          throw new Error("Позиция әмиянға сәйкес келмейді.");
        }
        positionDeposited = positionInfo.data.readBigUInt64LE(40);
        positionWithdrawn = positionInfo.data.readBigUInt64LE(48);
      }
      setVaultData({
        address: vault,
        shareMint,
        vaultToken,
        admin,
        decimals: mintInfo.decimals,
        assets,
        shares: shareMintInfo.supply,
        walletAssets,
        walletShares,
        positionDeposited,
        positionWithdrawn,
      });
      setMintError("");
    } catch (error) {
      setVaultData(null);
      setMintError(formatError(error));
    }
  }, [assetMint, assetMintInput, connection, wallet.publicKey]);

  useEffect(() => {
    void loadVault();
  }, [loadVault, refreshVersion]);

  const saveMint = (value: string) => {
    setAssetMintInput(value);
    localStorage.setItem("canopy.assetMint", value);
    setNotice(null);
  };

  const execute = async () => {
    if (!wallet.publicKey || !wallet.sendTransaction) {
      setNotice({ kind: "error", message: "Алдымен Solana әмиянын қосыңыз." });
      return;
    }
    if (!assetMint) {
      setNotice({ kind: "error", message: "Алдымен SPL токенінің mint адресын енгізіңіз." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      const mintInfo = await getMint(connection, assetMint);
      const { vault, shareMint, vaultToken } = deriveVault(assetMint);
      const position = derivePosition(vault, wallet.publicKey);
      const transaction = new Transaction();
      transaction.add(ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }));
      const existingVault = await connection.getAccountInfo(vault);
      const existingPosition = await connection.getAccountInfo(position);

      if (!existingVault) {
        throw new Error("Бұл mint үшін vault әлі ашылмаған. Әкімші панелінен vault құрыңыз.");
      }
      const rawAmount = parseTokenAmount(amount, mintInfo.decimals);
      const currentVaultAssets = (await getAccount(connection, vaultToken)).amount;
      const currentShareSupply = (await getMint(connection, shareMint)).supply;
      const quotedOutput = mode === "deposit"
        ? sharesForDeposit(rawAmount, currentVaultAssets, currentShareSupply)
        : assetsForWithdrawal(rawAmount, currentVaultAssets, currentShareSupply);
      const minOutput = minimumAmountOut(quotedOutput);
      if (minOutput === 0n) {
        throw new Error("Сома тым аз: 1% slippage шегінен кейін ең аз нәтиже нөлге дөңгелектеледі.");
      }
      if (!existingPosition) {
        transaction.add(new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: vault, isSigner: false, isWritable: false },
            { pubkey: position, isSigner: false, isWritable: true },
            { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: await discriminator("open_position"),
        }));
      }

      const amountBytes = Buffer.alloc(16);
      amountBytes.writeBigUInt64LE(rawAmount, 0);
      amountBytes.writeBigUInt64LE(minOutput, 8);
      if (mode === "deposit") {
        transaction.add(new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: vault, isSigner: false, isWritable: true },
            { pubkey: shareMint, isSigner: false, isWritable: true },
            { pubkey: vaultToken, isSigner: false, isWritable: true },
            { pubkey: assetMint, isSigner: false, isWritable: false },
            { pubkey: getAssociatedTokenAddressSync(assetMint, wallet.publicKey), isSigner: false, isWritable: true },
            { pubkey: getAssociatedTokenAddressSync(shareMint, wallet.publicKey), isSigner: false, isWritable: true },
            { pubkey: position, isSigner: false, isWritable: true },
            { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
            { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([await discriminator("deposit"), amountBytes]),
        }));
      } else {
        transaction.add(new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: vault, isSigner: false, isWritable: true },
            { pubkey: shareMint, isSigner: false, isWritable: true },
            { pubkey: vaultToken, isSigner: false, isWritable: true },
            { pubkey: assetMint, isSigner: false, isWritable: false },
            { pubkey: getAssociatedTokenAddressSync(assetMint, wallet.publicKey), isSigner: false, isWritable: true },
            { pubkey: getAssociatedTokenAddressSync(shareMint, wallet.publicKey), isSigner: false, isWritable: true },
            { pubkey: position, isSigner: false, isWritable: true },
            { pubkey: wallet.publicKey, isSigner: true, isWritable: false },
            { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: Buffer.concat([await discriminator("withdraw"), amountBytes]),
        }));
      }

      const blockhash = await connection.getLatestBlockhash();
      transaction.feePayer = wallet.publicKey;
      transaction.recentBlockhash = blockhash.blockhash;
      const signature = await wallet.sendTransaction(transaction, connection);
      const confirmation = await connection.confirmTransaction({ signature, ...blockhash }, "confirmed");
      if (confirmation.value.err) throw new Error("Транзакция blockchain қабылдамады. Explorer логын тексеріңіз.");
      const action = mode === "deposit" ? "Депозит сәтті орындалды" : "Шығару сәтті орындалды";
      setNotice({ kind: "success", message: action, signature });
      setActivity((items) => [{ title: action, detail: `${amount} SPL · ${new Date().toLocaleTimeString()}`, signature }, ...items].slice(0, 5));
      setAmount("");
      setRefreshVersion((value) => value + 1);
    } catch (error) {
      setNotice({ kind: "error", message: formatError(error) });
    } finally {
      setBusy(false);
    }
  };

  const estimatedShares = useMemo(() => {
    if (!vaultData || !amount || mode !== "deposit") return null;
    try {
      return sharesForDeposit(parseTokenAmount(amount, vaultData.decimals), vaultData.assets, vaultData.shares);
    } catch {
      return null;
    }
  }, [amount, mode, vaultData]);

  const estimatedAssets = useMemo(() => {
    if (!vaultData || !amount || mode !== "withdraw") return null;
    try {
      return assetsForWithdrawal(parseTokenAmount(amount, vaultData.decimals), vaultData.assets, vaultData.shares);
    } catch {
      return null;
    }
  }, [amount, mode, vaultData]);

  const selectedBalance = mode === "deposit" ? vaultData?.walletAssets ?? 0n : vaultData?.walletShares ?? 0n;

  const setMax = () => {
    if (!vaultData) return;
    setAmount(formatTokenAmount(selectedBalance, vaultData.decimals, vaultData.decimals));
  };

  const claimLocalSol = async () => {
    if (!LOCALNET || !wallet.publicKey) return;
    setBusy(true);
    setNotice(null);
    try {
      const signature = await connection.requestAirdrop(wallet.publicKey, LAMPORTS_PER_SOL);
      const blockhash = await connection.getLatestBlockhash();
      const confirmation = await connection.confirmTransaction({ signature, ...blockhash }, "confirmed");
      if (confirmation.value.err) throw new Error("Localnet faucet транзакциясын растаған жоқ.");
      setNotice({ kind: "success", message: "Localnet әмиянына 1 SOL берілді.", signature });
    } catch (error) {
      setNotice({ kind: "error", message: formatError(error) });
    } finally {
      setBusy(false);
    }
  };

  const createDemoToken = async () => {
    if (!LOCALNET || !wallet.publicKey || !wallet.sendTransaction) return;
    setBusy(true);
    setNotice(null);
    try {
      const mint = Keypair.generate();
      const tokenAccount = getAssociatedTokenAddressSync(mint.publicKey, wallet.publicKey);
      const transaction = new Transaction().add(
        ComputeBudgetProgram.setComputeUnitLimit({ units: 300_000 }),
        SystemProgram.createAccount({
          fromPubkey: wallet.publicKey,
          newAccountPubkey: mint.publicKey,
          lamports: await getMinimumBalanceForRentExemptMint(connection),
          space: MINT_SIZE,
          programId: TOKEN_PROGRAM_ID,
        }),
        createInitializeMintInstruction(mint.publicKey, 6, wallet.publicKey, null, TOKEN_PROGRAM_ID),
        createAssociatedTokenAccountInstruction(
          wallet.publicKey,
          tokenAccount,
          wallet.publicKey,
          mint.publicKey,
          TOKEN_PROGRAM_ID,
          ASSOCIATED_TOKEN_PROGRAM_ID,
        ),
        createMintToInstruction(mint.publicKey, tokenAccount, wallet.publicKey, 1_000_000_000n, [], TOKEN_PROGRAM_ID),
      );
      const blockhash = await connection.getLatestBlockhash();
      transaction.feePayer = wallet.publicKey;
      transaction.recentBlockhash = blockhash.blockhash;
      const signature = await wallet.sendTransaction(transaction, connection, { signers: [mint] });
      const confirmation = await connection.confirmTransaction({ signature, ...blockhash }, "confirmed");
      if (confirmation.value.err) throw new Error("Тест SPL токенін жасау транзакциясы өтпеді.");
      saveMint(mint.publicKey.toBase58());
      setNotice({ kind: "success", message: "1000 тест SPL токені жасалды.", signature });
      setRefreshVersion((value) => value + 1);
    } catch (error) {
      setNotice({ kind: "error", message: formatError(error) });
    } finally {
      setBusy(false);
    }
  };

  const createVault = async () => {
    if (!wallet.publicKey || !wallet.sendTransaction) {
      setNotice({ kind: "error", message: "Vault ашу үшін алдымен Solana әмиянын қосыңыз." });
      return;
    }
    if (!assetMint) {
      setNotice({ kind: "error", message: "Алдымен SPL токенінің дұрыс mint адресын енгізіңіз." });
      return;
    }
    setBusy(true);
    setNotice(null);
    try {
      await getMint(connection, assetMint);
      const { vault, shareMint, vaultToken } = deriveVault(assetMint);
      if (await connection.getAccountInfo(vault)) {
        throw new Error("Бұл mint үшін Vault бұрыннан ашылған.");
      }
      const transaction = new Transaction().add(
        ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
        new TransactionInstruction({
          programId: PROGRAM_ID,
          keys: [
            { pubkey: vault, isSigner: false, isWritable: true },
            { pubkey: shareMint, isSigner: false, isWritable: true },
            { pubkey: vaultToken, isSigner: false, isWritable: true },
            { pubkey: assetMint, isSigner: false, isWritable: false },
            { pubkey: wallet.publicKey, isSigner: true, isWritable: true },
            { pubkey: TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: ASSOCIATED_TOKEN_PROGRAM_ID, isSigner: false, isWritable: false },
            { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
          ],
          data: await discriminator("initialize_vault"),
        }),
      );
      const blockhash = await connection.getLatestBlockhash();
      transaction.feePayer = wallet.publicKey;
      transaction.recentBlockhash = blockhash.blockhash;
      const signature = await wallet.sendTransaction(transaction, connection);
      const confirmation = await connection.confirmTransaction({ signature, ...blockhash }, "confirmed");
      if (confirmation.value.err) throw new Error("Vault ашу транзакциясы blockchain тарапынан қабылданбады.");
      setNotice({ kind: "success", message: "Vault құрылды. Қосылған әмиян әкімші болып белгіленді.", signature });
      setActivity((items) => [{
        title: "Vault құрылды",
        detail: `${shortKey(vault)} · ${new Date().toLocaleTimeString()}`,
        signature,
      }, ...items].slice(0, 5));
      setRefreshVersion((value) => value + 1);
    } catch (error) {
      setNotice({ kind: "error", message: formatError(error) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a className="brand" href="#" aria-label="Canopy басты беті">
          <span className="brand-mark"><span /></span>
          <span>canopy<span className="brand-dot">.</span></span>
        </a>
        <div className="side-label">ЖҰМЫС КЕҢІСТІГІ</div>
        <a className="side-link active" href="#vault"><span className="nav-icon">◫</span> Vault</a>
        <a className="side-link" href="#position"><span className="nav-icon">◉</span> Менің үлесім</a>
        <a className="side-link" href="#activity"><span className="nav-icon">↗</span> Белсенділік</a>
        <a className="side-link" href="#admin"><span className="nav-icon">⌑</span> Әкімші</a>
        <a className="side-link" href="#demo-day" title="15-апта: Demo Day"><span className="nav-icon">15</span> Demo Day</a>
        <div className="sidebar-bottom">
          <div className="safety-card">
            <div className="safety-icon">⌑</div>
            <strong>Қаражат PDA-да</strong>
            <span>Әкімші де, бөгде адам да қойма токендерін өз бетінше ала алмайды.</span>
          </div>
          <div className="side-foot"><span className="pulse" /> Solana · {CLUSTER === "devnet" ? "Devnet" : "Localnet"}</div>
        </div>
      </aside>

      <main className="main-content">
        <header className="topbar">
          <div className="breadcrumbs"><span>Өнімдер</span><b>/</b><strong>Liquidity Vault</strong></div>
          <div className="top-actions">
            <span className="network-pill"><span />{CLUSTER.toUpperCase()}</span>
            {LOCALNET && wallet.publicKey && <button className="local-button" disabled={busy} onClick={() => void claimLocalSol()}>+ 1 SOL</button>}
            <WalletMultiButton />
          </div>
        </header>

        <section className="hero" id="vault">
          <div className="hero-copy">
            <div className="eyebrow"><span className="eyebrow-line" /> SOLANA · ON-CHAIN VAULT</div>
            <h1>Бірге сал.<br /><em>Үлесіңді</em> сақта.</h1>
            <p>Токендерді PDA басқаратын қоймаға салыңыз. Әр депозит үшін иелік үлесіңізді көрсететін share-токен алыңыз.</p>
            <a className="text-link" href="#how-it-works">Қалай жұмыс істейді <span>↘</span></a>
          </div>
          <div className="hero-art" aria-hidden="true">
            <div className="art-glow" />
            <div className="art-orbit orbit-one" />
            <div className="art-orbit orbit-two" />
            <div className="art-ring"><div className="art-center"><div className="brand-mark large"><span /></div></div></div>
            <div className="orbit-tag tag-top"><span className="tag-dot" /> PDA · NON-CUSTODIAL</div>
            <div className="orbit-tag tag-bottom">SHARE TOKEN <b>↗</b></div>
          </div>
        </section>

        <section className="vault-section">
          <div className="section-heading">
            <div><span className="eyebrow">01 — ҚОЙМА</span><h2>Vault overview</h2></div>
            <div className={`live-status ${rpcReady === false ? "offline" : ""}`}>
              <span className={rpcReady === false ? "offline-dot" : "pulse"} />
              {rpcReady === null ? "RPC ТЕКСЕРІЛУДЕ" : rpcReady ? "LIVE ON-CHAIN" : "RPC АЖЫРАТЫЛҒАН"}
            </div>
          </div>
          <div className="mint-control panel">
            <div className="mint-control-copy"><span className="control-icon">◈</span><div><strong>Қойма токенін таңдаңыз</strong><small>Classic SPL Token mint адресын енгізіңіз</small></div></div>
            <div className="mint-input-wrap">
              <input
                aria-label="SPL token mint address"
                value={assetMintInput}
                onChange={(event) => saveMint(event.target.value)}
                placeholder="Mint адресы · мысалы 7xKX... "
                spellCheck={false}
              />
              <button className="icon-button" onClick={() => setRefreshVersion((value) => value + 1)} aria-label="Деректі жаңарту">↻</button>
            </div>
            {LOCALNET && wallet.publicKey && <button className="demo-token-button" disabled={busy} onClick={() => void createDemoToken()}>+ Тест токен жасау</button>}
            {mintError && <div className="inline-error">{mintError}</div>}
            {notice && <div className={`notice ${notice.kind} mint-notice`} role="status">
              <span>{notice.kind === "success" ? "✓" : "!"}</span>
              <div><strong>{notice.message}</strong>{notice.signature && <a href={explorerTransaction(notice.signature)} target="_blank" rel="noreferrer">Транзакцияны көру ↗</a>}</div>
            </div>}
          </div>
          <div className="metrics-grid">
            <div className="metric-card featured">
              <div className="metric-top"><span>ҚОЙМАДАҒЫ АКТИВ</span><span className="metric-symbol">◈</span></div>
              <div className="metric-value">{vaultData ? <><Amount value={vaultData.assets} decimals={vaultData.decimals} /><small> SPL</small></> : "—"}</div>
              <div className="metric-foot">{vaultData ? `${shortKey(vaultData.address)} · PDA баланс` : "Mint қосып, бар қойма күйін қараңыз"}</div>
            </div>
            <div className="metric-card">
              <div className="metric-top"><span>АЙНАЛЫМДАҒЫ ҮЛЕС</span><span className="metric-symbol">◉</span></div>
              <div className="metric-value">{vaultData ? <><Amount value={vaultData.shares} decimals={vaultData.decimals} /><small> SHARE</small></> : "—"}</div>
              <div className="metric-foot">Үлес mint-ін тек vault PDA басқарады</div>
            </div>
            <div className="metric-card">
              <div className="metric-top"><span>ҮЛЕС ҚҰНЫ</span><span className="metric-symbol">↗</span></div>
              <div className="metric-value">{vaultData && vaultData.shares > 0n
                ? (Number(vaultData.assets) / Number(vaultData.shares)).toLocaleString(undefined, { maximumFractionDigits: 4 })
                : "—"}<small> актив / share</small></div>
              <div className="metric-foot">Токеннің ең кіші өлшемімен есептелген</div>
            </div>
          </div>
        </section>

        <section className="action-layout" id="position">
          <div className="panel action-panel">
            <div className="section-heading compact">
              <div><span className="eyebrow">02 — ӘРЕКЕТ</span><h2>Қойманы басқару</h2></div>
              <span className="secure-label"><span>⌑</span> PDA қорғанысы</span>
            </div>
            <div className="tab-switch" role="tablist">
              <button className={mode === "deposit" ? "selected" : ""} onClick={() => { setMode("deposit"); setAmount(""); }}>Депозит <span>↓</span></button>
              <button className={mode === "withdraw" ? "selected" : ""} onClick={() => { setMode("withdraw"); setAmount(""); }}>Шығару <span>↑</span></button>
            </div>
            <div className="input-label-row"><label htmlFor="amount">{mode === "deposit" ? "Салым сомасы" : "Қайтарылатын share саны"}</label><span>Баланс: <b>{vaultData ? <Amount value={selectedBalance} decimals={vaultData.decimals} /> : "—"}</b></span></div>
            <div className="amount-input">
              <input id="amount" inputMode="decimal" value={amount} onChange={(event) => setAmount(event.target.value)} placeholder="0.00" />
              <span>{mode === "deposit" ? "SPL" : "SHARE"}</span>
              <button onClick={setMax} disabled={!vaultData}>MAX</button>
            </div>
            <div className="quote-row">
              <span>{mode === "deposit" ? "Болжамды үлес" : "Қайтарылатын актив"}</span>
              <strong>{estimatedShares !== null && vaultData
                ? `${formatTokenAmount(estimatedShares, vaultData.decimals)} SHARE`
                : estimatedAssets !== null && vaultData
                  ? `${formatTokenAmount(estimatedAssets, vaultData.decimals)} SPL`
                  : "—"}</strong>
            </div>
            <p className="slippage-hint">Ең аз қабылданатын нәтиже: 1% slippage қорғанысы транзакция ішінде тексеріледі.</p>
            <button className="primary-button" disabled={busy || !wallet.publicKey || !assetMintInput.trim() || !amount} onClick={() => void execute()}>
              {busy ? <><span className="spinner" /> Транзакция жіберілуде…</> : mode === "deposit" ? "Қоймаға салу" : "Қаражатты шығару"}
              {!busy && <span>↗</span>}
            </button>
            {!wallet.publicKey && <p className="button-hint">Жалғастыру үшін алдымен Solana әмиянын қосыңыз.</p>}
            {notice && !notice.signature && <div className={`notice ${notice.kind}`} role="status">
              <span>{notice.kind === "success" ? "✓" : "!"}</span>
              <div><strong>{notice.message}</strong>{notice.signature && <a href={explorerTransaction(notice.signature)} target="_blank" rel="noreferrer">Транзакцияны көру ↗</a>}</div>
            </div>}
          </div>
          <div className="panel position-panel">
            <div className="position-head"><span className="eyebrow">СІЗДІҢ ПОЗИЦИЯҢЫЗ</span><span className="position-avatar">◉</span></div>
            <div className="position-total">{vaultData ? <><Amount value={vaultData.walletShares} decimals={vaultData.decimals} /><small> SHARE</small></> : "—"}</div>
            <div className="position-caption">Әмияныңыздағы share-токендер</div>
            <div className="position-divider" />
            <div className="position-row"><span>Актив балансы</span><strong>{vaultData ? <><Amount value={vaultData.walletAssets} decimals={vaultData.decimals} /> SPL</> : "—"}</strong></div>
            <div className="position-row"><span>Жинақталған депозит</span><strong>{vaultData ? <><Amount value={vaultData.positionDeposited} decimals={vaultData.decimals} /> SPL</> : "—"}</strong></div>
            <div className="position-row"><span>Шығарылған актив</span><strong>{vaultData ? <><Amount value={vaultData.positionWithdrawn} decimals={vaultData.decimals} /> SPL</> : "—"}</strong></div>
            <div className="position-foot"><span className="pulse" /> {wallet.publicKey ? <a href={explorerAddress(wallet.publicKey)} target="_blank" rel="noreferrer">{shortKey(wallet.publicKey)} · Explorer ↗</a> : "Wallet қосылмаған"}</div>
          </div>
        </section>

        {vaultData && <section className="addresses-panel panel">
          <div className="section-heading compact"><div><span className="eyebrow">03 — ON-CHAIN АККАУНТТАР</span><h2>Ашық есеп</h2></div></div>
          <div className="address-grid">
            <AddressRow label="Vault PDA" value={vaultData.address} />
            <AddressRow label="Share mint PDA" value={vaultData.shareMint} />
            <AddressRow label="Vault token account" value={vaultData.vaultToken} />
            <AddressRow label="Әкімші" value={vaultData.admin} />
          </div>
        </section>}

        <section className="admin-panel panel" id="admin">
          <div className="section-heading compact">
            <div><span className="eyebrow">ӘКІМШІ · ON-CHAIN РҰҚСАТ</span><h2>Vault басқаруы</h2></div>
            {vaultData && wallet.publicKey && <span className={`admin-badge ${vaultData.admin.equals(wallet.publicKey) ? "authorized" : ""}`}>
              {vaultData.admin.equals(wallet.publicKey) ? "ӘКІМШІ" : "ТЕК ОҚУ"}
            </span>}
          </div>
          {!vaultData ? (
            <div className="admin-content">
              <div>
                <strong>Жаңа vault ашу</strong>
                <p>Қосылған әмиян on-chain әкімші болады. Vault PDA, share mint және токен қоймасы бір транзакцияда құрылады.</p>
              </div>
              <button
                className="admin-button"
                disabled={busy || !wallet.publicKey || !assetMint || rpcReady !== true}
                onClick={() => void createVault()}
              >
                {busy ? "Транзакция жіберілуде…" : "Vault құру"} <span>↗</span>
              </button>
            </div>
          ) : (
            <>
              <div className="admin-content">
                <div>
                  <strong>{wallet.publicKey && vaultData.admin.equals(wallet.publicKey) ? "Сіз осы vault әкімшісісіз" : "Vault әкімшісі басқа әмиян"}</strong>
                  <p>{wallet.publicKey && vaultData.admin.equals(wallet.publicKey)
                    ? "Әкімші рөлі on-chain VaultState аккаунтынан тексерілді."
                    : `Әкімші адресі: ${shortKey(vaultData.admin)}. Бұл әмиянда әкімші рұқсаты жоқ.`}</p>
                </div>
                <a className="admin-address-link" href={explorerAddress(vaultData.admin)} target="_blank" rel="noreferrer">Әкімшіні Explorer-де көру ↗</a>
              </div>
              <div className="admin-roadmap">
                <div><span className="roadmap-state complete">✓</span><div><strong>Vault және үлес токені</strong><small>On-chain құрылды</small></div></div>
                <div><span className="roadmap-state complete">✓</span><div><strong>Депозит / шығару</strong><small>Token Program CPI белсенді</small></div></div>
                <div><span className="roadmap-state pending">…</span><div><strong>Raydium CLMM / swap / ребаланс</strong><small>Бұл бағдарлама нұсқасында іске асырылмаған</small></div></div>
              </div>
            </>
          )}
        </section>

        <section className="bottom-grid">
          <div className="panel activity-panel" id="activity">
            <div className="section-heading compact"><div><span className="eyebrow">04 — ТАРИХ</span><h2>Соңғы әрекеттер</h2></div><span className="history-mark">↗</span></div>
            {activity.length ? <div className="activity-list">{activity.map((item, index) => <div className="activity-item" key={`${item.signature}-${index}`}>
              <span className="activity-icon">{item.title.includes("Депозит") ? "↓" : item.title.includes("Шығару") ? "↑" : "◈"}</span><div className="activity-copy"><strong>{item.title}</strong><small>{item.detail}</small></div><a href={explorerTransaction(item.signature)} target="_blank" rel="noreferrer">Explorer ↗</a>
            </div>)}</div> : <div className="empty-activity"><span className="empty-icon">⌁</span><strong>Әзірше әрекет жоқ</strong><p>Депозит немесе шығару транзакциялары осы сессияда көрінеді.</p></div>}
          </div>
          <div className="panel explain-panel" id="how-it-works">
            <span className="eyebrow">ҚАЛАЙ ЖҰМЫС ІСТЕЙДІ</span>
            <div className="explain-step"><span>01</span><div><strong>Салымды аудару</strong><p>Token Program CPI арқылы актив PDA қоймасына түседі.</p></div></div>
            <div className="explain-step"><span>02</span><div><strong>Үлес шығару</strong><p>Mint authority — vault PDA. Үлес бұрынғы активтерге сай есептеледі.</p></div></div>
            <div className="explain-step"><span>03</span><div><strong>Қауіпсіз шығару</strong><p>Share жағылады; PDA өз қолтаңбасымен активті иесіне қайтарады.</p></div></div>
          </div>
        </section>
        <DemoDay />
        <footer className="footer"><span>CANOPY · SOLANA VAULT DEMO</span><span>Non-custodial by design · {RPC_URL}</span></footer>
      </main>
    </div>
  );
}

function AddressRow({ label, value }: { label: string; value: PublicKey }) {
  return <div className="address-row"><span>{label}</span><a href={explorerAddress(value)} target="_blank" rel="noreferrer"><code>{shortKey(value)}</code><span>↗</span></a></div>;
}
