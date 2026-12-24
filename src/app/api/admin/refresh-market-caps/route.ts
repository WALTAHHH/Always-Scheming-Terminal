import { NextRequest, NextResponse } from "next/server";
import YahooFinance from "yahoo-finance2";
import { hasValidCronSecret } from "@/lib/cron-auth";
import { refreshMarketCaps, type CapQuote } from "@/lib/market-caps";
import { createServerClient } from "@/lib/supabase";

export const runtime = "nodejs";
export const maxDuration = 60;

const yahooFinance = new YahooFinance({ suppressNotices: ["yahooSurvey"] });

/**
 * Daily Vercel cron (decision 034): a dated market value in USD for every
 * listed company. Runs before signal extraction, which judges a story's size
 * against the company's.
 */
export async function GET(req: NextRequest) {
  if (!hasValidCronSecret(req)) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const db = createServerClient();
  try {
    const run = await refreshMarketCaps({
      listed: async () => {
        const { data, error } = await db
          .from("entities")
          .select("id, canonical_name, ticker")
          .eq("is_public", true)
          .not("ticker", "is", null)
          .order("canonical_name");
        if (error) throw new Error(error.message);
        return (data ?? []) as Array<{ id: string; canonical_name: string; ticker: string }>;
      },
      // One odd field on one symbol must not fail the whole batch.
      quotes: async (symbols) =>
        (await yahooFinance.quote(symbols, { return: "array" }, { validateResult: false })) as CapQuote[],
      save: async (id, capB, asOf) => {
        const { error } = await db.from("entities").update({ market_cap_b: capB, market_cap_as_of: asOf }).eq("id", id);
        if (error) throw new Error(error.message);
      },
    });
    console.log("[market-caps]", JSON.stringify(run));
    return NextResponse.json(run, { status: run.updated === 0 && run.skipped.length > 0 ? 502 : 200 });
  } catch (error) {
    console.error("[market-caps]", error);
    return NextResponse.json({ error: "The refresh failed" }, { status: 502 });
  }
}
