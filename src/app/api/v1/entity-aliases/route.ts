import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin-auth";
import { linkCompanyTagsToEntity } from "@/lib/entity-tag-link";

export const runtime = "nodejs";

/**
 * Public endpoint — returns all alias→canonical_name mappings for client-side
 * company tag normalization, plus a canonical_name→segment map. No auth
 * required (data is non-sensitive).
 * Used by Feed.tsx to deduplicate company tag variants in the filter dropdown
 * (`aliases`) and to filter the feed by entities.segment (`segments`).
 *
 * Optional: ?search=<query> — returns matching entity canonical_names for
 * autocomplete (used by the pipeline dashboard "add alias" inline form).
 */
export async function GET(req: NextRequest) {
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  const { searchParams } = new URL(req.url);
  const search = searchParams.get("search")?.trim();

  // Autocomplete mode — return matching canonical_names
  if (search) {
    const { data, error } = await supabase
      .from("entities")
      .select("canonical_name")
      .ilike("canonical_name", `${search}%`)
      .order("canonical_name")
      .limit(8);

    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    return NextResponse.json({ results: (data ?? []).map((e) => e.canonical_name) });
  }

  // Default mode — full alias map + canonical_name→segment map

  const [aliasResult, entityResult] = await Promise.all([
    supabase.from("entity_aliases").select("alias, entities!inner(canonical_name)"),
    supabase.from("entities").select("canonical_name, segment"),
  ]);

  if (aliasResult.error) {
    return NextResponse.json({ error: aliasResult.error.message }, { status: 500 });
  }
  if (entityResult.error) {
    return NextResponse.json({ error: entityResult.error.message }, { status: 500 });
  }

  // Build flat alias → canonical_name map
  const map: Record<string, string> = {};
  for (const row of aliasResult.data ?? []) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const canonical = (row as any).entities?.canonical_name;
    if (canonical) map[row.alias.toLowerCase()] = canonical;
  }

  // canonical_name → entities.segment (only rows that actually have a segment)
  const segments: Record<string, string> = {};
  for (const row of entityResult.data ?? []) {
    if (row.canonical_name && row.segment) segments[row.canonical_name] = row.segment;
  }

  return NextResponse.json({ aliases: map, segments });
}

/**
 * Admin-only endpoint — creates a new entity alias.
 * Body: { alias: string, canonical_name: string }
 * Looks up the entity by canonical_name, then inserts the alias.
 * Used by the pipeline dashboard "add alias" button on unresolved tags.
 */
export async function POST(req: NextRequest) {
  // Admin only (verified with the Supabase Auth server, see admin-auth.ts)
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  const body = await req.json().catch(() => null);
  if (!body?.alias || !body?.canonical_name) {
    return NextResponse.json(
      { error: "alias and canonical_name are required" },
      { status: 400 }
    );
  }

  const alias = String(body.alias).trim();
  const canonical_name = String(body.canonical_name).trim();

  // Look up entity by canonical_name (case-insensitive)
  const { data: entity, error: entityError } = await supabase
    .from("entities")
    .select("id, canonical_name")
    .ilike("canonical_name", canonical_name)
    .maybeSingle();

  if (entityError) {
    return NextResponse.json({ error: entityError.message }, { status: 500 });
  }
  if (!entity) {
    return NextResponse.json(
      { error: `No entity found matching "${canonical_name}"` },
      { status: 404 }
    );
  }

  // Insert alias. If it already exists for this same entity, that is fine:
  // the tags still need linking, which is what the admin asked for.
  let alreadyExisted = false;
  const { error: insertError } = await supabase
    .from("entity_aliases")
    .insert({ entity_id: entity.id, alias, alias_type: "common" });

  if (insertError) {
    if (insertError.code !== "23505") {
      return NextResponse.json({ error: insertError.message }, { status: 500 });
    }
    // Unique constraint: find which entity owns this alias
    const { data: owner } = await supabase
      .from("entity_aliases")
      .select("entity_id, entities!inner(canonical_name)")
      .eq("alias", alias)
      .maybeSingle();
    const ownerRow = owner as { entity_id: string; entities: { canonical_name: string } } | null;
    if (!ownerRow || ownerRow.entity_id !== entity.id) {
      const ownerName = ownerRow?.entities?.canonical_name;
      return NextResponse.json(
        {
          error: ownerName
            ? `Alias "${alias}" already belongs to ${ownerName}`
            : `Alias "${alias}" already exists`,
        },
        { status: 409 }
      );
    }
    alreadyExisted = true;
  }

  // Link existing company tags that match any of this entity's names,
  // ignoring case, so the queue clears straight away.
  const { linked, error: linkError } = await linkCompanyTagsToEntity(
    supabase,
    entity.id,
    entity.canonical_name
  );
  if (linkError) {
    return NextResponse.json({ error: `Alias saved, but linking tags failed: ${linkError}` }, { status: 500 });
  }

  return NextResponse.json({ ok: true, alias, entity: entity.canonical_name, alreadyExisted, linked });
}

