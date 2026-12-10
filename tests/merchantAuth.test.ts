import { createPrivateKey, sign } from "node:crypto";
import { beforeEach, describe, expect, it } from "vitest";
import { Keypair } from "@solana/web3.js";
import { resetConfigCache } from "@/lib/config";
import { completeChallenge, createChallenge, createSession, resetChallenges, sessionWallet, walletFromRequest } from "@/lib/merchantAuth";

/** What Phantom's signMessage does: Ed25519 over the UTF-8 message. */
function walletSign(kp: Keypair, message: string) {
  const key = createPrivateKey({
    key: {
      kty: "OKP",
      crv: "Ed25519",
      d: Buffer.from(kp.secretKey.slice(0, 32)).toString("base64url"),
      x: Buffer.from(kp.publicKey.toBytes()).toString("base64url"),
    },
    format: "jwk",
  });
  return sign(null, Buffer.from(message, "utf8"), key).toString("base64");
}

beforeEach(() => {
  process.env.APP_URL = "https://memepay.example.com";
  process.env.DATABASE_URL = "postgresql://unused";
  process.env.SOLANA_RPC_URL = "https://rpc.example.com";
  process.env.SESSION_SECRET = "test-secret-test-secret-test-secret";
  resetConfigCache();
  resetChallenges();
});

describe("merchant wallet login", () => {
  it("signs in the wallet that signed the challenge", () => {
    const kp = Keypair.generate();
    const { nonce, message } = createChallenge(kp.publicKey);
    expect(message).toContain("memepay.example.com wants you to sign in");
    expect(message).toContain(kp.publicKey.toBase58());
    expect(message).toContain("does not move any funds");
    const { wallet, token } = completeChallenge(nonce, walletSign(kp, message));
    expect(wallet).toBe(kp.publicKey.toBase58());
    expect(sessionWallet(token)).toBe(wallet);
  });

  it("rejects a signature from a different wallet", () => {
    const owner = Keypair.generate();
    const attacker = Keypair.generate();
    const { nonce, message } = createChallenge(owner.publicKey);
    expect(() => completeChallenge(nonce, walletSign(attacker, message))).toThrow(/Invalid signature/);
  });

  it("rejects a signature over a different message", () => {
    const kp = Keypair.generate();
    const { nonce } = createChallenge(kp.publicKey);
    expect(() => completeChallenge(nonce, walletSign(kp, "something else"))).toThrow(/Invalid signature/);
  });

  it("uses each challenge once, and only within 5 minutes", () => {
    const kp = Keypair.generate();
    const a = createChallenge(kp.publicKey);
    completeChallenge(a.nonce, walletSign(kp, a.message));
    expect(() => completeChallenge(a.nonce, walletSign(kp, a.message))).toThrow(/expired/);

    const now = Date.now();
    const b = createChallenge(kp.publicKey, now);
    expect(() => completeChallenge(b.nonce, walletSign(kp, b.message), now + 6 * 60_000)).toThrow(/expired/);
  });

  it("sessions can't be forged, expire after 7 days, and die when the secret changes", () => {
    const wallet = Keypair.generate().publicKey.toBase58();
    const token = createSession(wallet);
    const [, exp, mac] = token.split(".");
    expect(sessionWallet(`${Keypair.generate().publicKey.toBase58()}.${exp}.${mac}`)).toBeNull(); // swapped wallet
    expect(sessionWallet(token, Date.now() + 8 * 24 * 3600_000)).toBeNull();
    expect(sessionWallet("junk")).toBeNull();
    process.env.SESSION_SECRET = "another-secret-another-secret-xx";
    resetConfigCache();
    expect(sessionWallet(token)).toBeNull();
  });

  it("reads the session from the request cookie", () => {
    const wallet = Keypair.generate().publicKey.toBase58();
    const req = new Request("https://x/api", { headers: { cookie: `other=1; mp_merchant=${encodeURIComponent(createSession(wallet))}` } });
    expect(walletFromRequest(req)).toBe(wallet);
    expect(walletFromRequest(new Request("https://x/api"))).toBeNull();
  });
});
