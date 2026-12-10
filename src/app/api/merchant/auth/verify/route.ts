import { getConfig } from "@/lib/config";
import { errorResponse, json, readJson } from "@/lib/http";
import { completeChallenge, MERCHANT_COOKIE, MERCHANT_SESSION_SECONDS } from "@/lib/merchantAuth";

export const dynamic = "force-dynamic";

/** Step 2 of wallet login: { nonce, signature (base64) } -> session cookie. */
export async function POST(req: Request) {
  try {
    const body = await readJson(req);
    const { wallet, token } = completeChallenge(body.nonce, body.signature);
    const res = json({ wallet });
    res.cookies.set(MERCHANT_COOKIE, token, {
      httpOnly: true,
      secure: getConfig().APP_URL.startsWith("https://"),
      sameSite: "strict",
      path: "/",
      maxAge: MERCHANT_SESSION_SECONDS,
    });
    return res;
  } catch (e) {
    return errorResponse(e);
  }
}
