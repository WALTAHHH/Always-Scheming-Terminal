import { NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { withApiAnalytics } from "@/lib/analytics-server";
import { API_KEY_HELP, requireSignalAccess } from "@/lib/api-auth";
import { RECENT_ONLY_NOTICE, recentCutoff } from "@/lib/api-limits";
import { loadStorySizes, shapeSignals, SIGNAL_SELECT, type RawSignalRow } from "@/lib/signals-api";

export const runtime = "nodejs";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL!;
const supabaseKey = process.env.SUPABASE_SERVICE_ROLE_KEY!;

export const GET = withApiAnalytics("signals/{id}", handleGet);

async function handleGet(
  request: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const access = await requireSignalAccess(request);
  if (access instanceof NextResponse) return access;

  const { id } = await params;
  const supabase = createClient<Database>(supabaseUrl, supabaseKey);
  const { data, error } = await supabase
    .from("signals")
    .select(SIGNAL_SELECT)
    .eq("id", id)
    .single();

  if (error || !data) {
    return NextResponse.json({ error: "Signal not found" }, { status: 404 });
  }

  const row = data as unknown as RawSignalRow;
  const publishedAt = Date.parse(row.content?.published_at ?? "");
  if (access.recentOnly && !(publishedAt >= Date.parse(recentCutoff()))) {
    return NextResponse.json({ error: RECENT_ONLY_NOTICE, ...API_KEY_HELP }, { status: 403 });
  }

  // The same fields as the list.
  const [signal] = shapeSignals([row], { storySizes: await loadStorySizes(supabase, [row]) });
  // Left out of the list, so not served here either (a store deal).
  if (!signal) return NextResponse.json({ error: "Signal not found" }, { status: 404 });
  return NextResponse.json(signal);
}
