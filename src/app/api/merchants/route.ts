import { errorResponse, json, readJson } from "@/lib/http";
import { requireWallet } from "@/lib/merchantAuth";
import { createMerchant } from "@/lib/payments";

export const dynamic = "force-dynamic";

/**
 * Create a shop paid to the signed-in wallet (wallet login proves the merchant owns it).
 * The response's dashboardKey is an API key for server-to-server use (Authorization: Bearer); it is shown once.
 */
export async function POST(req: Request) {
  try {
    const wallet = requireWallet(req);
    const body = await readJson(req);
    return json(await createMerchant({ name: body.name, wallet }), 201);
  } catch (e) {
    return errorResponse(e);
  }
}
