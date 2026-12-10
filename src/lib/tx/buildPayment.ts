import { ComputeBudgetProgram, PublicKey, TransactionMessage, VersionedTransaction, type TransactionInstruction } from "@solana/web3.js";
import {
  createAssociatedTokenAccountIdempotentInstruction,
  createTransferCheckedInstruction,
  getAssociatedTokenAddressSync,
} from "@solana/spl-token";
import { NATIVE_SOL_MINT, type ChainReader } from "../chain";
import { PaymentError } from "../errors";
import { USDC_DECIMALS, formatUnits, formatUsdc } from "../amount";
import { JupiterError, toInstruction, type JupiterClient } from "../jupiter";
import { buildUsdcPaymentTx, priorityFeeLamports, TOKEN_ACCOUNT_RENT_LAMPORTS, type BuiltTransaction } from "./buildUsdcPayment";
import { MAX_ACCOUNTS_STEPS, planSwap, type SwapPlan } from "./swapPlan";
import { getPaymentOptions, SOL_FEE_RESERVE_LAMPORTS, type SwapSettings } from "../paymentOptions";

/** Solana's maximum serialized transaction size. */
export const MAX_TX_BYTES = 1232;
export { MAX_ACCOUNTS_STEPS } from "./swapPlan";
/** CU for our own instructions on top of Jupiter's estimate (transfer + possible merchant ATA). */
const EXTRA_COMPUTE_UNITS = 50_000;
const DEFAULT_SWAP_COMPUTE_UNITS = 400_000;
const MAX_COMPUTE_UNITS = 1_400_000;
const BASE_FEE_LAMPORTS = 5_000;
/** Slippage used only for the test swap that measures a route's real output. */
const CALIBRATION_SLIPPAGE_BPS = 3_000;
/** Ignore differences between quote and reality below 0.25%. */
const HIDDEN_LOSS_TOLERANCE = 0.0025;
/** Refuse tokens whose real output is more than 10% below Jupiter's quote (tax tokens, broken pools). */
const MAX_HIDDEN_LOSS = 0.1;

export interface BuildPaymentParams {
  payer: PublicKey;
  merchant: PublicKey;
  usdcMint: PublicKey;
  /** Exact USDC (base units) the merchant must receive. */
  amount: bigint;
  reference: PublicKey;
  /** Token the customer pays with. Omitted: pick automatically (USDC if enough, else the best token). */
  inputMint?: string;
  chain: ChainReader;
  jupiter: JupiterClient;
  settings: SwapSettings;
}

export interface BuiltPayment extends BuiltTransaction {
  inputMint: string;
  /** Present when the payment includes a swap. */
  swap?: SwapPlan & { inputSymbol: string; inputDecimals: number };
}

/** Build the one transaction a wallet signs: (swap to USDC) + exact USDC to the merchant, with the reference. */
export async function buildPaymentTx(p: BuildPaymentParams): Promise<BuiltPayment> {
  const usdc = p.usdcMint.toBase58();
  let inputMint = p.inputMint;

  if (!inputMint) {
    // Solana Pay QR scanned in a wallet: the wallet can't ask which token, so we choose.
    const { options } = await getPaymentOptions({ ...p, maxQuotes: p.settings.maxTokensToQuote });
    const choice = options.find((o) => o.status === "ok");
    if (!choice) {
      throw new PaymentError(
        "NO_PAYMENT_OPTION",
        `No token in this wallet can pay ${formatUsdc(p.amount)} USDC. Open the payment link to see why.`,
      );
    }
    inputMint = choice.mint;
  }

  if (inputMint === usdc) {
    return { ...(await buildUsdcPaymentTx(p)), inputMint };
  }
  if (p.settings.denylist.has(inputMint)) throw new PaymentError("TOKEN_NOT_ALLOWED", "This token can't be used for payments.");

  try {
    return await buildSwapPaymentTx({ ...p, inputMint });
  } catch (e) {
    if (e instanceof JupiterError) throw new PaymentError("SWAP_UNAVAILABLE", "The swap service is not responding. Please try again.");
    throw e;
  }
}

async function buildSwapPaymentTx(p: BuildPaymentParams & { inputMint: string }): Promise<BuiltPayment> {
  const isSol = p.inputMint === NATIVE_SOL_MINT;
  const payerUsdcAta = getAssociatedTokenAddressSync(p.usdcMint, p.payer, true);
  const merchantAta = getAssociatedTokenAddressSync(p.usdcMint, p.merchant, true);

  const [[payerLamports], [payerUsdc, merchantUsdc], walletTokens, meta, priorityFee] = await Promise.all([
    p.chain.getLamports([p.payer]),
    p.chain.getTokenAmounts([payerUsdcAta, merchantAta]),
    isSol ? Promise.resolve([]) : p.chain.getWalletTokens(p.payer),
    p.jupiter.tokens([p.inputMint]),
    p.chain.getPriorityFee([p.payer, payerUsdcAta, merchantAta]),
  ]);

  const held = walletTokens.find((t) => t.mint === p.inputMint);
  const decimals = isSol ? 9 : (held?.decimals ?? meta.get(p.inputMint)?.decimals ?? 0);
  const symbol = isSol ? "SOL" : (meta.get(p.inputMint)?.symbol ?? "token");
  const spendable = isSol ? BigInt(Math.max(0, payerLamports - SOL_FEE_RESERVE_LAMPORTS)) : (held?.amount ?? 0n);
  if (spendable === 0n) throw new PaymentError("INSUFFICIENT_TOKEN", `This wallet has no ${symbol} to pay with.`);

  const createsMerchantAccount = merchantUsdc === null;

  for (const maxAccounts of MAX_ACCOUNTS_STEPS) {
    const makePlan = async (extraSlippageBps: number) => {
      const result = await planSwap({
        inputMint: p.inputMint,
        usdcMint: p.usdcMint.toBase58(),
        needed: p.amount,
        spendable,
        decimals,
        usdPrice: meta.get(p.inputMint)?.usdPrice ?? null,
        slippageBps: p.settings.slippageBps + extraSlippageBps,
        maxPriceImpact: p.settings.maxPriceImpact,
        maxAccounts,
        jupiter: p.jupiter,
      });
      if (!result.ok) throw planError(result.reason, symbol, decimals, result.requiredIn);
      return result.plan;
    };
    let plan = await makePlan(0);

    // Some pools charge fees that Jupiter's quote doesn't include (seen with PumpSwap's SellV2: ~1%).
    // For ExactIn routes we measure the real output with a test simulation and, if it's lower,
    // re-plan with that much extra slippage so the guaranteed minimum still covers the payment.
    if (plan.mode === "ExactIn") {
      const loss = await measureHiddenLoss(p, plan.expectedIn, maxAccounts, payerUsdcAta, payerUsdc);
      if (loss === "unsellable") throw new PaymentError("NO_ROUTE", `${symbol} can't be sold right now.`);
      if (loss > MAX_HIDDEN_LOSS) {
        throw new PaymentError(
          "PRICE_IMPACT_TOO_HIGH",
          `${symbol} loses about ${(loss * 100).toFixed(1)}% to fees when sold, so it can't be used.`,
        );
      }
      if (loss > HIDDEN_LOSS_TOLERANCE) plan = await makePlan(Math.ceil(loss * 10_000) + 10);
    }

    const si = await p.jupiter.swapInstructions(plan.quote, p.payer);
    const computeUnits = Math.min(MAX_COMPUTE_UNITS, (si.computeUnitLimit ?? DEFAULT_SWAP_COMPUTE_UNITS) + EXTRA_COMPUTE_UNITS);

    // SOL the customer needs: network fee + rent for any new token accounts (+ the SOL being swapped).
    const solNeeded =
      BASE_FEE_LAMPORTS +
      priorityFeeLamports(computeUnits, priorityFee) +
      (createsMerchantAccount ? TOKEN_ACCOUNT_RENT_LAMPORTS : 0) +
      (payerUsdc === null ? TOKEN_ACCOUNT_RENT_LAMPORTS : 0) +
      (isSol ? Number(plan.maxIn) + TOKEN_ACCOUNT_RENT_LAMPORTS : 0);
    if (payerLamports < solNeeded) {
      throw new PaymentError("INSUFFICIENT_SOL", `Not enough SOL for network fees: need about ${(solNeeded / 1e9).toFixed(6)} SOL.`);
    }

    // We set our own compute budget (Jupiter's covers only the swap), so its budget instructions are dropped.
    const ixs: TransactionInstruction[] = [
      ComputeBudgetProgram.setComputeUnitLimit({ units: computeUnits }),
      ComputeBudgetProgram.setComputeUnitPrice({ microLamports: priorityFee }),
      ...si.setupInstructions.map(toInstruction), // e.g. create the customer's USDC account, wrap SOL
      toInstruction(si.swapInstruction), // token -> USDC into the customer's own USDC account
      ...(si.cleanupInstruction ? [toInstruction(si.cleanupInstruction)] : []), // e.g. unwrap leftover SOL
      ...si.otherInstructions.map(toInstruction),
    ];
    if (createsMerchantAccount) {
      ixs.push(createAssociatedTokenAccountIdempotentInstruction(p.payer, merchantAta, p.merchant, p.usdcMint));
    }
    const transfer = createTransferCheckedInstruction(payerUsdcAta, p.usdcMint, merchantAta, p.payer, p.amount, USDC_DECIMALS);
    transfer.keys.push({ pubkey: p.reference, isSigner: false, isWritable: false });
    ixs.push(transfer);

    const [lookupTables, { blockhash, lastValidBlockHeight }] = await Promise.all([
      p.chain.getLookupTables(si.addressLookupTableAddresses),
      p.chain.getLatestBlockhash(),
    ]);
    const message = new TransactionMessage({ payerKey: p.payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message(lookupTables);
    const transaction = new VersionedTransaction(message);

    let size: number;
    try {
      size = transaction.serialize().length;
    } catch {
      size = Infinity; // web3.js throws when the message is far too large
    }
    if (size > MAX_TX_BYTES) continue; // ask Jupiter for a simpler route

    return {
      transaction,
      lastValidBlockHeight,
      createsMerchantAccount,
      priorityFeeMicroLamports: priorityFee,
      inputMint: p.inputMint,
      swap: { ...plan, inputSymbol: symbol, inputDecimals: decimals },
    };
  }

  throw new PaymentError("TX_TOO_LARGE", `No route for ${symbol} is simple enough to fit in one transaction. Try another token.`);
}

/** Fraction by which the real swap output falls short of Jupiter's quote (0 if it doesn't), or "unsellable". */
async function measureHiddenLoss(
  p: BuildPaymentParams & { inputMint: string },
  amountIn: bigint,
  maxAccounts: number,
  payerUsdcAta: PublicKey,
  payerUsdcBefore: bigint | null,
): Promise<number | "unsellable"> {
  const wide = await p.jupiter.quote({
    inputMint: p.inputMint,
    outputMint: p.usdcMint.toBase58(),
    amount: amountIn,
    swapMode: "ExactIn",
    slippageBps: CALIBRATION_SLIPPAGE_BPS,
    maxAccounts,
  });
  if (!wide) return 0; // can't measure; the final transaction still enforces the minimum
  const si = await p.jupiter.swapInstructions(wide, p.payer);
  const [lookupTables, { blockhash }] = await Promise.all([p.chain.getLookupTables(si.addressLookupTableAddresses), p.chain.getLatestBlockhash()]);
  const ixs = [
    ComputeBudgetProgram.setComputeUnitLimit({ units: MAX_COMPUTE_UNITS }),
    ...si.setupInstructions.map(toInstruction),
    toInstruction(si.swapInstruction),
    ...(si.cleanupInstruction ? [toInstruction(si.cleanupInstruction)] : []),
  ];
  const tx = new VersionedTransaction(
    new TransactionMessage({ payerKey: p.payer, recentBlockhash: blockhash, instructions: ixs }).compileToV0Message(lookupTables),
  );
  const sim = await p.chain.simulateTokenAmounts(tx, [payerUsdcAta]);
  if (!sim.ok) return "unsellable";
  const after = sim.amounts[0];
  if (after === null) return 0;
  const received = after - (payerUsdcBefore ?? 0n);
  const quoted = BigInt(wide.outAmount);
  if (quoted <= 0n || received >= quoted) return 0;
  return Number(quoted - received) / Number(quoted);
}

function planError(reason: string, symbol: string, decimals: number, requiredIn?: bigint): PaymentError {
  switch (reason) {
    case "INSUFFICIENT_BALANCE":
      return new PaymentError(
        "INSUFFICIENT_TOKEN",
        requiredIn ? `Not enough ${symbol}: need about ${formatUnits(requiredIn, decimals)} ${symbol}.` : `Not enough ${symbol}.`,
      );
    case "PRICE_IMPACT_TOO_HIGH":
      return new PaymentError("PRICE_IMPACT_TOO_HIGH", `${symbol} has too little liquidity: this swap would lose too much value.`);
    default:
      return new PaymentError("NO_ROUTE", `${symbol} can't be swapped to USDC right now.`);
  }
}
