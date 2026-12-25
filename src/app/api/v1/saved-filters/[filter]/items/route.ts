import { NextResponse } from "next/server";
import { createServerClient } from "@/lib/supabase";
import { withApiAnalytics } from "@/lib/analytics-server";
import { requireApiKey } from "@/lib/api-auth";
import { userIdFromKeyOwner } from "@/lib/api-keys";
import { SAVED_FILTERS_ERROR } from "@/lib/api-limits";
import { parseIsoDate, parseLimit } from "@/lib/api-params";
import { findSavedFilter, runSavedFilter } from "@/lib/saved-filters-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const KNOWN_PARAMS = new Set(["limit", "date_from", "date_to"]);
const badRequest = (error: string) => NextResponse.json({ error }, { status: 400 });

/**
 * GET /api/v1/saved-filters/{id or name}/items
 *
 * Runs one of the key owner's saved filter sets: the newest feed items it
 * matches, by the same rule as the feed. `filter` is the set's id or its name
 * (any case, URL-encoded). Query: limit (1-100, default 20), date_from,
 * date_to. The answer says how many items were read (`scanned`), how far back
 * (`scanned_back_to`) and whether that covered the whole date range
 * (`scan_complete`).
 */
export const GET = withApiAnalytics("saved-filters/{filter}/items", handleGet);

async function handleGet(request: Request, { params }: { params: Promise<{ filter: string }> }) {
  const auth = await requireApiKey(request);
  if (auth instanceof NextResponse) return auth;
  // The demo key and admin-made keys have no account, so nothing to show or refuse.
  if (userIdFromKeyOwner(auth.owner) && !auth.limits.savedFilters) {
    return NextResponse.json({ error: SAVED_FILTERS_ERROR }, { status: 403 });
  }

  const { searchParams } = new URL(request.url);
  for (const key of searchParams.keys()) {
    if (!KNOWN_PARAMS.has(key)) {
      return badRequest(`Unknown parameter "${key}". This route takes: ${[...KNOWN_PARAMS].join(", ")}`);
    }
  }
  const limit = parseLimit(searchParams.get("limit"), 20, 100);
  if (!limit.ok) return badRequest(limit.error);
  const dateFrom = parseIsoDate("date_from", searchParams.get("date_from"));
  if (!dateFrom.ok) return badRequest(dateFrom.error);
  const dateTo = parseIsoDate("date_to", searchParams.get("date_to"));
  if (!dateTo.ok) return badRequest(dateTo.error);

  // Next.js hands the segment over already URL-decoded.
  const { filter: key } = await params;

  try {
    const sb = createServerClient();
    const saved = await findSavedFilter(sb, userIdFromKeyOwner(auth.owner) ?? "", key);
    if (!saved) {
      return NextResponse.json(
        {
          error: `No saved filter "${key}" for this key's account. List them with GET /api/v1/saved-filters.`,
        },
        { status: 404 }
      );
    }
    const result = await runSavedFilter(sb, saved.filters, {
      limit: limit.value,
      dateFrom: dateFrom.value,
      dateTo: dateTo.value,
    });
    return NextResponse.json({
      saved_filter: { id: saved.id, name: saved.name, description: saved.description },
      ...result,
    });
  } catch (e) {
    console.error("[v1/saved-filters] run failed:", e);
    return NextResponse.json({ error: "Failed to run the saved filter" }, { status: 500 });
  }
}
