import { NextRequest, NextResponse } from "next/server";
import { cutForFree, type EarningsAnswer } from "@/lib/earnings-changes";
import { isMissingTable, toPublic } from "@/lib/earnings-comparisons";
import { earningsComparisonFor } from "@/lib/earnings-written";
import { readerHasPro } from "@/lib/entitlements";
import { createServerClient } from "@/lib/supabase";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET ?ticker=: the company's newest earnings comparison, published or written
 * by hand. Pro readers and admins get all of it. Everyone else gets one change
 * and a count of the rest (decision 031). Drafts are never returned.
 */
export async function GET(req: NextRequest) {
  const ticker = req.nextUrl.searchParams.get("ticker")?.trim().toUpperCase() ?? "";
  if (!/^[A-Z0-9.-]{1,12}$/.test(ticker)) return NextResponse.json({ error: "Unknown ticker" }, { status: 400 });

  const { data, error } = await createServerClient()
    .from("earnings_comparisons")
    .select("*")
    .eq("ticker", ticker)
    .not("published_at", "is", null)
    .order("later_date", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error && !isMissingTable(error)) return NextResponse.json({ error: "Unavailable" }, { status: 503 });

  const published = data ? toPublic(data) : null;
  const written = earningsComparisonFor(ticker);
  const comparison = published && (!written || published.current.date >= written.current.date) ? published : written;
  if (!comparison) return answer({ comparison: null, locked: null });
  try {
    return answer((await readerHasPro()) ? { comparison, locked: null } : cutForFree(comparison));
  } catch (e) {
    console.error("[earnings-changes]", e);
    return NextResponse.json({ error: "Unavailable" }, { status: 503 });
  }
}

/** The answer depends on the reader, so no shared cache may keep it. */
const answer = (body: EarningsAnswer) => NextResponse.json(body, { headers: { "Cache-Control": "private, no-store" } });
