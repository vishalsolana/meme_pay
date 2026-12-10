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
import { planSwap, type SwapPlan } from "./swapPlan";
import { getPaymentOptions, SOL_FEE_RESERVE_LAMPORTS, type SwapSettings } from "../paymentOptions";

/** Solana's maximum serialized transaction size. */
export const MAX_TX_BYTES = 1232;
/** Each retry asks Jupiter for a route that touches fewer accounts, until the transaction fits. */
export const MAX_ACCOUNTS_STEPS = [40, 30, 22];
/** CU for our own instructions on top of Jupiter's estimate (transfer + possible merchant ATA). */
const EXTRA_COMPUTE_UNITS = 50_000;
const DEFAULT_SWAP_COMPUTE_UNITS = 400_000;
const MAX_COMPUTE_UNITS = 1_400_000;
const BASE_FEE_LAMPORTS = 5_000;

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
    const result = await planSwap({
      inputMint: p.inputMint,
      usdcMint: p.usdcMint.toBase58(),
      needed: p.amount,
      spendable,
      decimals,
      usdPrice: meta.get(p.inputMint)?.usdPrice ?? null,
      slippageBps: p.settings.slippageBps,
      maxPriceImpact: p.settings.maxPriceImpact,
      maxAccounts,
      jupiter: p.jupiter,
    });
    if (!result.ok) throw planError(result.reason, symbol, decimals, result.requiredIn);
    const plan = result.plan;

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
