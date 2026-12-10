import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { getConfig } from "./config";

export const ADMIN_COOKIE = "mp_admin";
export const ADMIN_SESSION_SECONDS = 12 * 3600;

const MAX_FAILURES = 5;
const LOCK_MS = 15 * 60_000;
const failures = new Map<string, { count: number; until: number }>();

export const adminEnabled = () => getConfig().ADMIN_PASSWORD !== "";

const sha = (s: string) => createHash("sha256").update(s).digest();
const equal = (a: Buffer, b: Buffer) => a.length === b.length && timingSafeEqual(a, b);
/** Sessions are signed with a key derived from the password, so changing the password logs everyone out. */
const sign = (data: string) =>
  createHmac("sha256", sha(`memepay-admin-session:${getConfig().ADMIN_PASSWORD}`)).update(data).digest("base64url");

/** Minutes left on a lockout for this client, or 0. */
export function lockedMinutes(client: string, now = Date.now()): number {
  const f = failures.get(client);
  if (!f || f.count < MAX_FAILURES) return 0;
  if (now >= f.until) {
    failures.delete(client);
    return 0;
  }
  return Math.ceil((f.until - now) / 60_000);
}

/** Constant-time password check, with a lockout after repeated failures from one client. */
export function checkAdminPassword(password: unknown, client: string, now = Date.now()): boolean {
  if (!adminEnabled() || lockedMinutes(client, now) > 0) return false;
  const ok = typeof password === "string" && equal(sha(password), sha(getConfig().ADMIN_PASSWORD));
  if (ok) {
    failures.delete(client);
  } else {
    const f = failures.get(client) ?? { count: 0, until: 0 };
    f.count++;
    if (f.count >= MAX_FAILURES) f.until = now + LOCK_MS;
    failures.set(client, f);
  }
  return ok;
}

export function createAdminSession(now = Date.now()): string {
  const exp = String(Math.floor(now / 1000) + ADMIN_SESSION_SECONDS);
  return `${exp}.${sign(exp)}`;
}

export function verifyAdminSession(token: string | undefined, now = Date.now()): boolean {
  if (!adminEnabled() || !token) return false;
  const [exp, mac] = token.split(".");
  if (!exp || !mac || !/^\d+$/.test(exp)) return false;
  if (!equal(Buffer.from(mac), Buffer.from(sign(exp)))) return false;
  return Number(exp) * 1000 > now;
}

/** Client id for the lockout. Behind Apache, the real address is the first X-Forwarded-For entry. */
export function clientId(req: Request): string {
  return req.headers.get("x-forwarded-for")?.split(",")[0].trim() || "local";
}

/** For tests. */
export function resetAdminLockouts() {
  failures.clear();
}
