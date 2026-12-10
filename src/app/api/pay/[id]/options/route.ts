import { errorResponse, json } from "@/lib/http";
import { parsePublicKey } from "@/lib/payments";
import { checkoutOptions } from "@/lib/checkout";

export const dynamic = "force-dynamic";

/** GET /api/pay/<id>/options?account=<wallet>: which of the customer's tokens can pay, with live quotes. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const payer = parsePublicKey(new URL(req.url).searchParams.get("account") ?? undefined, "account");
    return json(await checkoutOptions(id, payer));
  } catch (e) {
    return errorResponse(e);
  }
}
