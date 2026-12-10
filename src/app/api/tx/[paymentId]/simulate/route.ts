// Dry run: build the exact transaction a wallet would get for `account`, simulate it, never send it.
import { PublicKey } from "@solana/web3.js";
import { getConfig } from "@/lib/config";
import { createChainReader, getConnection } from "@/lib/chain";
import { errorResponse, json, readJson } from "@/lib/http";
import { getPaymentWithMerchant, parsePublicKey } from "@/lib/payments";
import { buildUsdcPaymentTx } from "@/lib/tx/buildUsdcPayment";
import { simulate } from "@/lib/simulate";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ paymentId: string }> }) {
  if (!getConfig().ENABLE_DRY_RUN_API) return json({ error: "NOT_FOUND", message: "Dry-run API is disabled." }, 404);
  try {
    const { paymentId } = await params;
    const payer = parsePublicKey((await readJson(req)).account, "account");
    const payment = await getPaymentWithMerchant(paymentId);
    const built = await buildUsdcPaymentTx({
      payer,
      merchant: new PublicKey(payment.merchant.wallet),
      usdcMint: new PublicKey(getConfig().USDC_MINT),
      amount: payment.amountUsdc,
      reference: new PublicKey(payment.reference),
      chain: createChainReader(),
    });
    const report = await simulate(getConnection(), built.transaction);
    return json({
      dryRun: true,
      sizeBytes: built.transaction.serialize().length,
      createsMerchantAccount: built.createsMerchantAccount,
      priorityFeeMicroLamports: built.priorityFeeMicroLamports,
      simulation: report,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
