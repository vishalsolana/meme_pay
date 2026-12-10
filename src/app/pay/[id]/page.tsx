import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { getConfig } from "@/lib/config";
import { PaymentError } from "@/lib/errors";
import { getPaymentWithMerchant, publicPayment } from "@/lib/payments";
import { WalletProviders } from "@/components/WalletProviders";
import { PayClient } from "./PayClient";

export const dynamic = "force-dynamic";

export default async function PayPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  let payment;
  try {
    const row = await getPaymentWithMerchant(id);
    payment = publicPayment(row, row.merchant);
  } catch (e) {
    if (e instanceof PaymentError && e.code === "NOT_FOUND") notFound();
    throw e;
  }
  const qrSvg = await QRCode.toString(payment.solanaPayUrl, { type: "svg", margin: 1, errorCorrectionLevel: "M" });

  return (
    <WalletProviders cluster={getConfig().SOLANA_CLUSTER}>
      <PayClient initial={payment} qrSvg={qrSvg} />
    </WalletProviders>
  );
}
