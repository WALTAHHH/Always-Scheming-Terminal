import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin-auth";
import { hasValidCronSecret } from "@/lib/cron-auth";
import { sweepUntaggedItems } from "@/lib/ai-tagging";
import { SWEEP_BUDGET_MS, SWEEP_MAX_ITEMS, sweepLogLines } from "@/lib/untagged-sweep";

export const runtime = "nodejs";
export const maxDuration = 300;

async function run(): Promise<NextResponse> {
  const startedAt = Date.now();
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  try {
    const sweep = await sweepUntaggedItems(supabase, {
      max: SWEEP_MAX_ITEMS,
      deadline: startedAt + SWEEP_BUDGET_MS,
      concurrency: 8,
    });
    const { error: logError } = await supabase.from("ingestion_logs").insert({
      source_id: null,
      fetched: sweep.untagged,
      inserted: sweep.nowTagged,
      errors: sweepLogLines(sweep),
      success: true,
      duration_ms: Date.now() - startedAt,
    });
    if (logError) console.error("[sweep-untagged] log insert failed:", logError.message);
    return NextResponse.json({ ok: true, summary: sweep, logged: !logError });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[sweep-untagged] failed:", msg);
    const { error: logError } = await supabase.from("ingestion_logs").insert({
      source_id: null,
      errors: [`Untagged sweep failed: ${msg}`],
      success: false,
      duration_ms: Date.now() - startedAt,
    });
    if (logError) console.error("[sweep-untagged] log insert failed:", logError.message);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}

// Vercel cron invokes scheduled paths with GET and the CRON_SECRET bearer.
export async function GET(req: NextRequest) {
  if (!hasValidCronSecret(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  return run();
}

// The secret, or an admin session for a manual run.
export async function POST(req: NextRequest) {
  if (!hasValidCronSecret(req)) {
    const auth = await requireAdmin();
    if (auth instanceof NextResponse) return auth;
  }
  return run();
}
