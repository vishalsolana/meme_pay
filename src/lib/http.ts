import { NextResponse } from "next/server";
import { PaymentError } from "./errors";

/** Solana Pay wallets call us cross-origin. */
export const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

export function json(body: unknown, status = 200, headers: Record<string, string> = {}) {
  return NextResponse.json(body, { status, headers: { "Cache-Control": "no-store", ...headers } });
}

export function errorResponse(e: unknown, headers: Record<string, string> = {}) {
  if (e instanceof PaymentError) {
    // `message` is what Solana Pay wallets display; `error` is the machine-readable code.
    return json({ error: e.code, message: e.message }, e.status, headers);
  }
  console.error(e);
  return json({ error: "INTERNAL", message: "Something went wrong. Please try again." }, 500, headers);
}

export async function readJson(req: Request): Promise<Record<string, unknown>> {
  try {
    const body = await req.json();
    if (body && typeof body === "object" && !Array.isArray(body)) return body as Record<string, unknown>;
  } catch {
    /* fall through */
  }
  throw new PaymentError("BAD_REQUEST", "Request body must be a JSON object.");
}
