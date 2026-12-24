import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { MISSING_TABLE, isMissingTable, parseDraft, parsePublished, toAdmin } from "@/lib/earnings-comparisons";
import type { Json } from "@/lib/database.types";
import { createServerClient } from "@/lib/supabase";

export const runtime = "nodejs";

/**
 * Earnings comparison drafts. Admin only.
 * GET: the newest 50. POST: save a draft. PATCH { id, changes }: publish these
 * changes, or unpublish with changes null. DELETE ?id=: remove a draft that is
 * not published.
 */

const isId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(v);
const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });

function failed(error: { code?: string; message: string }) {
  if (isMissingTable(error)) return bad(MISSING_TABLE, 503);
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
  const changes = body.changes === null ? null : parsePublished(body.changes);
  if (body.changes !== null && !changes) {
    return bad("Pick 1 to 10 changes, each with a different title and no empty text");
  }
  const { data, error } = await createServerClient()
    .from("earnings_comparisons")
    .update({ changes: changes as unknown as Json, published_at: changes ? new Date().toISOString() : null })
    .eq("id", body.id)
    .select("*")
    .maybeSingle();
  if (error) return failed(error);
  return data ? NextResponse.json({ comparison: toAdmin(data) }) : bad("Not found", 404);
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
