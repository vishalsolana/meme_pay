"use client";

import { useState } from "react";

export function AdminLogin() {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ password }),
      });
      if (res.ok) return window.location.reload();
      setError((await res.json().catch(() => null))?.error ?? "Login failed.");
    } catch {
      setError("Network error.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col justify-center p-6">
      <form onSubmit={submit} className="flex flex-col gap-3 rounded-2xl border border-zinc-200 bg-white p-6">
        <div className="flex items-center gap-2">
          <img src="/logo-192.png" alt="" className="h-8 w-8" />
          <h1 className="text-lg font-semibold">Meme Pay admin</h1>
        </div>
        <label className="text-sm text-zinc-600" htmlFor="pw">Password</label>
        <input
          id="pw"
          type="password"
          autoComplete="current-password"
          autoFocus
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="rounded-xl border border-zinc-300 px-3 py-2 outline-none focus:border-violet-500"
        />
        {error && <p className="text-sm text-red-600">{error}</p>}
        <button disabled={busy || !password} className="rounded-xl bg-violet-600 py-2.5 font-medium text-white disabled:opacity-50">
          {busy ? "Checking…" : "Log in"}
        </button>
      </form>
    </main>
  );
}

export function AdminLogout() {
  return (
    <button
      onClick={async () => {
        await fetch("/api/admin/logout", { method: "POST" });
        window.location.reload();
      }}
      className="rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm hover:bg-zinc-50"
    >
      Log out
    </button>
  );
}
