import { errorResponse, json, readJson } from "@/lib/http";
import { createChallenge } from "@/lib/merchantAuth";
import { parsePublicKey } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** Step 1 of wallet login: { wallet } -> a one-time message to sign. */
export async function POST(req: Request) {
  try {
    const wallet = parsePublicKey((await readJson(req)).wallet, "wallet");
    return json(createChallenge(wallet));
  } catch (e) {
    return errorResponse(e);
  }
}
