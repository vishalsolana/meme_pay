import type { Metadata } from "next";
import { getConfig } from "@/lib/config";
import { WalletProviders } from "@/components/WalletProviders";
import { MerchantPanel } from "./MerchantPanel";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Merchant · Meme Pay", robots: { index: false, follow: false } };

export default function MerchantPage() {
  const { SOLANA_CLUSTER } = getConfig();
  return (
    <WalletProviders cluster={SOLANA_CLUSTER}>
      <MerchantPanel cluster={SOLANA_CLUSTER} />
    </WalletProviders>
  );
}
