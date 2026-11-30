import "./polyfills";
import { StrictMode, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { UnsafeBurnerWalletAdapter } from "@solana/wallet-adapter-unsafe-burner";
import { PhantomWalletAdapter } from "@solana/wallet-adapter-phantom";
import { SolflareWalletAdapter } from "@solana/wallet-adapter-solflare";
import "@solana/wallet-adapter-react-ui/styles.css";
import App from "./App";
import "./styles.css";

const cluster = import.meta.env.VITE_CLUSTER || "localnet";
if (cluster !== "localnet" && cluster !== "devnet") {
  throw new Error("VITE_CLUSTER тек localnet немесе devnet болуы керек.");
}
const endpoint = import.meta.env.VITE_RPC_URL
  || (cluster === "devnet" ? "https://api.devnet.solana.com" : "http://127.0.0.1:8899");

function Root() {
  const wallets = useMemo(
    () => cluster === "devnet"
      ? [new PhantomWalletAdapter(), new SolflareWalletAdapter()]
      : [new UnsafeBurnerWalletAdapter()],
    [],
  );
  return (
    <ConnectionProvider endpoint={endpoint} config={{ commitment: "confirmed" }}>
      <WalletProvider wallets={wallets} autoConnect>
        <WalletModalProvider>
          <App />
        </WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
