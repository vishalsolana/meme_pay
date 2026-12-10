import { errorResponse, json, readJson } from "@/lib/http";
import { merchantFromRequest } from "@/lib/merchantAuth";
import { createPayment, listPayments } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** Create a payment request. Auth: wallet session (merchant panel) or Authorization: Bearer <dashboardKey> (API). */
export async function POST(req: Request) {
  try {
    const merchant = await merchantFromRequest(req);
    return json({ payment: await createPayment(merchant, await readJson(req)) }, 201);
  } catch (e) {
    return errorResponse(e);
  }
}

/** List the merchant's payments, newest first. */
export async function GET(req: Request) {
  try {
    const merchant = await merchantFromRequest(req);
    return json({ payments: await listPayments(merchant) });
  } catch (e) {
    return errorResponse(e);
  }
}
