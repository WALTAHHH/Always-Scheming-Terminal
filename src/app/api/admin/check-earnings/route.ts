import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { hasValidCronSecret } from "@/lib/cron-auth";
import { checkAll, checkCompany, type CheckDeps } from "@/lib/earnings-check";
import { MISSING_TABLE, isMissingTable } from "@/lib/earnings-comparisons";
import { secClient } from "@/lib/earnings-filings";
import { FILING_COMPANIES } from "@/lib/filing-companies";
import { createServerClient } from "@/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 300;

/**
 * Finds new earnings reports at the SEC and drafts comparisons (decision 028).
 * Nothing is published: an admin does that.
 * GET: the daily Vercel cron. Every company, reports filed in the last days.
 * POST { ticker }: admin only. That company's latest report, whatever its age.
 */

function setUp(started: number): { deps: CheckDeps; ready: () => Promise<string | null> } | null {
  const apiKey = process.env.GOOGLE_AI_API_KEY;
  if (!apiKey) return null;
  const db = createServerClient();
  const fail = (error: { code?: string; message: string }): never => {
    console.error("[check-earnings]", error.message);
    throw new Error(isMissingTable(error) ? MISSING_TABLE : "The database refused that");
  };
  return {
    // Look at the table first, so nothing is spent on a draft it cannot hold.
    ready: async () => {
      const { error } = await db.from("earnings_comparisons").select("id").limit(1);
      if (!error) return null;
      console.error("[check-earnings]", error.message);
      return isMissingTable(error) ? MISSING_TABLE : "The database refused that";
    },
    deps: {
      sec: secClient(),
      apiKey,
      deadline: started + maxDuration * 1000,
      hasComparison: async (ticker, later) => {
        // By quarter as well as date: one pasted in by hand may carry another date.
        const { data, error } = await db
          .from("earnings_comparisons")
          .select("later_date, later_period")
          .eq("ticker", ticker);
        if (error) fail(error);
        return (data ?? []).some((r) => r.later_date === later.date || r.later_period === later.period);
      },
      save: async (draft) => {
        const { error } = await db.from("earnings_comparisons").insert(draft);
        if (error?.code === "23505") return false;
        if (error) fail(error);
        return true;
      },
    },
  };
}

const noKey = () => NextResponse.json({ error: "GOOGLE_AI_API_KEY is not set on the server" }, { status: 503 });

export async function GET(req: NextRequest) {
  if (!hasValidCronSecret(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const work = setUp(Date.now());
  if (!work) return noKey();
  const problem = await work.ready();
  if (problem) return NextResponse.json({ error: problem }, { status: 503 });

  const outcomes = await checkAll(FILING_COMPANIES, work.deps);
  const failed = outcomes.filter((o) => o.status === "failed");
  console.log("[check-earnings]", JSON.stringify(outcomes));
  if (failed.length) console.error("[check-earnings] failed:", failed.map((o) => `${o.ticker}: ${o.error}`).join("; "));
  // An error status marks the run as failed in Vercel only when nothing worked.
  return NextResponse.json({ outcomes }, { status: failed.length === outcomes.length ? 502 : 200 });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const body = await req.json().catch(() => null);
  const company = FILING_COMPANIES.find((c) => c.ticker === body?.ticker);
  if (!company) return NextResponse.json({ error: "Not a company the check covers" }, { status: 400 });
  const work = setUp(Date.now());
  if (!work) return noKey();
  const problem = await work.ready();
  if (problem) return NextResponse.json({ error: problem }, { status: 503 });

  const outcome = await checkCompany(company, "", work.deps);
  return NextResponse.json({ outcome }, { status: outcome.status === "failed" ? 502 : 200 });
}
