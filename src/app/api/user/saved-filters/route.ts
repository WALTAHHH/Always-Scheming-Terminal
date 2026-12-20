import { NextRequest, NextResponse } from "next/server";
import { createServerClient } from "@/lib/supabase";
import { currentUserId } from "@/lib/current-user";
import { parseFilterState, parseSavedFilterName } from "@/lib/feed-filters";
import { createSavedFilter, listSavedFilters } from "@/lib/saved-filters-server";

export const runtime = "nodejs";
// Per-user data; never cache.
export const dynamic = "force-dynamic";

/**
 * The signed-in person's saved filter sets, for the feed's filter drawer.
 *
 *   GET  /api/user/saved-filters                  → { data: SavedFilter[] }
 *   POST /api/user/saved-filters {name, filters}  → 201 { data: SavedFilter }
 *
 * The session is verified with Supabase Auth (getUser). saved_filters is
 * service-role only (migration 036), so the query runs on the service-role
 * client and every query filters on the verified user id.
 */
export async function GET() {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  try {
    const data = await listSavedFilters(createServerClient(), userId);
    return NextResponse.json({ data });
  } catch (e) {
    console.error("[saved-filters] list failed:", e);
    return NextResponse.json({ error: "Failed to load saved filters" }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const userId = await currentUserId();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  const input = (body ?? {}) as { name?: unknown; filters?: unknown };
  const name = parseSavedFilterName(input.name);
  if (!name.ok) return NextResponse.json({ error: name.error }, { status: 400 });
  const filters = parseFilterState(input.filters);
  if (!filters.ok) return NextResponse.json({ error: filters.error }, { status: 400 });

  try {
    const result = await createSavedFilter(createServerClient(), userId, name.value, filters.value);
    if (!result.ok) {
      return NextResponse.json({ error: result.error, code: result.code }, { status: result.status });
    }
    return NextResponse.json({ data: result.filter }, { status: 201 });
  } catch (e) {
    console.error("[saved-filters] create failed:", e);
    return NextResponse.json({ error: "Failed to save the filter" }, { status: 500 });
  }
}
