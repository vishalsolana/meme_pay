import { createHash, createHmac, createPublicKey, randomBytes, timingSafeEqual, verify } from "node:crypto";
import { PublicKey } from "@solana/web3.js";
import type { Merchant } from "@/generated/prisma/client";
import { getConfig } from "./config";
import { getDb } from "./db";
import { PaymentError } from "./errors";
import { authenticateMerchant } from "./payments";

/**
 * Merchant login with their wallet ("Sign in with Solana"): the merchant signs a one-time message
 * in Phantom/Solflare. That proves they own the wallet their shop is paid to. Signing a message
 * never moves funds and costs no fee. A signed, HttpOnly session cookie then identifies the wallet.
 */

export const MERCHANT_COOKIE = "mp_merchant";
export const MERCHANT_SESSION_SECONDS = 7 * 24 * 3600;
const CHALLENGE_TTL_MS = 5 * 60_000;
const MAX_PENDING_CHALLENGES = 10_000;

const challenges = new Map<string, { wallet: string; message: string; expires: number }>();

function secret(): Buffer {
  const { SESSION_SECRET, DATABASE_URL, ADMIN_PASSWORD } = getConfig();
  // Without SESSION_SECRET, derive one from server-only secrets so sessions survive restarts.
  return createHash("sha256").update(`memepay-merchant-session:${SESSION_SECRET || `${DATABASE_URL}|${ADMIN_PASSWORD}`}`).digest();
}
const sign = (data: string) => createHmac("sha256", secret()).update(data).digest("base64url");
const host = () => new URL(getConfig().APP_URL).host;

/** Step 1: a one-time message for this wallet to sign. */
export function createChallenge(wallet: PublicKey, now = Date.now()) {
  for (const [n, c] of challenges) if (c.expires < now) challenges.delete(n);
  if (challenges.size >= MAX_PENDING_CHALLENGES) throw new PaymentError("BAD_REQUEST", "Too many login attempts. Try again in a minute.");
  const nonce = randomBytes(16).toString("hex");
  const message = [
    `${host()} wants you to sign in with your Solana account:`,
    wallet.toBase58(),
    "",
    "Sign in to the Meme Pay merchant panel. This does not move any funds and costs no fee.",
    "",
    `Nonce: ${nonce}`,
    `Issued At: ${new Date(now).toISOString()}`,
  ].join("\n");
  challenges.set(nonce, { wallet: wallet.toBase58(), message, expires: now + CHALLENGE_TTL_MS });
  return { nonce, message };
}

/** Ed25519 signature check: a Solana address is the raw public key. */
export function verifyWalletSignature(wallet: PublicKey, message: string, signature: Uint8Array): boolean {
  if (signature.length !== 64) return false;
  try {
    const key = createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: Buffer.from(wallet.toBytes()).toString("base64url") }, format: "jwk" });
    return verify(null, Buffer.from(message, "utf8"), key, signature);
  } catch {
    return false;
  }
}

/** Step 2: check the signed challenge (once) and return a session token for the wallet. */
export function completeChallenge(nonce: unknown, signature: unknown, now = Date.now()): { wallet: string; token: string } {
  const c = typeof nonce === "string" ? challenges.get(nonce) : undefined;
  if (!c || c.expires < now) throw new PaymentError("UNAUTHORIZED", "Login request expired. Please try again.");
  challenges.delete(nonce as string); // one use only
  let sig: Uint8Array;
  try {
    sig = Buffer.from(String(signature), "base64");
  } catch {
    throw new PaymentError("UNAUTHORIZED", "Invalid signature.");
  }
  if (!verifyWalletSignature(new PublicKey(c.wallet), c.message, sig)) throw new PaymentError("UNAUTHORIZED", "Invalid signature.");
  return { wallet: c.wallet, token: createSession(c.wallet, now) };
}

export function createSession(wallet: string, now = Date.now()) {
  const payload = `${wallet}.${Math.floor(now / 1000) + MERCHANT_SESSION_SECONDS}`;
  return `${payload}.${sign(payload)}`;
}

/** The wallet a session token belongs to, or null if it's missing, forged or expired. */
export function sessionWallet(token: string | undefined, now = Date.now()): string | null {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [wallet, exp, mac] = parts;
  const expected = Buffer.from(sign(`${wallet}.${exp}`));
  const given = Buffer.from(mac);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null;
  if (!/^\d+$/.test(exp) || Number(exp) * 1000 <= now) return null;
  return wallet;
}

function cookieValue(req: Request, name: string): string | undefined {
  const header = req.headers.get("cookie");
  if (!header) return undefined;
  for (const part of header.split(";")) {
    const [k, ...v] = part.trim().split("=");
    if (k === name) return decodeURIComponent(v.join("="));
  }
  return undefined;
}

export const walletFromRequest = (req: Request) => sessionWallet(cookieValue(req, MERCHANT_COOKIE));

export function requireWallet(req: Request): string {
  const wallet = walletFromRequest(req);
  if (!wallet) throw new PaymentError("UNAUTHORIZED", "Please connect your wallet and sign in.");
  return wallet;
}

/**
 * The shop a request acts for. API clients: Authorization: Bearer <dashboardKey>.
 * Merchant panel: the wallet session cookie, plus X-Merchant-Id to pick one of the wallet's shops.
 */
export async function merchantFromRequest(req: Request): Promise<Merchant> {
  const auth = req.headers.get("authorization");
  if (auth) return authenticateMerchant(auth);
  const wallet = requireWallet(req);
  const id = req.headers.get("x-merchant-id");
  const merchant = await getDb().merchant.findFirst({
    where: { wallet, ...(id ? { id } : {}) },
    orderBy: { createdAt: "desc" },
  });
  if (!merchant) throw new PaymentError("NOT_FOUND", "No shop found for this wallet.");
  return merchant;
}

/** For tests. */
export function resetChallenges() {
  challenges.clear();
}
