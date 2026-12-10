import type { Metadata } from "next";
import { getConfig } from "@/lib/config";
import { MerchantPanel } from "./MerchantPanel";

export const dynamic = "force-dynamic";
export const metadata: Metadata = { title: "Merchant · Meme Pay", robots: { index: false, follow: false } };

export default function MerchantPage() {
  return <MerchantPanel cluster={getConfig().SOLANA_CLUSTER} />;
}
