import { NextRequest, NextResponse } from "next/server";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin-auth";
import { escapeLike, linkCompanyTagsToEntity } from "@/lib/entity-tag-link";
import { parseAliasRemoval, parseEntityUpdate, parseNewEntity } from "@/lib/new-entity";

export const runtime = "nodejs";

/**
 * Admin → Entities stats.
 *
 * The Tags / Signals columns used to be computed from raw PostgREST selects:
 *   • `signals.entity_id` — a column that does not exist (`signals` has
 *     `content_id` since migration 014), so the query errored and the route
 *     swallowed the error → signal_count was permanently 0.
 *   • `content_tags.entity_id` — only counts tag rows whose entity resolution
 *     already ran. Rows written by AI tagging / older ingestion (and unresolved
 *     rows) have `entity_id IS NULL` while the value still names a known
 *     entity → tag_count was 0 even though the feed (which renders
 *     `content.tags` JSONB) looked tagged.
 *   • Both selected raw rows in one shot, so anything past the PostgREST
 *     1000-row cap was silently dropped.
 *
 * Counting now happens in SQL via `admin_entity_counts()` / `admin_entity_tag_series()`
 * (migration 022). Those aggregate server-side, return one row per entity
 * (bounded, immune to the row cap) and resolve entity links from all three
 * places the pipeline writes them: `content_tags.entity_id`, company tag
 * values matched against `entity_aliases`, and `content.tags->'company'`.
 *
 * If the migration has not run yet (function missing), the route falls back to
 * paged `.range()` scans with the identical aggregation in JS. Every failure is
 * logged and surfaced — no more silent zeros.
 *
 * The response also carries the real per-entity alias list (`aliases: string[]`)
 * alongside a consistent `alias_count`, so the Admin → Entities expanded row can
 * render the actual names as chips. The alias query is `.range()`-paged too, so
 * neither the list nor the count is capped at 1000 rows.
 */

const PAGE_SIZE = 1000;
const SERIES_DAYS = 30;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = any;

function getServiceRoleClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

interface EntityStats {
  /** entity id → number of distinct content items tagged with the entity */
  tagCounts: Map<string, number>;
  /** entity id → number of distinct signals on content tagged with the entity */
  signalCounts: Map<string, number>;
  /** entity id → (ISO date → distinct content count) */
  series: Map<string, Map<string, number>>;
  source: "rpc" | "fallback";
}

/** True when PostgREST reports that the RPC itself is absent (migration not applied). */
function isMissingFunction(error: unknown): boolean {
  const err = error as { code?: string; message?: string } | null;
  const message = String(err?.message ?? "");
  return (
    err?.code === "PGRST202" ||
    err?.code === "42883" ||
    /could not find the function/i.test(message) ||
    /function .* does not exist/i.test(message)
  );
}

function describeError(error: unknown): string {
  if (error instanceof Error) return error.message;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

/**
 * Page through a PostgREST table in PAGE_SIZE windows.
 *
 * A single unpaginated select is capped at 1000 rows by PostgREST, which is what
 * silently truncated the previous counts. Keep requesting windows until a short
 * page comes back.
 */
async function fetchAllRows<T>(
  label: string,
  makeQuery: (
    from: number,
    to: number
  ) => PromiseLike<{ data: T[] | null; error: unknown }>
): Promise<T[]> {
  const rows: T[] = [];
  for (let from = 0; ; from += PAGE_SIZE) {
    const { data, error } = await makeQuery(from, from + PAGE_SIZE - 1);
    if (error) {
      console.error(`[admin/entities] ${label} failed`, error);
      throw error;
    }
    const page = (data ?? []) as T[];
    rows.push(...page);
    if (page.length < PAGE_SIZE) break;
  }
  return rows;
}

function addToIndex<T>(index: Map<string, T[]>, key: string, value: T) {
  const existing = index.get(key);
  if (existing) existing.push(value);
  else index.set(key, [value]);
}

type TagRow = {
  content_id: string | null;
  entity_id: string | null;
  dimension: string | null;
  value: string | null;
};

type ContentRow = {
  id: string;
  tags: Record<string, unknown> | null;
  ingested_at: string | null;
};

type SignalRow = { id: string; content_id: string | null };

function emptyStats(source: EntityStats["source"]): EntityStats {
  return { tagCounts: new Map(), signalCounts: new Map(), series: new Map(), source };
}

/**
 * Preferred path: the aggregate RPCs from migration 022.
 * Returns null when the functions are missing so the caller can fall back.
 */
async function loadStatsViaRpc(
  client: AnyClient,
  days = SERIES_DAYS
): Promise<EntityStats | null> {
  const counts = await client.rpc("admin_entity_counts");
  if (counts?.error) {
    if (isMissingFunction(counts.error)) return null;
    console.error("[admin/entities] admin_entity_counts() RPC failed", counts.error);
    throw counts.error;
  }

  const series = await client.rpc("admin_entity_tag_series", { days });
  if (series?.error) {
    if (isMissingFunction(series.error)) return null;
    console.error("[admin/entities] admin_entity_tag_series() RPC failed", series.error);
    throw series.error;
  }

  const stats = emptyStats("rpc");
  for (const row of (counts?.data ?? []) as {
    entity_id: string;
    tag_count: number | string;
    signal_count: number | string;
  }[]) {
    if (!row?.entity_id) continue;
    stats.tagCounts.set(row.entity_id, Number(row.tag_count) || 0);
    stats.signalCounts.set(row.entity_id, Number(row.signal_count) || 0);
  }

  for (const row of (series?.data ?? []) as {
    entity_id: string;
    day: string;
    tag_count: number | string;
  }[]) {
    if (!row?.entity_id || !row?.day) continue;
    const day = String(row.day).split("T")[0];
    let byDay = stats.series.get(row.entity_id);
    if (!byDay) {
      byDay = new Map();
      stats.series.set(row.entity_id, byDay);
    }
    byDay.set(day, (byDay.get(day) ?? 0) + (Number(row.tag_count) || 0));
  }
  return stats;
}

/**
 * Fallback path (migration 022 not applied): the same aggregation in JS, over
 * `.range()`-paged scans so the PostgREST row cap cannot truncate it.
 */
async function loadStatsByScanning(
  client: AnyClient,
  entities: { id: string; canonical_name: string }[],
  aliases: { entity_id: string; alias: string }[],
  days = SERIES_DAYS
): Promise<EntityStats> {
  const stats = emptyStats("fallback");

  // name (lowercased canonical name or alias) → entity ids
  const entitiesByName = new Map<string, string[]>();
  for (const entity of entities) {
    addToIndex(entitiesByName, entity.canonical_name.toLowerCase(), entity.id);
  }
  for (const alias of aliases) {
    if (!alias?.alias || !alias?.entity_id) continue;
    addToIndex(entitiesByName, alias.alias.toLowerCase(), alias.entity_id);
  }

  // entity id → tagged content ids (distinct by construction: it is a Set)
  const taggedContent = new Map<string, Set<string>>();
  const addPair = (entityId: string | null | undefined, contentId: string | null | undefined) => {
    if (!entityId || !contentId) return;
    const existing = taggedContent.get(entityId);
    if (existing) existing.add(contentId);
    else taggedContent.set(entityId, new Set([contentId]));
  };
  const addByName = (name: unknown, contentId: string | null | undefined) => {
    if (typeof name !== "string" || !contentId) return;
    for (const entityId of entitiesByName.get(name.toLowerCase()) ?? []) {
      addPair(entityId, contentId);
    }
  };

  const tagRows = await fetchAllRows<TagRow>("content_tags scan", (from, to) =>
    client
      .from("content_tags")
      .select("content_id, entity_id, dimension, value")
      .order("id", { ascending: true })
      .range(from, to)
  );
  for (const row of tagRows) {
    if (row.entity_id) {
      addPair(row.entity_id, row.content_id);
      continue;
    }
    if (String(row.dimension ?? "").toLowerCase() === "company") {
      addByName(row.value, row.content_id);
    }
  }

  const contentRows = await fetchAllRows<ContentRow>("content scan", (from, to) =>
    client
      .from("content")
      .select("id, tags, ingested_at")
      .order("id", { ascending: true })
      .range(from, to)
  );

  const ingestedAtByContent = new Map<string, string>();
  for (const row of contentRows) {
    if (!row?.id) continue;
    if (row.ingested_at) ingestedAtByContent.set(row.id, row.ingested_at);
    const company = row.tags?.company;
    if (!Array.isArray(company)) continue;
    for (const name of company) addByName(name, row.id);
  }

  for (const [entityId, contentIds] of taggedContent) {
    stats.tagCounts.set(entityId, contentIds.size);
  }

  const signalRows = await fetchAllRows<SignalRow>("signals scan", (from, to) =>
    client
      .from("signals")
      .select("id, content_id")
      .order("id", { ascending: true })
      .range(from, to)
  );

  const entitiesByContent = new Map<string, string[]>();
  for (const [entityId, contentIds] of taggedContent) {
    for (const contentId of contentIds) {
      addToIndex(entitiesByContent, contentId, entityId);
    }
  }

  const signalsByEntity = new Map<string, Set<string>>();
  for (const signal of signalRows) {
    if (!signal?.id || !signal.content_id) continue;
    for (const entityId of entitiesByContent.get(signal.content_id) ?? []) {
      const existing = signalsByEntity.get(entityId);
      if (existing) existing.add(signal.id);
      else signalsByEntity.set(entityId, new Set([signal.id]));
    }
  }
  for (const [entityId, signalIds] of signalsByEntity) {
    stats.signalCounts.set(entityId, signalIds.size);
  }

  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  for (const [entityId, contentIds] of taggedContent) {
    for (const contentId of contentIds) {
      const ingestedAt = ingestedAtByContent.get(contentId);
      if (!ingestedAt) continue;
      const timestamp = new Date(ingestedAt).getTime();
      if (!Number.isFinite(timestamp) || timestamp < cutoff) continue;
      const day = ingestedAt.split("T")[0];
      let byDay = stats.series.get(entityId);
      if (!byDay) {
        byDay = new Map();
        stats.series.set(entityId, byDay);
      }
      byDay.set(day, (byDay.get(day) ?? 0) + 1);
    }
  }

  return stats;
}

export async function GET(_req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const serviceClient = getServiceRoleClient();

  try {
    // 1. All entities.
    const { data: allEntities, error: entitiesError } = await serviceClient
      .from("entities")
      .select("id, canonical_name, entity_type, segment, ticker, is_public")
      .order("canonical_name", { ascending: true });

    if (entitiesError) {
      console.error("[admin/entities] entities fetch failed", entitiesError);
      throw entitiesError;
    }

    if (!allEntities || allEntities.length === 0) {
      return NextResponse.json({ entities: [], tagTimeSeries: [] });
    }

    const entityIds = allEntities
      .map((e) => e.id)
      .filter((id): id is string => !!id);

    // 2. Aliases — the real names (not just counts) so the admin UI can render
    //    the list in the expanded row, scoped to the known entities and paged so
    //    the PostgREST 1000-row cap cannot truncate the list or the count.
    const allAliases = await fetchAllRows<{ entity_id: string; alias: string }>(
      "entity_aliases scan",
      (from, to) =>
        serviceClient
          .from("entity_aliases")
          .select("entity_id, alias")
          .in("entity_id", entityIds)
          .order("id", { ascending: true })
          .range(from, to)
    );

    // Group aliases per entity, sorted case-insensitively for a stable
    // chip-list order in the UI.
    const aliasesByEntity: Record<string, string[]> = {};
    for (const row of allAliases) {
      if (!row?.entity_id || !row.alias) continue;
      (aliasesByEntity[row.entity_id] ||= []).push(row.alias);
    }
    Object.values(aliasesByEntity).forEach((list) =>
      list.sort((a, b) => a.toLowerCase().localeCompare(b.toLowerCase()))
    );

    // 3. Tag + signal counts (RPC first, paged scan as fallback).
    let stats = await loadStatsViaRpc(serviceClient, SERIES_DAYS);
    if (!stats) {
      console.warn(
        "[admin/entities] admin_entity_counts() RPC missing — falling back to paged scan. " +
          "Apply supabase/migrations/022_admin_entity_counts.sql to use the SQL aggregate."
      );
      stats = await loadStatsByScanning(serviceClient, allEntities, allAliases, SERIES_DAYS);
    }

    // 4. Enrich entities.
    const entities = allEntities.map((entity) => {
      const aliases = aliasesByEntity[entity.id] || [];
      return {
        id: entity.id,
        canonical_name: entity.canonical_name,
        entity_type: entity.entity_type,
        segment: entity.segment,
        ticker: entity.ticker,
        is_public: entity.is_public,
        aliases,
        alias_count: aliases.length,
        tag_count: stats.tagCounts.get(entity.id) ?? 0,
        signal_count: stats.signalCounts.get(entity.id) ?? 0,
      };
    });

    // 5. Time series for the 8 most-tagged entities.
    const topEntities = [...entities]
      .sort((a, b) => b.tag_count - a.tag_count)
      .slice(0, 8);

    const tagTimeSeries = topEntities.map((entity) => {
      const byDay = stats.series.get(entity.id) ?? new Map<string, number>();
      const data = Array.from(byDay.entries())
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([date, count]) => ({ date, count }));
      return { entity: entity.canonical_name, data };
    });

    return NextResponse.json({ entities, tagTimeSeries });
  } catch (error) {
    const msg = describeError(error);
    console.error("[admin/entities] stats failed:", msg, error);
    return NextResponse.json(
      { error: "Failed to fetch entities stats", detail: msg },
      { status: 500 }
    );
  }
}

/**
 * Create an entity from the admin resolution queue, for a company tag that
 * has no entity yet (e.g. "Disney"). Admin only.
 *
 * Body: { canonical_name, entity_type?, segment?, is_public?, ticker? }
 * Also saves the name as the entity's canonical alias, so future ingests
 * match it, and links existing unlinked company tags with that name.
 */
export async function POST(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const parsed = parseNewEntity(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const entity = parsed.value;

  const serviceClient = getServiceRoleClient();

  // An existing entity with the same name, ignoring case, is a conflict:
  // the admin should map the tag to it instead.
  const { data: existing, error: existingError } = await serviceClient
    .from("entities")
    .select("canonical_name")
    .ilike("canonical_name", escapeLike(entity.canonical_name));
  if (existingError) {
    console.error("[admin/entities] duplicate check failed", existingError);
    return NextResponse.json({ error: "Could not check for an existing entity" }, { status: 500 });
  }
  if (existing && existing.length > 0) {
    return NextResponse.json(
      { error: `An entity named "${existing[0].canonical_name}" already exists. Map the tag to it instead.` },
      { status: 409 }
    );
  }

  // The name must not already be an alias of another entity either, or the
  // new entity would compete with it for the same tags.
  const { data: aliasOwner, error: aliasCheckError } = await serviceClient
    .from("entity_aliases")
    .select("alias, entities!inner(canonical_name)")
    .ilike("alias", escapeLike(entity.canonical_name))
    .limit(1);
  if (aliasCheckError) {
    console.error("[admin/entities] alias check failed", aliasCheckError);
    return NextResponse.json({ error: "Could not check existing aliases" }, { status: 500 });
  }
  if (aliasOwner && aliasOwner.length > 0) {
    const owner = (aliasOwner[0] as unknown as { entities: { canonical_name: string } }).entities?.canonical_name;
    return NextResponse.json(
      { error: `"${entity.canonical_name}" is already an alias of ${owner ?? "another entity"}. Map the tag to it instead.` },
      { status: 409 }
    );
  }

  const { data: created, error: insertError } = await serviceClient
    .from("entities")
    .insert({ ...entity, exchange: null })
    .select("id, canonical_name")
    .single();
  if (insertError || !created) {
    if (insertError?.code === "23505") {
      return NextResponse.json({ error: `An entity named "${entity.canonical_name}" already exists` }, { status: 409 });
    }
    console.error("[admin/entities] insert failed", insertError);
    return NextResponse.json({ error: "Could not create the entity" }, { status: 500 });
  }

  // Canonical alias, so ingest's alias matching finds the new entity.
  let aliasNote: string | null = null;
  const { error: aliasError } = await serviceClient
    .from("entity_aliases")
    .insert({ entity_id: created.id, alias: created.canonical_name, alias_type: "canonical" });
  if (aliasError) {
    console.error("[admin/entities] canonical alias insert failed", aliasError);
    aliasNote =
      aliasError.code === "23505"
        ? `The alias "${created.canonical_name}" already belongs to another entity`
        : "The canonical alias could not be saved";
  }

  const { linked, error: linkError } = await linkCompanyTagsToEntity(
    serviceClient,
    created.id,
    created.canonical_name
  );
  if (linkError) console.error("[admin/entities] tag linking failed", linkError);

  return NextResponse.json(
    {
      ok: true,
      entity: created.canonical_name,
      linked,
      warning: aliasNote ?? (linkError ? "Entity created, but linking tags failed" : null),
    },
    { status: 201 }
  );
}

/**
 * Edit an existing entity's ticker, public flag or segment. Admin only.
 * Body: { id, ticker?, is_public?, segment? }. Other fields are ignored.
 */
export async function PATCH(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const parsed = parseEntityUpdate(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { id, changes } = parsed.value;

  const serviceClient = getServiceRoleClient();
  const { data, error } = await serviceClient
    .from("entities")
    .update(changes)
    .eq("id", id)
    .select("id, canonical_name, ticker, is_public, segment")
    .maybeSingle();
  if (error) {
    console.error("[admin/entities] update failed", error);
    return NextResponse.json({ error: "Could not update the entity" }, { status: 500 });
  }
  if (!data) return NextResponse.json({ error: "Entity not found" }, { status: 404 });
  return NextResponse.json({ ok: true, entity: data });
}

/**
 * Remove a wrong alias from an entity. Admin only.
 * Body: { entity_id, alias } (the alias text exactly as stored).
 *
 * The entity's own name (its canonical alias) can't be removed here. Company
 * tags this entity matched only through the removed alias are unlinked, so
 * they return to the resolution queue to be mapped correctly.
 */
export async function DELETE(req: NextRequest) {
  const auth = await requireAdmin();
  if (auth instanceof NextResponse) return auth;

  const parsed = parseAliasRemoval(await req.json().catch(() => null));
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const { entity_id, alias } = parsed.value;

  const serviceClient = getServiceRoleClient();

  const { data: entity, error: entityError } = await serviceClient
    .from("entities")
    .select("id, canonical_name")
    .eq("id", entity_id)
    .maybeSingle();
  if (entityError) {
    console.error("[admin/entities] alias removal lookup failed", entityError);
    return NextResponse.json({ error: "Could not load the entity" }, { status: 500 });
  }
  if (!entity) return NextResponse.json({ error: "Entity not found" }, { status: 404 });

  const { data: rows, error: aliasesError } = await serviceClient
    .from("entity_aliases")
    .select("id, alias, alias_type")
    .eq("entity_id", entity_id);
  if (aliasesError) {
    console.error("[admin/entities] alias removal lookup failed", aliasesError);
    return NextResponse.json({ error: "Could not load the aliases" }, { status: 500 });
  }
  const aliasRows = (rows || []) as Array<{ id: string; alias: string; alias_type: string | null }>;
  const target = aliasRows.find((r) => r.alias === alias);
  if (!target) return NextResponse.json({ error: "Alias not found on this entity" }, { status: 404 });
  if (target.alias_type === "canonical" || alias.toLowerCase() === entity.canonical_name.toLowerCase()) {
    return NextResponse.json({ error: "That is the entity's own name and can't be removed" }, { status: 400 });
  }

  // Unlink tags matched only through this alias first, so a failure leaves
  // everything as it was and the admin can retry. If another of the entity's
  // names still matches the same text (ignoring case), leave the tags linked.
  const stillMatches = aliasRows.some((r) => r.id !== target.id && r.alias.toLowerCase() === alias.toLowerCase());
  let unlinked = 0;
  if (!stillMatches) {
    const { data: cleared, error: unlinkError } = await serviceClient
      .from("content_tags")
      .update({ entity_id: null })
      .eq("entity_id", entity_id)
      .eq("dimension", "company")
      .ilike("value", escapeLike(alias))
      .select("id");
    if (unlinkError) {
      console.error("[admin/entities] tag unlink failed", unlinkError);
      return NextResponse.json({ error: "Could not unlink the alias's tags; nothing was removed" }, { status: 500 });
    }
    unlinked = (cleared || []).length;
  }

  const { error: deleteError } = await serviceClient.from("entity_aliases").delete().eq("id", target.id);
  if (deleteError) {
    console.error("[admin/entities] alias delete failed", deleteError);
    return NextResponse.json(
      { error: "Tags were unlinked, but the alias could not be removed. Try again." },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true, unlinked, warning: null });
}
