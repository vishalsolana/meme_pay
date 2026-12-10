// Solana Pay transaction request endpoint.
// Spec: https://docs.solanapay.com/spec#specification-transaction-request
// Optional ?mint=<token> picks the token to pay with (set by our pay page). Without it, a QR
// scanned in a wallet pays with USDC if the wallet has enough, otherwise with its best token.
import { getConfig } from "@/lib/config";
import { CORS_HEADERS, errorResponse, json, readJson } from "@/lib/http";
import { getPaymentWithMerchant, parsePublicKey } from "@/lib/payments";
import { buildCheckoutTransaction, mintFromRequest } from "@/lib/checkout";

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
    const mint = mintFromRequest(req);
    const payer = parsePublicKey((await readJson(req)).account, "account");
    const { built, message } = await buildCheckoutTransaction(paymentId, payer, mint);
    return json({ transaction: Buffer.from(built.transaction.serialize()).toString("base64"), message }, 200, CORS_HEADERS);
  } catch (e) {
    return errorResponse(e, CORS_HEADERS);
  }
}
