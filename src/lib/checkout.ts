import { PublicKey } from "@solana/web3.js";
import { getConfig } from "./config";
import { createChainReader } from "./chain";
import { createJupiterClient } from "./jupiter";
import { assertPayable, getPaymentWithMerchant } from "./payments";
import { buildPaymentTx, expectedSetupFee } from "./tx/buildPayment";
import { recordSponsored, sponsorFor } from "./gasWallet";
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
  const chain = createChainReader();
  const jupiter = createJupiterClient();
  const sponsorship = await sponsorFor(payer, chain, jupiter);
  const built = await buildPaymentTx({
    payer,
    merchant: new PublicKey(payment.merchant.wallet),
    usdcMint: new PublicKey(getConfig().USDC_MINT),
    amount: payment.amountUsdc,
    reference: new PublicKey(payment.reference),
    inputMint,
    chain,
    jupiter,
    settings: swapSettingsFromConfig(),
    sponsor: sponsorship.ok ? sponsorship.info : undefined,
  });
  if (built.sponsored && sponsorship.ok) {
    // The gas wallet signs as fee payer. Its signature covers this exact message, so the transaction
    // can't be altered afterwards; the customer adds their signature in their wallet.
    built.transaction.sign([sponsorship.keypair]);
    recordSponsored(payer);
  }
  const paying = built.swap
    ? ` with ~${formatTokenShort(built.swap.expectedIn, built.swap.inputDecimals)} ${built.swap.inputSymbol}`
    : "";
  const fee = built.sponsored ? " · network fee paid by Meme Pay" : "";
  return { payment, built, message: `Pay ${formatUsdc(payment.amountUsdc)} USDC to ${payment.merchant.name}${paying}${fee}` };
}

export async function checkoutOptions(paymentId: string, payer: PublicKey) {
  const payment = await getPaymentWithMerchant(paymentId);
  assertPayable(payment);
  const chain = createChainReader();
  const jupiter = createJupiterClient();
  const usdcMint = new PublicKey(getConfig().USDC_MINT);
  const sponsorship = await sponsorFor(payer, chain, jupiter);
  const sponsor = sponsorship.ok ? sponsorship.info : undefined;
  const setupFee = await expectedSetupFee({ payer, merchant: new PublicKey(payment.merchant.wallet), usdcMint, chain, sponsor });
  const result = await getPaymentOptions({
    payer,
    usdcMint,
    amount: payment.amountUsdc,
    extraUsdc: setupFee,
    chain,
    jupiter,
    settings: swapSettingsFromConfig(),
  });
  return {
    amountUsdc: formatUsdc(payment.amountUsdc),
    /** True when Meme Pay's gas wallet pays the network fee for this customer. */
    sponsored: !!sponsor,
    /** One-time USDC for new token accounts, included in the amounts above ("0" if none). */
    setupFeeUsdc: formatUsdc(setupFee),
    ...result,
  };
}

function formatTokenShort(amount: bigint, decimals: number) {
  const n = Number(amount) / 10 ** decimals;
  return n >= 1000 ? Math.ceil(n).toLocaleString("en-US") : n.toPrecision(4).replace(/\.?0+$/, "");
}
