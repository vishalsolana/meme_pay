import { errorResponse, json, readJson } from "@/lib/http";
import { authenticateMerchant, createPayment, listPayments } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** Create a payment request. Header: Authorization: Bearer <dashboardKey> */
export async function POST(req: Request) {
  try {
    const merchant = await authenticateMerchant(req.headers.get("authorization"));
    return json({ payment: await createPayment(merchant, await readJson(req)) }, 201);
  } catch (e) {
    return errorResponse(e);
  }
}

/** List the merchant's payments, newest first. */
export async function GET(req: Request) {
  try {
    const merchant = await authenticateMerchant(req.headers.get("authorization"));
    return json({ payments: await listPayments(merchant) });
  } catch (e) {
    return errorResponse(e);
  }
}
