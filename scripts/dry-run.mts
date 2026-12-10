/**
 * Dry run: build the exact payment transaction for a real wallet and simulate it on the
 * configured cluster. Nothing is signed or sent. No database needed.
 *
 *   npm run dry-run -- --payer <CUSTOMER_WALLET> --merchant <MERCHANT_WALLET> --amount 0.50
 *   npm run dry-run -- ... --mint <TOKEN_MINT>     pay with a specific token (default: auto-pick)
 *   npm run dry-run -- ... --options               only list which tokens could pay
 */
import "dotenv/config";
import { parseArgs } from "node:util";
import { Keypair, PublicKey } from "@solana/web3.js";

process.env.APP_URL ??= "http://localhost";
process.env.DATABASE_URL ??= "unused-by-dry-run";

const { getConfig } = await import("../src/lib/config.ts");
const { createChainReader, getConnection } = await import("../src/lib/chain.ts");
const { createJupiterClient } = await import("../src/lib/jupiter.ts");
const { buildPaymentTx } = await import("../src/lib/tx/buildPayment.ts");
const { getPaymentOptions, swapSettingsFromConfig } = await import("../src/lib/paymentOptions.ts");
const { simulate } = await import("../src/lib/simulate.ts");
const { parseUsdcAmount, formatUnits } = await import("../src/lib/amount.ts");
const { PaymentError } = await import("../src/lib/errors.ts");

const { values } = parseArgs({
  options: {
    payer: { type: "string" },
    merchant: { type: "string" },
    amount: { type: "string", default: "0.10" },
    mint: { type: "string" },
    options: { type: "boolean", default: false },
  },
});
if (!values.payer || !values.merchant) {
  console.error("Usage: npm run dry-run -- --payer <WALLET> --merchant <WALLET> [--amount 0.10] [--mint <MINT>] [--options]");
  process.exit(1);
}

const cfg = getConfig();
const common = {
  payer: new PublicKey(values.payer),
  usdcMint: new PublicKey(cfg.USDC_MINT),
  amount: parseUsdcAmount(values.amount!),
  chain: createChainReader(),
  jupiter: createJupiterClient(),
  settings: swapSettingsFromConfig(),
};
console.log(`Cluster: ${cfg.SOLANA_CLUSTER}   RPC: ${new URL(cfg.SOLANA_RPC_URL).host}   Jupiter: ${new URL(cfg.JUPITER_API_URL).host}`);

if (values.options) {
  const { options } = await getPaymentOptions(common);
  console.log(`\nTokens that could pay ${values.amount} USDC:`);
  for (const o of options) {
    const pay = o.status === "ok" ? `pays with ~${o.payAmount} (max ${o.maxPayAmount}), impact ${((o.priceImpact ?? 0) * 100).toFixed(3)}%, ${o.route}` : (o.message ?? "");
    console.log(`  ${o.status.padEnd(12)} ${o.symbol.padEnd(10)} bal ${o.balance.padEnd(22)} ${o.usdValue != null ? "$" + o.usdValue.toFixed(2) : "$?"}  ${pay}`);
  }
  process.exit(0);
}

try {
  const built = await buildPaymentTx({
    ...common,
    merchant: new PublicKey(values.merchant),
    reference: Keypair.generate().publicKey,
    inputMint: values.mint,
  });
  console.log(`Paying with: ${built.swap ? built.swap.inputSymbol : "USDC"} (${built.inputMint})`);
  if (built.swap) {
    const s = built.swap;
    console.log(`Swap: ${s.mode}, expected in ${formatUnits(s.expectedIn, s.inputDecimals)}, max in ${formatUnits(s.maxIn, s.inputDecimals)}, min USDC out ${formatUnits(s.minOut, 6)}, impact ${(s.priceImpact * 100).toFixed(3)}%`);
  }
  console.log(`Built v0 transaction: ${built.transaction.serialize().length} bytes (limit 1232), ${built.transaction.message.addressTableLookups.length} lookup tables`);
  console.log(`Creates merchant USDC account: ${built.createsMerchantAccount}`);
  console.log(`Priority fee: ${built.priorityFeeMicroLamports} micro-lamports/CU`);

  const report = await simulate(getConnection(), built.transaction);
  console.log(`\nSimulation: ${report.ok ? "SUCCESS ✅" : "FAILED ❌"}   compute units: ${report.unitsConsumed}`);
  if (!report.ok) console.log("Error:", JSON.stringify(report.error));
  const logs = report.logs;
  console.log((logs.length > 40 ? [...logs.slice(0, 15), `  … ${logs.length - 30} lines …`, ...logs.slice(-15)] : logs).map((l) => "  " + l).join("\n"));
  process.exit(report.ok ? 0 : 2);
} catch (e) {
  if (e instanceof PaymentError) {
    console.error(`Rejected before simulation (${e.code}): ${e.message}`);
    process.exit(2);
  }
  throw e;
}
