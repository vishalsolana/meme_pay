import { getDb } from "@/lib/db";

export const dynamic = "force-dynamic";

/** Used by the deploy script to check the new release before switching traffic. */
export async function GET() {
  const build = { commit: process.env.BUILD_COMMIT ?? "dev", builtAt: process.env.BUILD_TIME ?? null };
  try {
    await getDb().$queryRaw`SELECT 1`;
    return Response.json({ ok: true, ...build });
  } catch {
    return Response.json({ ok: false, ...build }, { status: 503 });
  }
}
