"use client";

import { useMemo } from "react";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import "@solana/wallet-adapter-react-ui/styles.css";

/**
 * Phantom, Solflare, Backpack etc. register themselves through the Wallet Standard,
 * so no per-wallet adapters are needed. The endpoint is only used to tell wallets which
 * cluster we are on: the wallet sends the transaction through its own RPC, and status
 * comes from our API, so the Helius key never reaches the browser.
 */
export function WalletProviders({ cluster, children }: { cluster: "mainnet-beta" | "devnet"; children: React.ReactNode }) {
  const endpoint = useMemo(
    () => (cluster === "devnet" ? "https://api.devnet.solana.com" : "https://api.mainnet-beta.solana.com"),
    [cluster],
  );
  return (
    <ConnectionProvider endpoint={endpoint}>
      <WalletProvider wallets={[]} autoConnect>
        <WalletModalProvider>{children}</WalletModalProvider>
      </WalletProvider>
    </ConnectionProvider>
  );
}
