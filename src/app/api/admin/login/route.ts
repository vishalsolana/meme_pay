import { NextResponse } from "next/server";
import { ADMIN_COOKIE, ADMIN_SESSION_SECONDS, adminEnabled, checkAdminPassword, clientId, createAdminSession, lockedMinutes } from "@/lib/admin";
import { getConfig } from "@/lib/config";

export const dynamic = "force-dynamic";

export async function POST(req: Request) {
  if (!adminEnabled()) return NextResponse.json({ error: "Admin panel is disabled (ADMIN_PASSWORD not set)." }, { status: 404 });
  const client = clientId(req);
  const locked = lockedMinutes(client);
  if (locked) return NextResponse.json({ error: `Too many attempts. Try again in ${locked} min.` }, { status: 429 });

  const body = (await req.json().catch(() => null)) as { password?: unknown } | null;
  if (!checkAdminPassword(body?.password, client)) {
    const after = lockedMinutes(client);
    return NextResponse.json(
      { error: after ? `Too many attempts. Try again in ${after} min.` : "Wrong password." },
      { status: after ? 429 : 401 },
    );
  }
  const res = NextResponse.json({ ok: true });
  res.cookies.set(ADMIN_COOKIE, createAdminSession(), {
    httpOnly: true,
    secure: getConfig().APP_URL.startsWith("https://"),
    sameSite: "strict",
    path: "/",
    maxAge: ADMIN_SESSION_SECONDS,
  });
  return res;
}
