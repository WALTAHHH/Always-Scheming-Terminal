import { NextRequest, NextResponse } from "next/server";
import { isMissingTable, toPublic } from "@/lib/earnings-comparisons";
import { createServerClient } from "@/lib/supabase";

export const runtime = "nodejs";

/**
 * GET ?ticker=: the company's newest published earnings comparison, or null.
 * Open to anyone, like the drawer that shows it. Drafts are never returned.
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
  return NextResponse.json(
    { comparison: data ? toPublic(data) : null },
    { headers: { "Cache-Control": "public, s-maxage=60, stale-while-revalidate=300" } }
  );
}
