import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { createAuthServerClient } from "@/lib/supabase-server";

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
  // Auth check via session + admin role
  const authClient = await createAuthServerClient();
  const { data: { session }, error } = await authClient.auth.getSession();

  if (error || !session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Check role in profiles table using service role client to bypass RLS
  const supabase = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );

  const { data: profile } = await supabase
    .from('profiles')
    .select('role')
    .eq('id', session.user.id)
    .single();

  if (profile?.role !== 'admin') {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  }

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

  // Insert alias
  const { error: insertError } = await supabase
    .from("entity_aliases")
    .insert({ entity_id: entity.id, alias, alias_type: "common" });

  if (insertError) {
    // Unique constraint violation
    if (insertError.code === "23505") {
      return NextResponse.json(
        { error: `Alias "${alias}" already exists` },
        { status: 409 }
      );
    }
    return NextResponse.json({ error: insertError.message }, { status: 500 });
  }

  // Backfill existing content_tags rows that match ANY alias for this entity
  const { data: allAliases } = await supabase
    .from("entity_aliases")
    .select("alias")
    .eq("entity_id", entity.id);

  const allAliasStrings = (allAliases || []).map((a) => a.alias);

  if (allAliasStrings.length > 0) {
    await supabase
      .from("content_tags")
      .update({ entity_id: entity.id })
      .eq("dimension", "company")
      .in("value", allAliasStrings)
      .is("entity_id", null);
  }

  return NextResponse.json({ ok: true, alias, entity: entity.canonical_name });
}

