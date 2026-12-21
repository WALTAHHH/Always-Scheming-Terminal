import { NextRequest, NextResponse } from "next/server";
import { ingestAll } from "@/lib/ingest";
import { hasValidCronSecret } from "@/lib/cron-auth";

export const maxDuration = 60; // Vercel function timeout

export async function POST(req: NextRequest) {
  // Vercel cron and the admin proxy (/api/admin/trigger-ingest) both send
  // `Authorization: Bearer <CRON_SECRET>`. Fails closed when the secret is unset.
  if (!hasValidCronSecret(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const results = await ingestAll();

    const totalInserted = results.reduce((sum, r) => sum + r.inserted, 0);
    const totalFetched = results.reduce((sum, r) => sum + r.fetched, 0);
    const errors = results.filter((r) => r.errors.length > 0);

    return NextResponse.json({
      ok: true,
      summary: {
        sources: results.length,
        fetched: totalFetched,
        inserted: totalInserted,
        errors: errors.length,
      },
      results,
    });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("Ingestion failed:", msg);
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}

// Vercel cron invokes scheduled paths with GET.
export async function GET(req: NextRequest) {
  return POST(req);
}
