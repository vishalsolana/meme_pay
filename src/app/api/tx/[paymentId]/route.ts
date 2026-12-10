// Solana Pay transaction request endpoint.
// Spec: https://docs.solanapay.com/spec#specification-transaction-request
import { PublicKey } from "@solana/web3.js";
import { getConfig } from "@/lib/config";
import { createChainReader } from "@/lib/chain";
import { CORS_HEADERS, errorResponse, json, readJson } from "@/lib/http";
import { assertPayable, getPaymentWithMerchant, parsePublicKey } from "@/lib/payments";
import { buildUsdcPaymentTx } from "@/lib/tx/buildUsdcPayment";
import { formatUsdc } from "@/lib/amount";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ paymentId: string }> };

export function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/** Wallet shows this label and icon before asking the customer to approve. */
export async function GET(_req: Request, { params }: Ctx) {
  try {
    const { paymentId } = await params;
    const payment = await getPaymentWithMerchant(paymentId);
    return json({ label: `Meme Pay · ${payment.merchant.name}`, icon: `${getConfig().APP_URL}/icon.svg` }, 200, CORS_HEADERS);
  } catch (e) {
    return errorResponse(e, CORS_HEADERS);
  }
}

/** Wallet sends { account }, we answer with the unsigned, base64-serialized transaction. */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { paymentId } = await params;
    const payer = parsePublicKey((await readJson(req)).account, "account");
    const payment = await getPaymentWithMerchant(paymentId);
    assertPayable(payment);

    const { transaction } = await buildUsdcPaymentTx({
      payer,
      merchant: new PublicKey(payment.merchant.wallet),
      usdcMint: new PublicKey(getConfig().USDC_MINT),
      amount: payment.amountUsdc,
      reference: new PublicKey(payment.reference),
      chain: createChainReader(),
    });

    return json(
      {
        transaction: Buffer.from(transaction.serialize()).toString("base64"),
        message: `Pay ${formatUsdc(payment.amountUsdc)} USDC to ${payment.merchant.name}`,
      },
      200,
      CORS_HEADERS,
    );
  } catch (e) {
    return errorResponse(e, CORS_HEADERS);
  }
}
