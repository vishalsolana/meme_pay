import { beforeEach, describe, expect, it } from "vitest";
import { resetConfigCache } from "../src/lib/config";
import { checkAdminPassword, createAdminSession, lockedMinutes, resetAdminLockouts, verifyAdminSession } from "../src/lib/admin";

const PASSWORD = "correct-horse-battery";

function setPassword(pw: string) {
  process.env.ADMIN_PASSWORD = pw;
  resetConfigCache();
}

beforeEach(() => {
  process.env.APP_URL = "https://pay.example.com";
  process.env.DATABASE_URL = "postgresql://unused";
  process.env.SOLANA_RPC_URL = "https://rpc.example.com";
  setPassword(PASSWORD);
  resetAdminLockouts();
});

describe("admin auth", () => {
  it("accepts only the right password", () => {
    expect(checkAdminPassword(PASSWORD, "a")).toBe(true);
    expect(checkAdminPassword("wrong", "a")).toBe(false);
    expect(checkAdminPassword(undefined, "a")).toBe(false);
  });

  it("locks a client out after 5 wrong attempts, even for the right password", () => {
    const now = 1_000_000;
    for (let i = 0; i < 5; i++) checkAdminPassword("wrong", "attacker", now);
    expect(lockedMinutes("attacker", now)).toBe(15);
    expect(checkAdminPassword(PASSWORD, "attacker", now)).toBe(false);
    expect(checkAdminPassword(PASSWORD, "someone-else", now)).toBe(true);
    expect(checkAdminPassword(PASSWORD, "attacker", now + 16 * 60_000)).toBe(true);
  });

  it("issues sessions that expire and can't be forged", () => {
    const now = Date.now();
    const token = createAdminSession(now);
    expect(verifyAdminSession(token, now)).toBe(true);
    expect(verifyAdminSession(token, now + 13 * 3600_000)).toBe(false);
    const [exp, mac] = token.split(".");
    expect(verifyAdminSession(`${Number(exp) + 999999}.${mac}`, now)).toBe(false);
    expect(verifyAdminSession("garbage", now)).toBe(false);
    expect(verifyAdminSession(undefined, now)).toBe(false);
  });

  it("logs everyone out when the password changes", () => {
    const token = createAdminSession();
    setPassword("a-brand-new-password");
    expect(verifyAdminSession(token)).toBe(false);
  });

  it("is off when no password is set", () => {
    setPassword("");
    expect(checkAdminPassword("", "a")).toBe(false);
    expect(verifyAdminSession(createAdminSession())).toBe(false);
  });

  it("rejects passwords shorter than 12 characters in config", () => {
    setPassword("short");
    expect(() => checkAdminPassword("short", "a")).toThrow(/ADMIN_PASSWORD/);
  });
});
