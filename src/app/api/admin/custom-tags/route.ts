import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createServerClient } from "@/lib/supabase";
import {
  applyTaxonomyToItems,
  clearTaxonomyCache,
  getActiveTaxonomy,
  isCustomTagDimension,
  isMissingTable,
  loadCustomTags,
  meaningProblem,
  normalizeSlug,
  tagNameProblem,
  MAX_APPLY_ITEMS,
} from "@/lib/custom-tags";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Tags added in Admin > Tags (decision 040). Admin only.
 * GET: every added and dismissed tag, with how many items carry each.
 * POST { dimension, slug, meaning, item_ids? }: add a tag (reusing a dismissed
 *   row of the same name), then re-tag item_ids so they can get it now.
 * POST { action: "dismiss", dimension, slug, meaning }: remember a rejected
 *   suggestion so it is not proposed again.
 * PATCH { id, slug?, meaning? }: rename (every item follows) or reword.
 * DELETE ?id=: remove the tag from every item and forget it.
 */

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MISSING = "The tags table is missing. Run migration 044.";

function failed(error: { code?: string; message: string }) {
  if (isMissingTable(error)) return bad(MISSING, 503);
  if (error.code === "23505") return bad("That name is already used", 409);
  console.error("[custom-tags]", error.message);
  return bad("The database refused that", 500);
}

export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const db = createServerClient();
  const { tags, missing, error } = await loadCustomTags(db);
  if (missing) return NextResponse.json({ tags: [], missing: true });
  if (error) return bad("Could not read the added tags", 500);
  const counts = await Promise.all(
    tags.map(async (t) => {
      if (t.status !== "active") return 0;
      const { count } = await db
        .from("content_tags")
        .select("content_id", { count: "exact", head: true })
        .eq("dimension", t.dimension)
        .eq("value", t.slug);
      return count ?? 0;
    })
  );
  return NextResponse.json({ tags: tags.map((t, i) => ({ ...t, items: counts[i] })), missing: false });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return bad("Send JSON");
  const { dimension, meaning, action } = body;
  const slug = typeof body.slug === "string" ? body.slug.trim() : "";
  if (!isCustomTagDimension(dimension)) return bad("dimension must be theme or category");
  const meaningErr = meaningProblem(meaning);
  if (meaningErr) return bad(meaningErr);
  const dismiss = action === "dismiss";
  if (action !== undefined && !dismiss) return bad("Unknown action");
  const itemIds = Array.isArray(body.item_ids)
    ? body.item_ids.filter((x): x is string => typeof x === "string").slice(0, MAX_APPLY_ITEMS)
    : [];

  const db = createServerClient();
  const { tags, missing, error } = await loadCustomTags(db);
  if (missing) return bad(MISSING, 503);
  if (error) return bad("Could not read the added tags", 500);

  const name = dismiss ? normalizeSlug(slug) : slug;
  const nameErr = tagNameProblem(dimension, name, tags);
  if (nameErr) return bad(nameErr);

  const row = { dimension, slug: name, meaning: (meaning as string).trim(), status: dismiss ? "dismissed" : "active", updated_at: new Date().toISOString() };
  const { data, error: saveError } = await db
    .from("custom_tags")
    .upsert(row, { onConflict: "dimension,slug" })
    .select("id, dimension, slug, meaning, status, created_at")
    .single();
  if (saveError) return failed(saveError);
  clearTaxonomyCache();
  if (dismiss) return NextResponse.json({ tag: data }, { status: 201 });

  let applied = { attempted: 0, tagged: 0, failed: 0 };
  if (itemIds.length > 0) {
    try {
      const custom = await getActiveTaxonomy(db);
      applied = await applyTaxonomyToItems(db, itemIds, dimension, name, custom, { deadline: Date.now() + 45_000 });
    } catch (err) {
      console.error("[custom-tags] apply", err);
    }
  }
  return NextResponse.json({ tag: data, applied }, { status: 201 });
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const id = typeof body?.id === "string" ? body.id : "";
  if (!id) return bad("id is required");
  const db = createServerClient();
  const { tags, missing, error } = await loadCustomTags(db);
  if (missing) return bad(MISSING, 503);
  if (error) return bad("Could not read the added tags", 500);
  const tag = tags.find((t) => t.id === id);
  if (!tag) return bad("No such tag", 404);

  let renamed = 0;
  if (body!.meaning !== undefined) {
    const meaningErr = meaningProblem(body!.meaning);
    if (meaningErr) return bad(meaningErr);
  }
  if (body!.slug !== undefined) {
    const slug = typeof body!.slug === "string" ? body!.slug.trim() : "";
    if (slug !== tag.slug) {
      const nameErr = tagNameProblem(tag.dimension, slug, tags, id);
      if (nameErr) return bad(nameErr);
      const { data, error: rpcError } = await db.rpc("admin_rename_custom_tag", { p_id: id, p_slug: slug });
      if (rpcError) return failed(rpcError);
      renamed = (data as { items?: number } | null)?.items ?? 0;
    }
  }
  if (body!.meaning !== undefined) {
    const { error: updError } = await db
      .from("custom_tags")
      .update({ meaning: (body!.meaning as string).trim(), updated_at: new Date().toISOString() })
      .eq("id", id);
    if (updError) return failed(updError);
  }
  clearTaxonomyCache();
  return NextResponse.json({ ok: true, renamed });
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return bad("id is required");
  if (!UUID.test(id)) return bad("No such tag", 404);
  const { data, error } = await createServerClient().rpc("admin_remove_custom_tag", { p_id: id });
  if (error) {
    if (/not found/.test(error.message)) return bad("No such tag", 404);
    return failed(error);
  }
  clearTaxonomyCache();
  return NextResponse.json({ ok: true, removed: (data as { items?: number } | null)?.items ?? 0 });
}
