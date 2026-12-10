import { errorResponse, json } from "@/lib/http";
import { merchantFromRequest } from "@/lib/merchantAuth";
import { merchantSummary } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** The shop and its totals. Auth: wallet session (+ X-Merchant-Id) or Authorization: Bearer <dashboardKey>. */
export async function GET(req: Request) {
  try {
    return json(await merchantSummary(await merchantFromRequest(req)));
  } catch (e) {
    return errorResponse(e);
  }
}
