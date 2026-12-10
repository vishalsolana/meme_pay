import { errorResponse, json, readJson } from "@/lib/http";
import { createMerchant } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** Register a merchant. The dashboardKey in the response is shown once; only its hash is stored. */
export async function POST(req: Request) {
  try {
    return json(await createMerchant(await readJson(req)), 201);
  } catch (e) {
    return errorResponse(e);
  }
}
