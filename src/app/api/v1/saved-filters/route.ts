import { NextResponse } from "next/server";
import { createServerClient } from "@/lib/supabase";
import { withApiAnalytics } from "@/lib/analytics-server";
import { requireApiKey } from "@/lib/api-auth";
import { userIdFromKeyOwner } from "@/lib/api-keys";
import { SAVED_FILTERS_ERROR } from "@/lib/api-limits";
import { listSavedFilters } from "@/lib/saved-filters-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/v1/saved-filters → the feed filter sets the key's owner saved.
 *
 * Read-only for agents: people save and delete sets in the feed's filter
 * drawer. Each set carries its filters and a one-line description. Run one
 * with GET /api/v1/saved-filters/{id or name}/items. Only a key a user made
 * themselves has an account; the public demo key and admin-made keys get an
 * empty list.
 */
export const GET = withApiAnalytics("saved-filters", handleGet);

async function handleGet(request: Request) {
  const auth = await requireApiKey(request);
  if (auth instanceof NextResponse) return auth;
  // The demo key and admin-made keys have no account, so nothing to show or refuse.
  if (userIdFromKeyOwner(auth.owner) && !auth.limits.savedFilters) {
    return NextResponse.json({ error: SAVED_FILTERS_ERROR }, { status: 403 });
  }
  try {
    const data = await listSavedFilters(createServerClient(), userIdFromKeyOwner(auth.owner) ?? "");
    return NextResponse.json({ data, count: data.length });
  } catch (e) {
    console.error("[v1/saved-filters] list failed:", e);
    return NextResponse.json({ error: "Failed to load saved filters" }, { status: 500 });
  }
}
