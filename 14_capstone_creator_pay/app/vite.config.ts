import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// web3.js / anchor expect Node's Buffer and `global`; polyfilled in src/main.tsx and here.
export default defineConfig({
  plugins: [react()],
  define: { global: "globalThis" },
  resolve: { alias: { buffer: "buffer/" } },
  server: {
    port: 5174,
    // The public mainnet RPC answers 403 to requests carrying a browser Origin header.
    // In dev, Pyth reads go through this proxy (Origin stripped); in production set VITE_MAINNET_RPC
    // to a keyed RPC provider instead.
    proxy: {
      "/mainnet-rpc": {
        target: "https://api.mainnet-beta.solana.com",
        changeOrigin: true,
        rewrite: () => "/",
        configure: (proxy: any) => proxy.on("proxyReq", (req: any) => req.removeHeader("origin")),
      },
    },
  },
  test: { environment: "node" },
} as any);
