import Link from "next/link";
import { PhoneDemo } from "@/components/landing/PhoneDemo";
import { CopyButton } from "@/components/landing/CopyButton";
import { getSiteSettings, pumpFunUrl } from "@/lib/settings";

// X link and token CA are edited in /admin, so this page reads them on each request.
export const dynamic = "force-dynamic";

const TOKENS = ["BONK", "WIF", "SOL", "JUP", "POPCAT", "pump.fun coins", "USDC", "MEW", "PENGU", "TRUMP", "any SPL token", "Token-2022"];

const STEPS = [
  {
    n: "01",
    title: "Merchant creates a link",
    body: "Type an amount in dollars. Get a QR code and a link to share at the counter, in chat or on an invoice.",
  },
  {
    n: "02",
    title: "Customer picks any token",
    body: "They open it in Phantom or Solflare. We show every token in their wallet that can cover the bill, with a live price.",
  },
  {
    n: "03",
    title: "One transaction, done",
    body: "Their token is swapped to USDC and the merchant is paid, in a single transaction they sign. Settled in seconds.",
  },
];

const FEATURES = [
  {
    icon: "🎯",
    title: "Exact USDC, every time",
    body: "The merchant receives precisely the amount on the bill. Price moves and slippage are the payer's side, never the shop's.",
    wide: true,
  },
  { icon: "⚛️", title: "All or nothing", body: "Swap and payment are one atomic transaction. If any part fails, nothing moves." },
  { icon: "🔐", title: "Non-custodial", body: "Funds go wallet to wallet. We never hold money and never ask for a private key." },
  { icon: "🐸", title: "Even pump.fun coins", body: "Bonding-curve and long-tail tokens included: if a route to USDC exists, it's payable." },
  { icon: "⚡", title: "Live status", body: "Every payment is verified on-chain before it's marked paid. The merchant sees it flip instantly." },
  {
    icon: "🛡️",
    title: "Bad-token shield",
    body: "Before anyone signs, we test-sell the token in a simulation. Hidden taxes and coins that can't be sold are caught, not paid with.",
    wide: true,
  },
  { icon: "📱", title: "Wallets they already use", body: "Phantom and Solflare, on phone or desktop. Scan the QR with the camera or tap the link." },
];

const FAQ = [
  {
    q: "Are there any fees?",
    a: "Meme Pay charges 0%: the merchant receives the full amount and the customer pays no Meme Pay fee. We also pay the Solana network fee for every payment, so customers don't even need SOL. Like on any exchange, the swap price includes the liquidity pool's own small fee, and a wallet that has never held USDC pays a one-time account deposit (it stays in their account).",
  },
  {
    q: "Does the merchant need to hold memecoins?",
    a: "No. The merchant only ever receives USDC, a dollar stablecoin. The swap happens inside the customer's transaction.",
  },
  {
    q: "Which wallets work?",
    a: "Phantom and Solflare (browser extension or mobile). Customers can scan the QR with their phone camera, or open the link.",
  },
  {
    q: "What if the token price moves while paying?",
    a: "Prices refresh every 30 seconds and the swap has a slippage limit. If the price moves too far, the transaction simply fails and nothing is spent. The merchant amount never changes.",
  },
  {
    q: "Do you hold our money?",
    a: "Never. Payments go straight from the customer's wallet to the merchant's wallet. Meme Pay only builds the transaction; the customer signs it.",
  },
  {
    q: "What do I need to start?",
    a: "A Solana wallet address to receive USDC. Create a shop, save your dashboard key, and make your first payment link in under a minute.",
  },
];

function XIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden className="h-4 w-4 fill-current">
      <path d="M17.75 3h3.07l-6.7 7.66L22 21h-6.17l-4.83-6.32L5.47 21H2.4l7.17-8.2L2 3h6.33l4.37 5.78L17.75 3Zm-1.08 16.2h1.7L7.4 4.72H5.58l11.09 14.48Z" />
    </svg>
  );
}

function XLink({ href, className = "" }: { href: string; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noreferrer" aria-label="Meme Pay on X" className={className}>
      <XIcon />
    </a>
  );
}

export default async function Home() {
  const site = await getSiteSettings();
  const ticker = site.tokenSymbol ? `$${site.tokenSymbol}` : "Token";
  return (
    <div className="bg-zinc-950 text-white">
      {/* ---------- Token CA bar ---------- */}
      <div className="relative z-10 border-b border-white/10 bg-gradient-to-r from-violet-950 via-fuchsia-950 to-violet-950">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-center gap-x-3 gap-y-1 px-5 py-2 text-sm">
          <span className="font-semibold text-amber-300">{ticker}</span>
          {site.tokenCa ? (
            <>
              <span className="text-zinc-400">CA:</span>
              <code className="max-w-[46vw] truncate font-mono text-zinc-100 sm:max-w-none" title={site.tokenCa}>{site.tokenCa}</code>
              <CopyButton text={site.tokenCa} className="rounded-md bg-white/10 px-2 py-0.5 text-xs font-medium hover:bg-white/20" />
              <a href={pumpFunUrl(site.tokenCa)} target="_blank" rel="noreferrer" className="text-xs text-emerald-300 hover:underline">
                pump.fun ↗
              </a>
            </>
          ) : (
            <span className="text-zinc-300">CA: coming soon on pump.fun</span>
          )}
        </div>
      </div>

      {/* ---------- Hero ---------- */}
      <header className="relative overflow-hidden">
        <div className="mp-grid absolute inset-0" />
        <div className="mp-glow absolute -top-40 left-1/2 h-[520px] w-[820px] -translate-x-1/2 rounded-full bg-violet-700/30 blur-3xl" />
        <div className="mp-glow absolute top-40 -right-40 h-[380px] w-[380px] rounded-full bg-fuchsia-600/20 blur-3xl [animation-delay:-3s]" />

        <nav className="relative mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
          <Link href="/" className="flex items-center gap-2 font-semibold">
            <img src="/logo-192.png" alt="" className="h-10 w-10 drop-shadow-[0_0_12px_rgba(168,85,247,.45)]" />
            Meme Pay
          </Link>
          <div className="hidden items-center gap-7 text-sm text-zinc-400 md:flex">
            <a href="#how" className="hover:text-white">How it works</a>
            <a href="#features" className="hover:text-white">Why Meme Pay</a>
            <a href="#token" className="hover:text-white">{ticker}</a>
            <a href="#faq" className="hover:text-white">FAQ</a>
          </div>
          <div className="flex items-center gap-2">
            {site.twitterUrl && (
              <XLink href={site.twitterUrl} className="grid h-9 w-9 place-items-center rounded-full border border-white/15 text-white hover:bg-white/10" />
            )}
            <Link href="/merchant" className="rounded-full bg-white px-4 py-2 text-sm font-semibold text-zinc-950 hover:bg-zinc-200">
              Merchant login
            </Link>
          </div>
        </nav>

        <div className="relative mx-auto grid max-w-6xl items-center gap-14 px-5 pt-10 pb-24 md:grid-cols-[1.1fr_1fr] md:pt-16">
          <div>
            <div className="mp-rise inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/5 px-3 py-1 text-xs text-zinc-300">
              <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" /> Live on Solana · <b className="text-emerald-300">0% fees</b>
            </div>
            <h1 className="mp-rise mt-5 text-5xl font-bold leading-[1.05] tracking-tight [animation-delay:.08s] md:text-7xl">
              They pay in{" "}
              <span className="bg-gradient-to-r from-amber-300 via-pink-400 to-violet-400 bg-clip-text text-transparent">memes</span>.
              <br />
              You get <span className="text-emerald-400">dollars</span>.
            </h1>
            <p className="mp-rise mt-6 max-w-xl text-lg text-zinc-400 [animation-delay:.16s]">
              Accept BONK, WIF, SOL, pump.fun coins or any Solana token. Your customer picks what to spend; you receive an{" "}
              <b className="text-zinc-200">exact amount of USDC</b>, in one atomic transaction.
            </p>
            <div className="mp-rise mt-8 flex flex-wrap gap-3 [animation-delay:.24s]">
              <Link
                href="/merchant"
                className="rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 px-6 py-3.5 font-semibold shadow-lg shadow-violet-700/40 transition hover:brightness-110"
              >
                Create a payment link →
              </Link>
              <a href="#how" className="rounded-xl border border-white/15 px-6 py-3.5 font-semibold text-zinc-200 hover:bg-white/5">
                See how it works
              </a>
            </div>
            <div className="mp-rise mt-8 flex flex-wrap gap-x-6 gap-y-2 text-sm text-zinc-500 [animation-delay:.32s]">
              <span>✓ 0% Meme Pay fee</span>
              <span>✓ No SOL needed: we pay the gas</span>
              <span>✓ Non-custodial</span>
            </div>
          </div>
          <PhoneDemo />
        </div>

        {/* token marquee */}
        <div className="relative border-y border-white/10 bg-white/[0.02] py-4">
          <div className="flex w-max mp-marquee gap-3">
            {[...TOKENS, ...TOKENS].map((t, n) => (
              <span key={n} className="rounded-full border border-white/10 bg-white/5 px-4 py-1.5 text-sm whitespace-nowrap text-zinc-300">
                {t}
              </span>
            ))}
          </div>
        </div>
      </header>

      {/* ---------- Zero fees ---------- */}
      <section className="relative overflow-hidden border-b border-white/10">
        <div className="mp-glow absolute left-1/2 top-10 h-72 w-[700px] -translate-x-1/2 rounded-full bg-emerald-500/15 blur-3xl" />
        <div className="relative mx-auto max-w-6xl px-5 py-24 text-center">
          <p className="text-sm font-semibold tracking-widest text-emerald-400 uppercase">Zero fees</p>
          <h2 className="mx-auto mt-3 max-w-3xl text-4xl font-bold tracking-tight md:text-6xl">
            Zero fees. Zero SOL. <span className="text-zinc-500">Zero headaches.</span>
          </h2>
          <div className="mt-12 grid gap-5 md:grid-cols-3">
            {[
              ["0%", "Meme Pay fee", "Merchants keep 100% of every sale. Customers pay no Meme Pay fee."],
              ["$0", "Network fee", "We pay the Solana gas on every payment, from our own wallet."],
              ["0 SOL", "Needed to pay", "Hold only BONK, WIF or a pump.fun coin? That's enough to pay."],
            ].map(([big, title, body]) => (
              <div key={title} className="rounded-3xl border border-emerald-400/20 bg-gradient-to-b from-emerald-400/10 to-transparent p-8">
                <div className="bg-gradient-to-r from-emerald-300 to-teal-200 bg-clip-text text-6xl font-black text-transparent">{big}</div>
                <div className="mt-3 text-lg font-semibold">{title}</div>
                <p className="mt-2 text-zinc-400">{body}</p>
              </div>
            ))}
          </div>
          <p className="mx-auto mt-6 max-w-2xl text-xs text-zinc-500">
            Swap prices include the liquidity pool&apos;s own small fee, as on any exchange. A wallet that has never held USDC
            pays a one-time account deposit, which stays in that wallet&apos;s account.
          </p>
        </div>
      </section>

      {/* ---------- How it works ---------- */}
      <section id="how" className="mx-auto max-w-6xl scroll-mt-10 px-5 py-24">
        <p className="text-sm font-semibold tracking-widest text-violet-400 uppercase">How it works</p>
        <h2 className="mt-3 max-w-2xl text-4xl font-bold tracking-tight md:text-5xl">From QR to settled in three taps.</h2>
        <div className="mt-12 grid gap-5 md:grid-cols-3">
          {STEPS.map((s) => (
            <div key={s.n} className="group relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-b from-white/[0.06] to-transparent p-7">
              <div className="text-6xl font-black text-white/10 transition group-hover:text-violet-500/40">{s.n}</div>
              <h3 className="mt-4 text-xl font-semibold">{s.title}</h3>
              <p className="mt-2 text-zinc-400">{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      {/* ---------- Features (bento) ---------- */}
      <section id="features" className="scroll-mt-10 border-t border-white/10 bg-gradient-to-b from-violet-950/30 to-transparent">
        <div className="mx-auto max-w-6xl px-5 py-24">
          <p className="text-sm font-semibold tracking-widest text-violet-400 uppercase">Why Meme Pay</p>
          <h2 className="mt-3 max-w-2xl text-4xl font-bold tracking-tight md:text-5xl">
            Crypto-native customers. <span className="text-zinc-500">Zero crypto headaches.</span>
          </h2>
          <div className="mt-12 grid gap-5 md:grid-cols-3">
            {FEATURES.map((f) => (
              <div
                key={f.title}
                className={`rounded-3xl border border-white/10 bg-white/[0.03] p-7 transition hover:border-violet-500/50 hover:bg-white/[0.05] ${f.wide ? "md:col-span-2" : ""}`}
              >
                <div className="text-3xl">{f.icon}</div>
                <h3 className="mt-4 text-xl font-semibold">{f.title}</h3>
                <p className="mt-2 max-w-lg text-zinc-400">{f.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- For merchants ---------- */}
      <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 py-24 md:grid-cols-2">
        <div>
          <p className="text-sm font-semibold tracking-widest text-emerald-400 uppercase">For merchants</p>
          <h2 className="mt-3 text-4xl font-bold tracking-tight md:text-5xl">Your counter, now open to every wallet.</h2>
          <ul className="mt-6 space-y-3 text-zinc-300">
            <li className="flex gap-3"><span className="text-emerald-400">→</span> Create payment links and QR codes in seconds</li>
            <li className="flex gap-3"><span className="text-emerald-400">→</span> Watch payments turn green live, verified on-chain</li>
            <li className="flex gap-3"><span className="text-emerald-400">→</span> Always settle in USDC, never hold volatile coins</li>
            <li className="flex gap-3"><span className="text-emerald-400">→</span> Just a wallet address to start. No bank forms</li>
          </ul>
          <Link href="/merchant" className="mt-8 inline-block rounded-xl bg-white px-6 py-3.5 font-semibold text-zinc-950 hover:bg-zinc-200">
            Open the merchant panel
          </Link>
        </div>
        <div className="relative" aria-hidden>
          <div className="absolute -inset-6 rounded-[2rem] bg-emerald-500/10 blur-2xl" />
          <div className="relative rounded-3xl border border-white/10 bg-zinc-900 p-5 shadow-2xl">
            <div className="grid grid-cols-3 gap-3">
              {[["Received", "$1,284.50"], ["Last 24 h", "$212.00"], ["Waiting", "3"]].map(([k, v]) => (
                <div key={k} className="rounded-2xl bg-white/5 p-3">
                  <div className="text-[11px] text-zinc-500">{k}</div>
                  <div className="mt-1 text-lg font-semibold tabular-nums">{v}</div>
                </div>
              ))}
            </div>
            <div className="mt-4 space-y-2">
              {[
                ["Masala chai ×2", "2.50", "Paid", "via BONK"],
                ["Order #1042", "18.00", "Paid", "via SOL"],
                ["Sticker pack", "5.00", "Pending", ""],
                ["Hoodie", "42.00", "Paid", "via WIF"],
              ].map(([l, a, s, via]) => (
                <div key={l} className="flex items-center justify-between rounded-xl bg-white/[0.04] px-4 py-3">
                  <div>
                    <div className="text-sm font-medium">{l}</div>
                    <div className="text-xs text-zinc-500">{via || "link sent"}</div>
                  </div>
                  <div className="text-right">
                    <div className="text-sm tabular-nums">{a} USDC</div>
                    <span className={`text-[11px] ${s === "Paid" ? "text-emerald-400" : "text-amber-400"}`}>● {s}</span>
                  </div>
                </div>
              ))}
            </div>
            <p className="mt-3 text-center text-[11px] text-zinc-600">Illustration</p>
          </div>
        </div>
      </section>

      {/* ---------- Token ---------- */}
      <section id="token" className="scroll-mt-10 border-t border-white/10">
        <div className="mx-auto max-w-4xl px-5 py-24 text-center">
          <p className="text-sm font-semibold tracking-widest text-amber-300 uppercase">{ticker}</p>
          <h2 className="mt-3 text-4xl font-bold tracking-tight md:text-5xl">The Meme Pay token</h2>
          <div className="mx-auto mt-8 max-w-2xl rounded-3xl border border-white/10 bg-white/[0.03] p-6">
            <div className="text-xs tracking-widest text-zinc-500 uppercase">Contract address (CA)</div>
            {site.tokenCa ? (
              <>
                <code className="mt-2 block font-mono text-sm break-all text-zinc-100 md:text-base">{site.tokenCa}</code>
                <div className="mt-5 flex flex-wrap justify-center gap-3">
                  <CopyButton text={site.tokenCa} label="Copy CA" className="rounded-xl bg-white px-5 py-2.5 font-semibold text-zinc-950 hover:bg-zinc-200" />
                  <a href={pumpFunUrl(site.tokenCa)} target="_blank" rel="noreferrer" className="rounded-xl bg-emerald-500 px-5 py-2.5 font-semibold text-zinc-950 hover:bg-emerald-400">
                    View on pump.fun ↗
                  </a>
                </div>
                <p className="mt-4 text-xs text-zinc-500">Always check the CA matches this page before buying.</p>
              </>
            ) : (
              <p className="mt-3 text-lg text-zinc-300">Coming soon on pump.fun. Follow us on X to catch the launch.</p>
            )}
            {site.twitterUrl && (
              <a href={site.twitterUrl} target="_blank" rel="noreferrer" className="mt-5 inline-flex items-center gap-2 rounded-xl border border-white/15 px-5 py-2.5 font-semibold hover:bg-white/5">
                <XIcon /> Follow on X
              </a>
            )}
          </div>
        </div>
      </section>

      {/* ---------- FAQ ---------- */}
      <section id="faq" className="scroll-mt-10 border-t border-white/10">
        <div className="mx-auto max-w-3xl px-5 py-24">
          <h2 className="text-center text-4xl font-bold tracking-tight">Questions</h2>
          <div className="mt-10 divide-y divide-white/10 rounded-3xl border border-white/10 bg-white/[0.02]">
            {FAQ.map((f) => (
              <details key={f.q} className="group px-6 py-5">
                <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-medium">
                  {f.q}
                  <span className="text-xl text-zinc-500 transition group-open:rotate-45">+</span>
                </summary>
                <p className="mt-3 text-zinc-400">{f.a}</p>
              </details>
            ))}
          </div>
        </div>
      </section>

      {/* ---------- CTA ---------- */}
      <section className="px-5 pb-24">
        <div className="relative mx-auto max-w-6xl overflow-hidden rounded-[2.5rem] bg-gradient-to-br from-violet-600 via-fuchsia-600 to-amber-500 px-8 py-16 text-center">
          <div className="mp-grid absolute inset-0 opacity-60" />
          <h2 className="relative text-4xl font-bold tracking-tight md:text-6xl">Turn every wallet into a customer.</h2>
          <p className="relative mx-auto mt-4 max-w-xl text-lg text-white/80">Your first payment link is a minute away.</p>
          <Link href="/merchant" className="relative mt-8 inline-block rounded-xl bg-zinc-950 px-7 py-4 font-semibold hover:bg-zinc-800">
            Start accepting memes →
          </Link>
        </div>
      </section>

      <footer className="border-t border-white/10">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-5 py-8 text-sm text-zinc-500 md:flex-row">
          <div className="flex items-center gap-2">
            <img src="/logo-192.png" alt="" className="h-7 w-7" /> Meme Pay
          </div>
          <div>Swaps routed by Jupiter · Built on Solana</div>
          <div className="flex items-center gap-4">
            {site.twitterUrl && <XLink href={site.twitterUrl} className="hover:text-white" />}
            <Link href="/merchant" className="hover:text-white">Merchant panel</Link>
          </div>
        </div>
      </footer>
    </div>
  );
}
