import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { loadStorySizes, shapeSignals, SIGNAL_SELECT, type RawSignalRow } from "@/lib/signals-api";
import { withApiAnalytics } from "@/lib/analytics-server";
import { requireSignalAccess } from "@/lib/api-auth";
import { hiddenRange, recentOnlyNotice, recentStart } from "@/lib/api-limits";
import { parseIsoDate, parseLimit, parseScore, parseSignalType, unknownParam } from "@/lib/api-params";
import { resolveCompany, rowsTaggedWith, unknownCompanyParam } from "@/lib/company-lookup";

export const runtime = "nodejs";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

const SIGNALS_PARAMS = ["limit", "min_score", "signal_type", "company", "since", "until"];

const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

export const GET = withApiAnalytics("signals", handleGet);

async function handleGet(request: Request) {
  const access = await requireSignalAccess(request);
  if (access instanceof NextResponse) return access;

  const { searchParams } = new URL(request.url);
  const unknown = unknownParam(searchParams.keys(), SIGNALS_PARAMS, {
    type: "Use signal_type.",
    date_from: "Use since.",
    date_to: "Use until.",
    entity: "Use company.",
  });
  if (unknown) return badRequest(unknown);
  const limitParam = parseLimit(searchParams.get("limit"), 50, 200);
  if (!limitParam.ok) return badRequest(limitParam.error);
  const typeParam = parseSignalType(searchParams.get("signal_type"));
  if (!typeParam.ok) return badRequest(typeParam.error);
  const scoreParam = parseScore("min_score", searchParams.get("min_score"));
  if (!scoreParam.ok) return badRequest(scoreParam.error);
  const sinceParam = parseIsoDate("since", searchParams.get("since"));
  if (!sinceParam.ok) return badRequest(sinceParam.error);
  const untilParam = parseIsoDate("until", searchParams.get("until"));
  if (!untilParam.ok) return badRequest(untilParam.error);
  const limit = limitParam.value;
  const signalType = typeParam.value;
  const minScore = scoreParam.value ?? 0.3;
  const since = access.recentOnly ? recentStart(sinceParam.value) : sinceParam.value;
  const until = untilParam.value;
  const supabase = createClient<Database>(supabaseUrl, supabaseKey);

  const companyName = searchParams.get("company");
  const company = companyName ? await resolveCompany(supabase, companyName) : null;
  if (companyName && !company) return badRequest(unknownCompanyParam(companyName));

  let query = supabase
    .from("signals")
    .select(SIGNAL_SELECT)
    .gte("investment_relevance_score", minScore);

  if (signalType) query = query.eq("signal_type", signalType);

  // Company and dates are matched after the read, so read past the page size:
  // otherwise a match older than the newest `limit` signals is missed.
  const filtered = Boolean(company || since || until);
  const { data: signalsData, error: signalsError } = await query
    .order("created_at", { ascending: false })
    .limit(filtered ? 500 : limit);

  if (signalsError) {
    return NextResponse.json({ error: signalsError.message }, { status: 500 });
  }

  let rows = (signalsData ?? []) as unknown as RawSignalRow[];
  if (company) rows = rowsTaggedWith(rows, company.id);
  const storySizes = await loadStorySizes(supabase, rows);
  const signalsWithDetails = shapeSignals(rows, { since, until, storySizes }).slice(0, limit);

  const hidden = access.recentOnly ? hiddenRange(sinceParam.value) : null;
  const older = hidden
    ? shapeSignals(rows, { since: hidden.from, until: until && Date.parse(until) < Date.parse(hidden.before) ? until : hidden.before }).length
    : 0;

  return NextResponse.json({
    signals: signalsWithDetails,
    count: signalsWithDetails.length,
    ...(access.recentOnly ? { notice: recentOnlyNotice(older, true) } : {}),
  });
}
