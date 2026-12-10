export default function Home() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center gap-4 p-6">
      <img src="/icon.svg" alt="" className="h-14 w-14" />
      <h1 className="text-3xl font-bold">Meme Pay</h1>
      <p className="text-zinc-600">
        Customers pay with Solana tokens. Merchants receive an exact amount of USDC, in one atomic transaction.
      </p>
      <p className="text-sm text-zinc-500">Merchant dashboard coming in step 4. For now, create payments through the API (see README).</p>
    </main>
  );
}
