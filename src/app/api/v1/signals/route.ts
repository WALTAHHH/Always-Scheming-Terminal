import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { loadStorySizes, shapeSignals, SIGNAL_SELECT, type RawSignalRow } from "@/lib/signals-api";
import { requireSignalAccess } from "@/lib/api-auth";
import { hiddenRange, recentOnlyNotice, recentStart } from "@/lib/api-limits";
import { parseLimit, parseSignalType } from "@/lib/api-params";

export const runtime = "nodejs";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export async function GET(request: Request) {
  const access = await requireSignalAccess(request);
  if (access instanceof NextResponse) return access;

  const { searchParams } = new URL(request.url);
  const limitParam = parseLimit(searchParams.get("limit"), 50, 200);
  if (!limitParam.ok) return NextResponse.json({ error: limitParam.error }, { status: 400 });
  const typeParam = parseSignalType(searchParams.get("signal_type"));
  if (!typeParam.ok) return NextResponse.json({ error: typeParam.error }, { status: 400 });
  const limit = limitParam.value;
  const signalType = typeParam.value;
  const minScore = parseFloat(searchParams.get("min_score") || "0.3");
  const company = searchParams.get("company") || null;
  const sinceParam = searchParams.get("since") || null;
  const since = access.recentOnly ? recentStart(sinceParam) : sinceParam;
  const until = searchParams.get("until") || null;
  const supabase = createClient<Database>(supabaseUrl, supabaseKey);

  let query = supabase
    .from("signals")
    .select(SIGNAL_SELECT)
    .gte("investment_relevance_score", minScore);

  if (signalType) query = query.eq("signal_type", signalType);
  // Without their own key, older rows are read too, only to count them in the notice.
  if (since && !access.recentOnly) query = query.gte("content.published_at", since);
  if (until) query = query.lte("content.published_at", until);

  const { data: signalsData, error: signalsError } = await query
    .order("created_at", { ascending: false })
    .limit(limit);

  if (signalsError) {
    return NextResponse.json({ error: signalsError.message }, { status: 500 });
  }

  const rows = (signalsData ?? []) as unknown as RawSignalRow[];
  const storySizes = await loadStorySizes(supabase, rows);
  const signalsWithDetails = shapeSignals(rows, { company, since, until, storySizes });

  const hidden = access.recentOnly ? hiddenRange(sinceParam) : null;
  const older = hidden
    ? shapeSignals(rows, { company, since: hidden.from, until: until && Date.parse(until) < Date.parse(hidden.before) ? until : hidden.before }).length
    : 0;

  return NextResponse.json({
    signals: signalsWithDetails,
    count: signalsWithDetails.length,
    ...(access.recentOnly ? { notice: recentOnlyNotice(older, true) } : {}),
  });
}
