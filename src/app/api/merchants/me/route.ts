import { errorResponse, json } from "@/lib/http";
import { authenticateMerchant, merchantSummary } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** The logged-in merchant and their totals. Header: Authorization: Bearer <dashboardKey> */
export async function GET(req: Request) {
  try {
    return json(await merchantSummary(await authenticateMerchant(req.headers.get("authorization"))));
  } catch (e) {
    return errorResponse(e);
  }
}
