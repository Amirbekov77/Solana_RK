import "./polyfills";
import { StrictMode, useMemo } from "react";
import { createRoot } from "react-dom/client";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { UnsafeBurnerWalletAdapter } from "@solana/wallet-adapter-unsafe-burner";
import "@solana/wallet-adapter-react-ui/styles.css";
import App from "./App";
import { IS_LOCAL, RPC_URL } from "./config";
import "./styles.css";

function Root() {
  // Wallet Standard wallets (Phantom, Solflare, Backpack…) are detected automatically.
  // The burner wallet is offered only on localnet so the demo works without a browser extension.
  const wallets = useMemo(() => (IS_LOCAL ? [new UnsafeBurnerWalletAdapter()] : []), []);
  return (
    <ConnectionProvider endpoint={RPC_URL} config={{ commitment: "confirmed" }}>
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
  </StrictMode>
);
