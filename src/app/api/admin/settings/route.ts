import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { ADMIN_COOKIE, verifyAdminSession } from "@/lib/admin";
import { PaymentError } from "@/lib/errors";
import { errorResponse, json, readJson } from "@/lib/http";
import { saveSiteSettings } from "@/lib/settings";

export const dynamic = "force-dynamic";

/** Save site settings (X link, token CA, ticker). Admin session required. */
export async function POST(req: Request) {
  try {
    if (!verifyAdminSession((await cookies()).get(ADMIN_COOKIE)?.value)) {
      throw new PaymentError("UNAUTHORIZED", "Admin login required.");
    }
    const settings = await saveSiteSettings(await readJson(req));
    revalidatePath("/");
    return json({ settings });
  } catch (e) {
    return errorResponse(e);
  }
}
