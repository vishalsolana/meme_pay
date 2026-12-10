import { describe, expect, it } from "vitest";
import { validateSettings } from "@/lib/settings";

const CA = "7AeEx38uRVENHJXT7JT9A7mTpp1rLyWptoRbBoLwpump";

describe("site settings validation", () => {
  it("accepts an X link, a handle, a CA and a ticker", () => {
    expect(validateSettings({ twitterUrl: "https://x.com/memepay", tokenCa: ` ${CA} `, tokenSymbol: "$MEMEPAY" })).toEqual({
      twitterUrl: "https://x.com/memepay",
      tokenCa: CA,
      tokenSymbol: "MEMEPAY",
    });
    expect(validateSettings({ twitterUrl: "@memepay" }).twitterUrl).toBe("https://x.com/memepay");
    expect(validateSettings({ twitterUrl: "https://twitter.com/memepay" }).twitterUrl).toBe("https://twitter.com/memepay");
  });

  it("allows clearing everything", () => {
    expect(validateSettings({})).toEqual({ twitterUrl: "", tokenCa: "", tokenSymbol: "" });
  });

  it("rejects links that aren't X, non-https links and scripts", () => {
    expect(() => validateSettings({ twitterUrl: "https://evil.example/x.com" })).toThrow(/x\.com/);
    expect(() => validateSettings({ twitterUrl: "http://x.com/memepay" })).toThrow(/x\.com/);
    expect(() => validateSettings({ twitterUrl: "javascript:alert(1)" })).toThrow();
  });

  it("rejects an invalid CA or ticker", () => {
    expect(() => validateSettings({ tokenCa: "0x1234" })).toThrow(/Solana address/);
    expect(() => validateSettings({ tokenSymbol: "TOO LONG TICKER" })).toThrow(/Ticker/);
  });
});
