// Dry run: build the exact transaction a wallet would get for `account` (and ?mint=), simulate it, never send it.
import { getConfig } from "@/lib/config";
import { getConnection } from "@/lib/chain";
import { errorResponse, json, readJson } from "@/lib/http";
import { parsePublicKey } from "@/lib/payments";
import { buildCheckoutTransaction, mintFromRequest } from "@/lib/checkout";
import { simulate } from "@/lib/simulate";

export const dynamic = "force-dynamic";

export async function POST(req: Request, { params }: { params: Promise<{ paymentId: string }> }) {
  if (!getConfig().ENABLE_DRY_RUN_API) return json({ error: "NOT_FOUND", message: "Dry-run API is disabled." }, 404);
  try {
    const { paymentId } = await params;
    const mint = mintFromRequest(req);
    const payer = parsePublicKey((await readJson(req)).account, "account");
    const { built, message } = await buildCheckoutTransaction(paymentId, payer, mint, { requirePayable: false });
    const report = await simulate(getConnection(), built.transaction);
    return json({
      dryRun: true,
      message,
      inputMint: built.inputMint,
      swap: built.swap
        ? { mode: built.swap.mode, expectedIn: built.swap.expectedIn.toString(), maxIn: built.swap.maxIn.toString(), minOut: built.swap.minOut.toString(), priceImpact: built.swap.priceImpact }
        : null,
      sizeBytes: built.transaction.serialize().length,
      createsMerchantAccount: built.createsMerchantAccount,
      priorityFeeMicroLamports: built.priorityFeeMicroLamports,
      simulation: report,
    });
  } catch (e) {
    return errorResponse(e);
  }
}
