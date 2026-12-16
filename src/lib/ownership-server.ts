/**
 * Server-side loading of entity_ownership (migration 033). Takes whichever
 * service-role client the route already has.
 */

import {
  ownershipFromParent,
  splitOwnership,
  type EntityOwnership,
  type OwnershipRow,
} from "@/lib/ownership";

// Minimal shape of the Supabase query builder we use, so typed and untyped
// clients both fit.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = { from: (table: string) => any };

/** True for the errors PostgREST gives when entity_ownership doesn't exist yet. */
export function isMissingOwnershipTable(error: { code?: string } | null | undefined): boolean {
  return !!error && (error.code === "42P01" || error.code === "PGRST205");
}

export interface LoadedOwnership extends EntityOwnership {
  /** False until migration 033 has been run; owners then come from parent_id. */
  available: boolean;
  /** True when the ownership query failed for another reason; lists fall back to parent_id. */
  failed: boolean;
}

export async function loadOwnership(
  client: AnyClient,
  entityId: string,
  parentId: string | null = null
): Promise<LoadedOwnership> {
  const { data, error } = await client
    .from("entity_ownership")
    .select("id, owner_id, owned_id, role, stake_pct, since, until, source_url")
    .or(`owned_id.eq.${entityId},owner_id.eq.${entityId}`);

  if (error) {
    if (!isMissingOwnershipTable(error)) console.error("[ownership] load failed", error);
    let parent: { id: string; canonical_name: string } | null = null;
    if (parentId) {
      const { data: p } = await client.from("entities").select("id, canonical_name").eq("id", parentId).maybeSingle();
      parent = p ?? null;
    }
    const missing = isMissingOwnershipTable(error);
    return { ...ownershipFromParent(parent), available: !missing, failed: !missing };
  }

  const rows = (data ?? []) as OwnershipRow[];
  const otherIds = [...new Set(rows.map((r) => (r.owned_id === entityId ? r.owner_id : r.owned_id)))];
  const names = new Map<string, string>();
  if (otherIds.length > 0) {
    const { data: ents, error: namesError } = await client
      .from("entities")
      .select("id, canonical_name")
      .in("id", otherIds);
    if (namesError) console.error("[ownership] name lookup failed", namesError);
    for (const e of (ents ?? []) as Array<{ id: string; canonical_name: string }>) names.set(e.id, e.canonical_name);
  }
  return { ...splitOwnership(entityId, rows, names), available: true, failed: false };
}
