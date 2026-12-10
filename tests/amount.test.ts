import { describe, expect, it } from "vitest";
import { formatUsdc, parseUsdcAmount } from "@/lib/amount";

describe("USDC amounts", () => {
  it("parses decimals into base units", () => {
    expect(parseUsdcAmount("1")).toBe(1_000_000n);
    expect(parseUsdcAmount("0.5")).toBe(500_000n);
    expect(parseUsdcAmount("12.345678")).toBe(12_345_678n);
    expect(parseUsdcAmount(" 3.10 ")).toBe(3_100_000n);
  });

  it("rejects bad input", () => {
    for (const bad of ["", "-1", "1.2345678", "1e3", "abc", "1.", ".5", "1,5"]) {
      expect(() => parseUsdcAmount(bad), bad).toThrow();
    }
  });

  it("formats base units", () => {
    expect(formatUsdc(1_000_000n)).toBe("1.00");
    expect(formatUsdc(1_500_000n)).toBe("1.50");
    expect(formatUsdc(12_345_678n)).toBe("12.345678");
    expect(formatUsdc(10_000n)).toBe("0.01");
    expect(formatUsdc(0n)).toBe("0.00");
  });
});
