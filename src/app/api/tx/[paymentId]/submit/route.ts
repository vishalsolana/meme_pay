import { PublicKey, VersionedTransaction } from "@solana/web3.js";
import { getConnection } from "@/lib/chain";
import { PaymentError } from "@/lib/errors";
import { errorResponse, json, readJson } from "@/lib/http";
import { assertPayable, getPaymentWithMerchant } from "@/lib/payments";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ paymentId: string }> };

/**
 * Relay for the pay page: the customer's wallet only signs (it can't add a second signature itself
 * when Meme Pay's gas wallet is the fee payer), and we broadcast through our RPC.
 * Only transactions for this payment are accepted; any change to one we signed breaks our signature.
 */
export async function POST(req: Request, { params }: Ctx) {
  try {
    const { paymentId } = await params;
    const body = await readJson(req);
    if (typeof body.transaction !== "string") throw new PaymentError("BAD_REQUEST", "transaction is required.");

    let tx: VersionedTransaction;
    try {
      tx = VersionedTransaction.deserialize(Buffer.from(body.transaction, "base64"));
    } catch {
      throw new PaymentError("BAD_REQUEST", "transaction is not a valid Solana transaction.");
    }

    const payment = await getPaymentWithMerchant(paymentId);
    assertPayable(payment);
    const reference = new PublicKey(payment.reference);
    if (!tx.message.staticAccountKeys.some((k) => k.equals(reference))) {
      throw new PaymentError("BAD_REQUEST", "This transaction is not for this payment.");
    }
    const signers = tx.message.header.numRequiredSignatures;
    if (tx.signatures.slice(0, signers).some((sig) => sig.every((b) => b === 0))) {
      throw new PaymentError("BAD_REQUEST", "The transaction is missing a signature.");
    }

    try {
      // Preflight simulates first: a transaction that would fail is rejected without costing a fee.
      const signature = await getConnection().sendRawTransaction(tx.serialize(), { maxRetries: 5 });
      return json({ signature });
    } catch (e) {
      const msg = (e as Error).message ?? "";
      console.warn(`[payment ${paymentId}] submit failed: ${msg.split("\n")[0]}`);
      throw new PaymentError(
        "BAD_REQUEST",
        /blockhash not found|expired/i.test(msg)
          ? "The transaction took too long to approve. Please try again."
          : /0x1771|6001|slippage/i.test(msg)
            ? "The price moved too much. Please try again."
            : "The transaction would fail on-chain (balance or price changed). Please try again.",
      );
    }
  } catch (e) {
    return errorResponse(e);
  }
}
