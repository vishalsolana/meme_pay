export const USDC_DECIMALS = 6;

/** "12.5" -> 12_500_000n. Rejects negatives, >6 decimals, and anything that is not a plain decimal. */
export function parseUsdcAmount(input: string): bigint {
  const s = input.trim();
  if (!/^\d+(\.\d+)?$/.test(s)) throw new Error(`Invalid amount: "${input}"`);
  const [whole, frac = ""] = s.split(".");
  if (frac.length > USDC_DECIMALS) throw new Error(`Too many decimals (max ${USDC_DECIMALS}): "${input}"`);
  return BigInt(whole) * 10n ** BigInt(USDC_DECIMALS) + BigInt(frac.padEnd(USDC_DECIMALS, "0"));
}

/** 12_500_000n -> "12.50" (at least 2 decimals, trailing zeros trimmed beyond that). */
export function formatUsdc(amount: bigint): string {
  const base = 10n ** BigInt(USDC_DECIMALS);
  const whole = amount / base;
  let frac = (amount % base).toString().padStart(USDC_DECIMALS, "0").replace(/0+$/, "");
  if (frac.length < 2) frac = frac.padEnd(2, "0");
  return `${whole}.${frac}`;
}
