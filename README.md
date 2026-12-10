# Meme Pay

A Solana payment app: the customer pays with a Solana token, and the merchant receives an **exact amount of USDC**, all in **one atomic transaction**.

> **Status: Step 2 of 4 — pay with any Solana token.**
> The customer picks any token in their wallet (USDC, SOL, BONK, WIF, pump.fun tokens…). One atomic transaction
> swaps it to USDC through Jupiter and pays the merchant the exact amount.
> Next steps: (3) platform fee, (4) merchant dashboard with INR and a QR code.

<img src="docs/pay-page.png" width="280" alt="Payment page on a phone">

## Merchant panel and admin

- **`/merchant`**: merchants sign in **with their wallet** (Phantom, Solflare): connect, then sign a
  one-time message ("Sign in with Solana": no funds move, no fee). That proves they own the wallet their
  shop is paid to, and there is no password or key to lose. First time: name the shop. One wallet can run
  several shops (switcher in the panel). The session is a signed, HttpOnly, SameSite=Strict cookie valid
  for 7 days (`SESSION_SECRET`). In the panel the merchant creates a payment link (amount in USD,
  optional label), gets a QR code and a link to share, and sees every payment with live status (open
  links are checked on-chain every 5 s while the panel is open) plus totals. On a phone without a wallet
  extension, the page offers to open itself inside Phantom.
- **`/admin`**: all merchants, all payments (filter by status or merchant, search by id, signature, payer or label),
  paid volume overall and for the last 24 h, with Solscan links. Protected by `ADMIN_PASSWORD` (12+ characters;
  empty turns `/admin` off). Login sets a signed, HttpOnly, SameSite=Strict cookie valid for 12 h; changing the
  password logs every admin session out; 5 wrong attempts lock that IP out for 15 minutes. Both pages are `noindex`.
- **Website settings (in `/admin`)**: the X (Twitter) link shown in the site header/footer, and the token
  contract address (CA) + ticker shown in a bar at the top of the home page and in a token section (copy
  button, pump.fun link). Empty CA shows "coming soon". Stored in the `Setting` table, validated (X links
  must be https://x.com/... or twitter.com; the CA must be a Solana address) and live within ~5 seconds.

## Gas wallet: customers pay no network fee

Meme Pay can pay the Solana network fee for every payment, so customers need **no SOL at all**: they pay
with their meme token and that's it.

- **How:** Meme Pay's own wallet (the *gas wallet*, a keypair file on the server, never a customer's key)
  is the transaction's fee payer. The server signs as fee payer right after building the transaction;
  that signature covers the exact message, so nobody can change the transaction and still use it. The
  customer's wallet adds its signature (`signTransaction`) and the pay page sends it through
  `POST /api/tx/<id>/submit`, which only relays transactions carrying this payment's reference.
  Solana Pay wallets (QR scanned inside a wallet) get the same pre-signed transaction.
- **Account rent is a deposit, not a fee.** If the merchant or the customer has never held USDC, a new
  token account is needed (0.00204 SOL). The gas wallet funds it and the customer repays its value in USDC
  inside the same transaction (shown on the pay page as a one-time deposit; it's the customer's/merchant's
  account and is refundable when closed). Giving rent away would be abusable: anyone could open
  accounts, close them and keep the SOL. Wrapped-SOL accounts (paying with SOL) stay customer-funded
  because they're closed and refunded in the same transaction.
- **Limits:** network fee per transaction capped at `GAS_MAX_FEE_LAMPORTS` (priority fee lowered to fit);
  `GAS_MAX_PER_WALLET` sponsored transactions per customer per 10 minutes; below `GAS_WALLET_MIN_SOL`
  sponsoring pauses and customers pay their own fees. A transaction that fails on-chain (rare: price
  moved) still costs the gas wallet its fee; the relay's preflight check rejects most of these for free.
- **Setup (on the server):**
  ```bash
  npm run gas-wallet -- create /root/memepay-gas-wallet.json   # prints the address; file is chmod 600
  # add GAS_WALLET_KEYPAIR_PATH=/root/memepay-gas-wallet.json to .env, send 0.1-0.5 SOL to the address
  npm run gas-wallet -- init                                   # opens its USDC account (once)
  npm run gas-wallet -- status
  ```
  `/admin` shows the gas wallet's SOL and USDC balance and whether sponsoring is active.

Simulated on mainnet with a funded stand-in fee payer: USDC (617 bytes), SOL (892), a pump.fun token via
ExactIn (1201) and another long-tail token (1180) all succeed, including a new merchant account.

## Paying with any token (Step 2)

1. The customer opens the payment page. Scanning the **phone camera QR** opens it inside Phantom.
2. They connect their wallet. `GET /api/pay/<id>/options?account=<wallet>` lists every token in the wallet (classic SPL and Token-2022, plus native SOL), with a live Jupiter quote for each:

   | Rule | Why |
   |---|---|
   | Worth at least the bill (Jupiter USD price) | Don't quote tokens that can't pay |
   | Jupiter has a route to USDC | A token that can't be sold can't pay |
   | Price impact ≤ `MAX_PRICE_IMPACT` (default 5%) | Protects customers from tiny pools |
   | Not in `TOKEN_DENYLIST` | Manual block for scams and spam |

   Tokens that fail a rule are still shown, greyed out, with the reason. At most `MAX_TOKENS_TO_QUOTE` tokens are quoted, highest value first. Quotes refresh every 30 seconds.
3. They pick a token and tap **Pay**. The page calls `POST /api/tx/<id>?mint=<token>`. The server takes a **fresh** quote and builds one transaction, and the wallet signs it.

The **wallet scanner QR** (Solana Pay) works without our page. The wallet can't ask which token to use, so the server picks: USDC if the wallet has enough, otherwise the highest-value token that can pay.

### Swap planning (`src/lib/tx/swapPlan.ts`)

1. **ExactOut** first: ask Jupiter for exactly the bill in USDC. The worst-case input is the quote's `otherAmountThreshold`.
2. If there is no ExactOut route (common for pump.fun tokens still on the bonding curve), it uses **ExactIn + buffer**. It picks an input amount whose *minimum* output after slippage is at least the bill, adjusting the amount from Jupiter's own quotes (2–4 quotes). Any extra USDC stays in the customer's wallet.

**Hidden pool fees.** Some pools pay out less than Jupiter quotes. For example, PumpSwap's `SellV2` delivered about 1% less for the OAI token, so a 1%-slippage swap always failed (Jupiter error 6001, SlippageToleranceExceeded). So for ExactIn routes, the server first **simulates the swap alone** (nothing is signed or sent) and measures the real USDC output:

- If the output is short, it re-plans with that much extra slippage, so the guaranteed minimum is reachable and still covers the bill.
- If the loss is over 10% (tax tokens), or the test sale fails (honeypots), the token is refused with a clear message.

Either way, the merchant transfer is for **exactly** the bill. If the market moves beyond `SLIPPAGE_BPS`, the swap fails and the **whole transaction reverts**: the customer keeps their tokens, and the merchant never gets less.

### The swap transaction (`src/lib/tx/buildPayment.ts`)

| # | Instruction |
|---|---|
| 1–2 | Our compute budget: Jupiter's CU estimate plus 50k for our instructions, and our priority fee. Jupiter's own budget instructions are dropped |
| 3 | Jupiter setup (create the customer's USDC account, wrap SOL), if needed |
| 4 | Jupiter swap: token → USDC, into the customer's own USDC account |
| 5 | Jupiter cleanup (unwrap leftover SOL), if needed |
| 6 | Create the merchant's USDC account, only if missing |
| 7 | `transferChecked` customer → merchant, exact amount, with the **reference** key |

It is a v0 transaction with Jupiter's address lookup tables. If it would exceed 1,232 bytes, Jupiter is asked again for a route that touches fewer accounts (`maxAccounts` 40 → 30 → 22).

### Tested against mainnet (simulated, nothing sent)

| Paid with | Route | Result |
|---|---|---|
| BONK | ExactOut, Whirlpool | ✅ 642 bytes |
| SOL | ExactOut, SOL wrapped and unwrapped | ✅ 989 bytes |
| TRUMP, from the payment page in a browser | ExactOut | ✅ 1,114 bytes |
| arc, AVA, XSPA (graduated pump.fun) | ExactOut | ✅ |
| MOIN, HABIB (pump.fun, bonding curve) | **ExactIn fallback** | ✅ quote plan |
| OAI (pump.fun → PumpSwap, Token-2022, 2-hop) | ExactIn + hidden-fee correction | ✅ 780 bytes |

## How a USDC payment works (Step 1)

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
| `GAS_WALLET_KEYPAIR_PATH` | Meme Pay's gas wallet keypair file. Empty = customers pay fees in SOL |
| `GAS_WALLET_MIN_SOL` | Pause sponsoring below this balance (default 0.02) |
| `GAS_MAX_FEE_LAMPORTS` | Max network fee per sponsored transaction (default 100000 = 0.0001 SOL) |
| `GAS_MAX_PER_WALLET` | Sponsored transactions per customer per 10 min (default 10) |
| `SESSION_SECRET` | Signs merchant login sessions (`openssl rand -base64 32`) |
| `ADMIN_PASSWORD` | Password for `/admin`, 12+ characters. Empty = admin off |
| `JUPITER_API_URL` | Default `https://lite-api.jup.ag` (keyless). Use `https://api.jup.ag` together with `JUPITER_API_KEY` |
| `JUPITER_API_KEY` | Optional, from portal.jup.ag; sent as `x-api-key` |
| `SLIPPAGE_BPS` | Max slippage in basis points (default 100 = 1%) |
| `MAX_PRICE_IMPACT` | Refuse routes losing more than this fraction (default 0.05 = 5%) |
| `TOKEN_DENYLIST` | Comma-separated mints that can never be used |
| `MAX_TOKENS_TO_QUOTE` | How many wallet tokens to quote (default 8) |

There are no private keys anywhere in this app. Customers sign in their own wallet.

## API

Merchants sign up and sign in with their wallet in `/merchant`. Creating a shop also returns a
`dashboardKey` (shown once) for server-to-server use with `Authorization: Bearer <dashboardKey>`:

```bash
# Create a payment (USD for now, 1 USD = 1 USDC)
curl -X POST $APP_URL/api/payments -H "authorization: Bearer <dashboardKey>" \
  -H 'content-type: application/json' -d '{"amount":"0.50","label":"1 masala chai"}'
#  → payment.payUrl (open on a phone), payment.solanaPayUrl (QR content)

# Status (public, verifies on-chain before saying PAID)
curl $APP_URL/api/payments/<id>

# List your payments (also checks the newest open ones on-chain)
curl $APP_URL/api/payments -H "authorization: Bearer <dashboardKey>"

# Your shop and totals
curl $APP_URL/api/merchants/me -H "authorization: Bearer <dashboardKey>"
```

Wallet login endpoints used by the panel: `POST /api/merchant/auth/challenge {wallet}` → message to sign,
`POST /api/merchant/auth/verify {nonce, signature}` → session cookie, `GET /api/merchant/session`,
`POST /api/merchant/auth/logout`. With the cookie, `/api/payments` and `/api/merchants/me` act for the
wallet's shop chosen by `X-Merchant-Id`.

## Tests

```bash
npm test        # 85 unit tests; the chain, Jupiter and database are mocked
npm run lint    # TypeScript check
```

The tests cover:

- **Amount parsing.**
- **Transaction builder:** instruction order, exact amount, reference attached read-only, a single signer, size under 1232 bytes, merchant account creation, insufficient USDC or SOL, bad input.
- **Verifier:** accepts exact payments and overpayment; rejects underpayment, failed transactions, the wrong wallet, a fake mint, and a missing reference.
- **Gas wallet:** fee payer and signatures, account funding rewritten to the gas wallet (but not wrapped SOL), rent repaid in USDC, zero-SOL customers, priority fee cap, low balance / missing USDC account / per-wallet limit.
- **Merchant wallet login:** valid signature, wrong wallet, wrong message, one-time and 5-minute challenges, forged/expired sessions, secret rotation, cookie parsing.
- **Site settings:** X link/handle normalisation, non-X and non-https links rejected, CA and ticker validation.
- **Admin auth:** wrong passwords, lockout, forged or expired sessions, password change, admin off.
- **Jupiter client:** quote sharing, fallback to the public API when rate-limited, no caching of failures, token info cache.
- **Solana Pay endpoint:** GET, POST and CORS; error messages; expired and already-paid payments.

## Dry run (simulate without sending)

```bash
npm run dry-run -- --payer <CUSTOMER_WALLET> --merchant <MERCHANT_WALLET> --amount 0.10
npm run dry-run -- ... --mint <TOKEN_MINT>   # pay with a specific token
npm run dry-run -- ... --options             # list which of the wallet's tokens could pay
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
