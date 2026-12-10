# Meme Pay

A Solana payment app: the customer pays with a Solana token, and the merchant receives an **exact amount of USDC**, all in **one atomic transaction**.

> **Status: Step 1 of 4 — plain USDC payments.**
> The customer pays in USDC; the transaction-request API, the payment page, on-chain verification and the deploy pipeline work.
> Next steps: (2) pay with any token through a Jupiter swap, (3) platform fee, (4) merchant dashboard with INR and a QR code.

<img src="docs/pay-page.png" width="280" alt="Payment page on a phone">

## How a payment works (Step 1)

```
Merchant ──POST /api/payments──► payment + unique reference key + Solana Pay QR
Customer scans the QR (or opens /pay/<id> and connects a wallet)
Wallet  ──GET  /api/tx/<id>──► { label, icon }
Wallet  ──POST /api/tx/<id> { account }──► unsigned v0 transaction (base64)
Customer approves in the wallet → the wallet sends it
Page/merchant poll GET /api/payments/<id> → server finds the tx by reference,
   verifies it on-chain, then marks it PAID
```

### The transaction

`src/lib/tx/buildUsdcPayment.ts` builds one **versioned (v0)** transaction:

| # | Instruction | Why |
|---|---|---|
| 1 | `ComputeBudget.setComputeUnitLimit(60_000)` | Don't pay for compute we don't use |
| 2 | `ComputeBudget.setComputeUnitPrice(fee)` | Priority fee from Helius `getPriorityFeeEstimate`, falling back to `PRIORITY_FEE_MICROLAMPORTS` and capped at `MAX_PRIORITY_FEE_MICROLAMPORTS` |
| 3 | `createAssociatedTokenAccountIdempotent` | **Only if** the merchant has no USDC account yet (the customer pays ~0.002 SOL rent) |
| 4 | `transferChecked(payer → merchant, exact amount, 6 decimals)` | The payment. The **reference** key is appended as a read-only, non-signer account |

Before building, the server checks that the payer has enough USDC and enough SOL for fees, and returns a clear `message` the wallet can show if not.

### Verification (`src/lib/verify.ts`)

A payment becomes `PAID` only when the server finds a transaction that:

- includes the payment's reference key,
- succeeded on-chain,
- increased the **merchant's** balance of **the real USDC mint** by **at least** the requested amount (taken from the chain's own pre/post token balances, never from the client).

Other protections:

- Failed attempts that mention the reference are skipped, so a later successful retry is still found.
- `signature` is unique in the database, so one transaction can never settle two payments.
- After a payment expires, the server keeps checking for 3 more minutes, in case a transaction signed just before expiry lands late.

## Project layout

```
src/lib/config.ts             env validation (zod), read at runtime
src/lib/chain.ts              RPC reads, priority fee, reference lookup
src/lib/tx/buildUsdcPayment.ts  the transaction builder
src/lib/verify.ts             on-chain verification
src/lib/payments.ts           merchants, payments, status refresh (Prisma)
src/app/api/tx/[paymentId]    Solana Pay transaction request (GET + POST)
src/app/api/payments          create, list, status
src/app/api/merchants         register a merchant
src/app/pay/[id]              customer payment page
scripts/dry-run.mts           build + simulate a real transaction, never sends
deploy/                       systemd unit, Apache vhost, deploy/rollback scripts
.github/workflows/ci-deploy.yml  test on every push; build + deploy from main
```

## Local setup

Requirements: Node 22 and PostgreSQL.

```bash
npm install
cp .env.example .env      # then edit DATABASE_URL, SOLANA_RPC_URL, APP_URL
npx prisma migrate dev    # create tables
npm run dev               # http://localhost:3200
```

### Environment variables

| Variable | Meaning |
|---|---|
| `APP_URL` | Public HTTPS URL. Wallets call `${APP_URL}/api/tx/...`, so phones must be able to reach it |
| `DATABASE_URL` | Postgres connection string |
| `SOLANA_CLUSTER` | `mainnet-beta` or `devnet` |
| `SOLANA_RPC_URL` | Helius RPC URL (with key). Stays on the server; never sent to browsers |
| `USDC_MINT` | Mainnet `EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v`, devnet `4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU` |
| `PRIORITY_FEE_MICROLAMPORTS` | Fallback priority fee |
| `MAX_PRIORITY_FEE_MICROLAMPORTS` | Cap on the priority fee |
| `PAYMENT_TTL_MINUTES` | How long a payment QR stays valid (default 15) |
| `ENABLE_DRY_RUN_API` | Expose `POST /api/tx/<id>/simulate` (default `false`) |

There are no private keys anywhere in this app. Customers sign in their own wallet.

## API

```bash
# 1. Register a merchant. Save dashboardKey: it is shown only once.
curl -X POST $APP_URL/api/merchants -H 'content-type: application/json' \
  -d '{"name":"Chai Stall","wallet":"<MERCHANT_WALLET>"}'

# 2. Create a payment (USD for now, 1 USD = 1 USDC)
curl -X POST $APP_URL/api/payments -H "authorization: Bearer <dashboardKey>" \
  -H 'content-type: application/json' -d '{"amount":"0.50","label":"1 masala chai"}'
#  → payment.payUrl (open on a phone), payment.solanaPayUrl (QR content)

# 3. Status (public, verifies on-chain before saying PAID)
curl $APP_URL/api/payments/<id>

# 4. List your payments
curl $APP_URL/api/payments -H "authorization: Bearer <dashboardKey>"
```

## Tests

```bash
npm test        # 25 unit tests; the chain and database are mocked
npm run lint    # TypeScript check
```

The tests cover:

- **Amount parsing.**
- **Transaction builder:** instruction order, exact amount, reference attached read-only, a single signer, size under 1232 bytes, merchant account creation, insufficient USDC or SOL, bad input.
- **Verifier:** accepts exact payments and overpayment; rejects underpayment, failed transactions, the wrong wallet, a fake mint, and a missing reference.
- **Solana Pay endpoint:** GET, POST and CORS; error messages; expired and already-paid payments.

## Dry run (simulate without sending)

```bash
npm run dry-run -- --payer <CUSTOMER_WALLET> --merchant <MERCHANT_WALLET> --amount 0.10
```

This builds the exact transaction against the live chain and runs `simulateTransaction` with `sigVerify: false`. It prints success or the error, the compute units used, and the program logs. It needs only `SOLANA_RPC_URL` in `.env`, no database, and no keys.

With `ENABLE_DRY_RUN_API=true` the same check is available over HTTP: `POST /api/tx/<id>/simulate {"account": "<wallet>"}`.

## Real end-to-end test on mainnet (under $1)

1. Deploy (see [docs/DEPLOY.md](docs/DEPLOY.md)), so the app runs at a public HTTPS URL.
2. Get two wallets:
   - **Merchant:** any wallet address.
   - **Customer:** Phantom on your phone, holding about **0.6 USDC** and **0.01 SOL** for fees.
3. Register the merchant and create a payment of `0.50` (API section above).
4. Dry run first: `npm run dry-run -- --payer <customer> --merchant <merchant> --amount 0.50` should print `SUCCESS`.
5. Pay with one of these:
   - Open `payUrl` on a laptop and scan the QR with Phantom.
   - Open `payUrl` inside Phantom's in-app browser, then tap **Select Wallet**, then **Pay**.
6. Phantom shows "Meme Pay · <merchant>" and a 0.50 USDC transfer. Approve it.
7. Within a few seconds the page shows **Payment received** and links to Solscan. Check on Solscan that the merchant received exactly 0.50 USDC.

## Deploy

GitHub Actions tests and builds every push. Pushes to `main` (or a manual **Run workflow**) deploy to the droplet over SSH. The server never builds anything. Releases are atomic: each one is health-checked on a spare port before going live, and rolls back with one command. Full guide: [docs/DEPLOY.md](docs/DEPLOY.md).
