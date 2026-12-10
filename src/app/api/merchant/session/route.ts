import { getDb } from "@/lib/db";
import { errorResponse, json } from "@/lib/http";
import { requireWallet } from "@/lib/merchantAuth";
import { publicMerchant } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** The signed-in wallet and its shops (newest first). 401 if not signed in. */
export async function GET(req: Request) {
  try {
    const wallet = requireWallet(req);
    const shops = await getDb().merchant.findMany({ where: { wallet }, orderBy: { createdAt: "desc" } });
    return json({ wallet, shops: shops.map(publicMerchant) });
  } catch (e) {
    return errorResponse(e);
  }
}
