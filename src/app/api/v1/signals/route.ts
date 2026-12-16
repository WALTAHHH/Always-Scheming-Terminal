import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { shapeSignals, SIGNAL_SELECT, type RawSignalRow } from "@/lib/signals-api";

export const runtime = "nodejs";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const limit = Math.min(parseInt(searchParams.get("limit") || "50", 10), 200);
  const minScore = parseFloat(searchParams.get("min_score") || "0.3");
  const signalType = searchParams.get("signal_type") || null;
  const company = searchParams.get("company") || null;
  const since = searchParams.get("since") || null;
  const until = searchParams.get("until") || null;
  const supabase = createClient<Database>(supabaseUrl, supabaseKey);

  let query = supabase
    .from("signals")
    .select(SIGNAL_SELECT)
    .gte("investment_relevance_score", minScore);

  if (signalType) query = query.eq("signal_type", signalType);
  if (since) query = query.gte("content.published_at", since);
  if (until) query = query.lte("content.published_at", until);

  const { data: signalsData, error: signalsError } = await query
    .order("created_at", { ascending: false })
    .limit(limit);

  if (signalsError) {
    return NextResponse.json({ error: signalsError.message }, { status: 500 });
  }

  const signalsWithDetails = shapeSignals((signalsData ?? []) as unknown as RawSignalRow[], { company, since, until });

  return NextResponse.json({
    signals: signalsWithDetails,
    count: signalsWithDetails.length,
  });
}
