import { PublicKey } from "@solana/web3.js";
import { getConfig } from "./config";
import { createChainReader } from "./chain";
import { createJupiterClient } from "./jupiter";
import { assertPayable, getPaymentWithMerchant } from "./payments";
import { buildPaymentTx } from "./tx/buildPayment";
import { getPaymentOptions, swapSettingsFromConfig } from "./paymentOptions";
import { formatUsdc } from "./amount";
import { PaymentError } from "./errors";

/** Optional ?mint= on the transaction-request URL: the token the customer chose on the pay page. */
export function mintFromRequest(req: Request): string | undefined {
  const mint = new URL(req.url).searchParams.get("mint") ?? undefined;
  if (mint === undefined) return undefined;
  try {
    return new PublicKey(mint).toBase58();
  } catch {
    throw new PaymentError("BAD_REQUEST", "mint is not a valid token address.");
  }
}

export async function buildCheckoutTransaction(paymentId: string, payer: PublicKey, inputMint?: string, { requirePayable = true } = {}) {
  const payment = await getPaymentWithMerchant(paymentId);
  if (requirePayable) assertPayable(payment);
  const built = await buildPaymentTx({
    payer,
    merchant: new PublicKey(payment.merchant.wallet),
    usdcMint: new PublicKey(getConfig().USDC_MINT),
    amount: payment.amountUsdc,
    reference: new PublicKey(payment.reference),
    inputMint,
    chain: createChainReader(),
    jupiter: createJupiterClient(),
    settings: swapSettingsFromConfig(),
  });
  const paying = built.swap
    ? ` with ~${formatTokenShort(built.swap.expectedIn, built.swap.inputDecimals)} ${built.swap.inputSymbol}`
    : "";
  return { payment, built, message: `Pay ${formatUsdc(payment.amountUsdc)} USDC to ${payment.merchant.name}${paying}` };
}

export async function checkoutOptions(paymentId: string, payer: PublicKey) {
  const payment = await getPaymentWithMerchant(paymentId);
  assertPayable(payment);
  const result = await getPaymentOptions({
    payer,
    usdcMint: new PublicKey(getConfig().USDC_MINT),
    amount: payment.amountUsdc,
    chain: createChainReader(),
    jupiter: createJupiterClient(),
    settings: swapSettingsFromConfig(),
  });
  return { amountUsdc: formatUsdc(payment.amountUsdc), ...result };
}

function formatTokenShort(amount: bigint, decimals: number) {
  const n = Number(amount) / 10 ** decimals;
  return n >= 1000 ? Math.ceil(n).toLocaleString("en-US") : n.toPrecision(4).replace(/\.?0+$/, "");
}
