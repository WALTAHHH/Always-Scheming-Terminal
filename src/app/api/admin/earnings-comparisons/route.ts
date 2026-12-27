import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import {
  MISSING_PICKS,
  MISSING_TABLE,
  isMissingColumn,
  isMissingTable,
  parseDraft,
  parsePicks,
  parsePublished,
  toAdmin,
  type ComparisonUpdate,
} from "@/lib/earnings-comparisons";
import type { Json } from "@/lib/database.types";
import { createServerClient } from "@/lib/supabase";

export const runtime = "nodejs";

/**
 * Earnings comparison drafts. Admin only.
 * GET: the newest 50. POST: save a draft. PATCH { id, picks }: save an
 * admin's ticks, order and wording on a draft. PATCH { id, changes }: publish
 * these changes, or unpublish with changes null; picks can come along.
 * DELETE ?id=: remove a draft that is not published.
 */

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

function failed(error: { code?: string; message: string }) {
  if (isMissingTable(error)) return bad(MISSING_TABLE, 503);
  if (isMissingColumn(error)) return bad(MISSING_PICKS, 503);
  console.error("[earnings-comparisons]", error.message);
  return bad("The database refused that", 500);
}

export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const { data, error } = await createServerClient()
    .from("earnings_comparisons")
    .select("*")
    .order("later_date", { ascending: false })
    .limit(50);
  if (error) return failed(error);
  return NextResponse.json({ comparisons: data.map(toAdmin) });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const draft = parseDraft(await req.json().catch(() => null));
  if (typeof draft === "string") return bad(draft);
  const { data, error } = await createServerClient().from("earnings_comparisons").insert(draft).select("*").single();
  if (error?.code === "23505") return bad(`${draft.ticker} already has a comparison for ${draft.later_date}`, 409);
  if (error) return failed(error);
  return NextResponse.json({ comparison: toAdmin(data) }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const body = await req.json().catch(() => null);
  if (!isId(body?.id)) return bad("Which comparison?");
  const update: ComparisonUpdate = {};
  if (body.changes !== undefined) {
    const changes = body.changes === null ? null : parsePublished(body.changes);
    if (body.changes !== null && !changes) {
      return bad("Pick 1 to 10 changes, each with a different title, no empty text, and nothing over the length limit");
    }
    update.changes = changes as unknown as Json;
    update.published_at = changes ? new Date().toISOString() : null;
  }
  const db = createServerClient();
  if (body.picks !== undefined) {
    const { data, error } = await db.from("earnings_comparisons").select("found").eq("id", body.id).maybeSingle();
    if (error) return failed(error);
    if (!data) return bad("Not found", 404);
    const picks = parsePicks(body.picks, Array.isArray(data.found) ? data.found.length : 0);
    if (!picks) return bad("Each change needs a title, a before and an after");
    update.picks = picks as unknown as Json;
  }
  if (!Object.keys(update).length) return bad("Send picks or changes");
  let query = db.from("earnings_comparisons").update(update).eq("id", body.id);
  // Saving alone must not touch a comparison that readers already see.
  if (body.changes === undefined) query = query.is("published_at", null);
  const { data, error } = await query.select("*").maybeSingle();
  if (error) return failed(error);
  return data ? NextResponse.json({ comparison: toAdmin(data) }) : bad("Not found, or already published", 404);
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const id = req.nextUrl.searchParams.get("id");
  if (!isId(id)) return bad("Which comparison?");
  const { data, error } = await createServerClient()
    .from("earnings_comparisons")
    .delete()
    .eq("id", id)
    .is("published_at", null)
    .select("id");
  if (error) return failed(error);
  return data.length ? NextResponse.json({ deleted: id }) : bad("No unpublished draft with that id", 404);
}
