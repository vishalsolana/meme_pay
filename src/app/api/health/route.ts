import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Used by the deploy script to check the new release before switching traffic. */
export async function GET() {
  try {
    await getDb().$queryRaw`SELECT 1`;
    return Response.json({ ok: true });
  } catch {
    return Response.json({ ok: false }, { status: 503 });
  }
}
