import { errorResponse, json } from "@/lib/http";
import { publicPayment, refreshPaymentStatus } from "@/lib/payments";

export const dynamic = "force-dynamic";

/** Public status (pending / paid / expired). Checks the chain and verifies before reporting "PAID". */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const payment = await refreshPaymentStatus(id);
    return json({ payment: publicPayment(payment, payment.merchant) });
  } catch (e) {
    return errorResponse(e);
  }
}
