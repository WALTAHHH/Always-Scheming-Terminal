import { NextRequest, NextResponse } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { createServerClient } from "@/lib/supabase";
import {
  applyTaxonomyToItems,
  builtinMeaning,
  builtinViews,
  BUILTIN_TAGS,
  LOCKED_BUILTINS,
  clearTaxonomyCache,
  getActiveTaxonomy,
  isCustomTagDimension,
  isMissingTable,
  loadCustomTags,
  meaningProblem,
  normalizeSlug,
  tagNameProblem,
  MAX_APPLY_ITEMS,
  type CustomTag,
  type CustomTagDimension,
} from "@/lib/custom-tags";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Tags added in Admin > Tags (decision 040), and changes to built-in tags
 * (decision 043). Admin only.
 * GET: every added and dismissed tag and every built-in tag, with how many
 *   items carry each. `builtinsEditable` is false until migration 045 runs.
 * POST { dimension, slug, meaning, item_ids? }: add a tag (reusing a dismissed
 *   row of the same name), then re-tag item_ids so they can get it now.
 * POST { action: "dismiss", dimension, slug, meaning }: remember a rejected
 *   suggestion so it is not proposed again.
 * POST { action: "fold", from, into, meaning? }: move every item from one tag
 *   to another of the same type and keep the old name pointing at it (decision
 *   062). from and into are { id } or { dimension, builtin }; meaning rewords
 *   the target. Needs migration 049.
 * PATCH { id, slug?, meaning?, status? }: rename (every item follows),
 *   reword, or turn a built-in tag off or back on. A built-in tag with no row
 *   yet is named by { dimension, builtin } instead of id. Signal categories
 *   can only be reworded.
 * DELETE ?id=: remove an added tag from every item and forget it; for a
 *   built-in tag, take it off every item and turn it off.
 */

const bad = (error: string, status = 400) => NextResponse.json({ error }, { status });
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MISSING = "The tags table is missing. Run migration 044.";
const MISSING_045 = "Editing built-in tags needs migration 045.";
const LOCKED = "Signals or importance scores read this category by name, so it can be reworded but not renamed or turned off.";

const MISSING_049 = "Folding tags needs migration 049.";

/** Postgres "undefined column": the builtin column, before 045 runs. */
const isMissingColumn = (error: { code?: string } | null | undefined) => error?.code === "42703";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function countItems(db: any, dimension: string, slug: string): Promise<number> {
  const { count } = await db
    .from("content_tags")
    .select("content_id", { count: "exact", head: true })
    .eq("dimension", dimension)
    .eq("value", slug);
  return count ?? 0;
}

function failed(error: { code?: string; message: string }) {
  if (isMissingTable(error)) return bad(MISSING, 503);
  if (isMissingColumn(error)) return bad(MISSING_045, 503);
  if (error.code === "23505") return bad("That name is already used", 409);
  console.error("[custom-tags]", error.message);
  return bad("The database refused that", 500);
}

export async function GET() {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const db = createServerClient();
  const { tags, missing, error } = await loadCustomTags(db);
  if (missing) return NextResponse.json({ tags: [], builtins: [], missing: true, builtinsEditable: false });
  if (error) return bad("Could not read the added tags", 500);
  const added = tags.filter((t) => !t.builtin);
  const builtins = builtinViews(tags);
  const [addedCounts, builtinCounts, probe] = await Promise.all([
    Promise.all(added.map((t) => (t.status === "active" ? countItems(db, t.dimension, t.slug) : 0))),
    Promise.all(builtins.map((b) => (b.status === "active" ? countItems(db, b.dimension, b.slug) : 0))),
    db.from("custom_tags").select("builtin").limit(1),
  ]);
  return NextResponse.json({
    tags: added.map((t, i) => ({ ...t, items: addedCounts[i] })),
    builtins: builtins.map((b, i) => ({ ...b, items: builtinCounts[i] })),
    builtinsEditable: !isMissingColumn(probe.error),
    missing: false,
  });
}

export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return bad("Send JSON");
  if (body.action === "fold") return fold(body);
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

  const row = {
    dimension,
    slug: name,
    meaning: (meaning as string).trim(),
    status: dismiss ? "dismissed" : "active",
    updated_at: new Date().toISOString(),
    // Adding a name that was folded into another tag makes it its own tag again.
    ...(!dismiss && tags.some((t) => t.dimension === dimension && t.slug === name && t.merged_into) ? { merged_into: null } : {}),
  };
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

async function fold(body: Record<string, unknown>) {
  const { from, into, meaning } = body;
  const isRef = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
  if (!isRef(from) || !isRef(into)) return bad("from and into are required");
  if (meaning !== undefined) {
    const meaningErr = meaningProblem(meaning);
    if (meaningErr) return bad(meaningErr);
  }
  const db = createServerClient();
  const { tags, missing, error } = await loadCustomTags(db);
  if (missing) return bad(MISSING, 503);
  if (error) return bad("Could not read the added tags", 500);

  // Checked before findTag, which makes a row for a built-in tag that has none.
  if (isLockedRef(from, tags)) return bad(LOCKED_FOLD);
  const source = await findTag(db, tags, from);
  if (source instanceof NextResponse) return source;
  const target = await findTag(db, tags, into);
  if (target instanceof NextResponse) return target;
  if (source.id === target.id) return bad("Pick a different tag to fold into");
  if (source.dimension !== target.dimension) return bad("A theme folds into a theme, and a category into a category");
  if (target.status !== "active") return bad("The tag to fold into is not in use");

  const { data, error: rpcError } = await db.rpc("admin_fold_custom_tag", {
    p_from: source.id,
    p_into: target.id,
    p_meaning: typeof meaning === "string" ? meaning.trim() : null,
  });
  if (rpcError) {
    if (rpcError.code === "PGRST202" || rpcError.code === "42883") return bad(MISSING_049, 503);
    return failed(rpcError);
  }
  clearTaxonomyCache();
  return NextResponse.json({ ok: true, into: target.slug, moved: (data as { items?: number } | null)?.items ?? 0 });
}

const LOCKED_FOLD = "Signals or importance scores read this category by name, so it can't be folded into another. Others can be folded into it.";

/** True when a reference names a built-in tag whose name code reads. */
function isLockedRef(ref: Record<string, unknown>, tags: CustomTag[]): boolean {
  const row = tags.find((t) => t.id === ref.id);
  const dimension = row ? row.dimension : ref.dimension;
  const code = row ? row.builtin : ref.builtin;
  return isCustomTagDimension(dimension) && typeof code === "string" && LOCKED_BUILTINS[dimension].includes(code);
}

export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const body = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!body) return bad("Send JSON");
  const db = createServerClient();
  const { tags, missing, error } = await loadCustomTags(db);
  if (missing) return bad(MISSING, 503);
  if (error) return bad("Could not read the added tags", 500);

  // Which tag: a row by id, or a built-in tag by code name (its row is made on first change).
  const found = await findTag(db, tags, body);
  if (found instanceof NextResponse) return found;
  const tag = found;
  const id = tag.id;
  const code = tag.builtin ?? undefined;
  const locked = code !== undefined && LOCKED_BUILTINS[tag.dimension].includes(code);

  if (body.meaning !== undefined) {
    const meaningErr = meaningProblem(body.meaning);
    if (meaningErr) return bad(meaningErr);
  }
  const slug = body.slug === undefined ? tag.slug : typeof body.slug === "string" ? body.slug.trim() : "";
  if (slug !== tag.slug) {
    if (locked) return bad(LOCKED);
    const nameErr = tagNameProblem(tag.dimension, slug, tags, id, code);
    if (nameErr) return bad(nameErr);
  }
  const status = body.status;
  if (status !== undefined && status !== "active" && status !== "off") return bad("status must be active or off");
  if (status === "off" && !code) return bad("Remove an added tag instead of turning it off");
  if (status === "off" && locked) return bad(LOCKED);

  let renamed = 0;
  if (slug !== tag.slug) {
    const { data, error: rpcError } = await db.rpc("admin_rename_custom_tag", { p_id: id, p_slug: slug });
    if (rpcError) return failed(rpcError);
    renamed = (data as { items?: number } | null)?.items ?? 0;
  }
  const update: Record<string, string | null> = {};
  if (body.meaning !== undefined) update.meaning = (body.meaning as string).trim();
  if (status === "active" && tag.status === "off") {
    update.status = "active";
    // A folded tag becomes its own tag again; its old items stay where they went.
    if (tag.merged_into) update.merged_into = null;
  }
  if (Object.keys(update).length > 0) {
    const { error: updError } = await db
      .from("custom_tags")
      .update({ ...update, updated_at: new Date().toISOString() })
      .eq("id", id);
    if (updError) return failed(updError);
  }
  let removed = 0;
  if (status === "off" && tag.status !== "off") {
    const { data, error: rpcError } = await db.rpc("admin_remove_custom_tag", { p_id: id });
    if (rpcError) return failed(rpcError);
    removed = (data as { items?: number } | null)?.items ?? 0;
  }
  clearTaxonomyCache();
  return NextResponse.json({ ok: true, id, renamed, removed });
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function findTag(db: any, tags: CustomTag[], body: Record<string, unknown>): Promise<CustomTag | NextResponse> {
  if (typeof body.id === "string" && body.id) {
    return tags.find((t) => t.id === body.id) ?? bad("No such tag", 404);
  }
  if (typeof body.builtin === "string") {
    const { dimension, builtin } = body;
    if (!isCustomTagDimension(dimension) || !BUILTIN_TAGS[dimension].includes(builtin)) return bad("No such built-in tag", 404);
    return tags.find((t) => t.dimension === dimension && t.builtin === builtin) ?? createBuiltinRow(db, dimension, builtin);
  }
  return bad("id is required");
}

/** The row that holds an admin's changes to a built-in tag, made with its code name and wording. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
async function createBuiltinRow(db: any, dimension: CustomTagDimension, code: string): Promise<CustomTag | NextResponse> {
  const { data, error } = await db
    .from("custom_tags")
    .insert({ dimension, slug: code, meaning: builtinMeaning(dimension, code), builtin: code, status: "active" })
    .select("*")
    .single();
  if (error) return failed(error);
  return data as CustomTag;
}

export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;
  const id = req.nextUrl.searchParams.get("id");
  if (!id) return bad("id is required");
  if (!UUID.test(id)) return bad("No such tag", 404);
  const db = createServerClient();
  const { tags, missing, error: loadError } = await loadCustomTags(db);
  if (missing) return bad(MISSING, 503);
  // Without the rows the lock below cannot be checked, so stop here.
  if (loadError) return bad("Could not read the added tags", 500);
  const tag = tags.find((t) => t.id === id);
  if (tag?.builtin && LOCKED_BUILTINS[tag.dimension].includes(tag.builtin)) {
    return bad(LOCKED);
  }
  const { data, error } = await db.rpc("admin_remove_custom_tag", { p_id: id });
  if (error) {
    if (/not found/.test(error.message)) return bad("No such tag", 404);
    return failed(error);
  }
  clearTaxonomyCache();
  return NextResponse.json({ ok: true, removed: (data as { items?: number } | null)?.items ?? 0 });
}
