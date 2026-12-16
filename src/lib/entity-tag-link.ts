/**
 * Link stored company tags to an entity.
 *
 * Company tags are matched to entities when an item is ingested. Tags written
 * before an alias existed, or whose case differs from the alias ("CAPCOM" vs
 * "Capcom"), stay unlinked until something re-runs the match. This does that
 * for one entity: every unlinked company tag whose value equals one of the
 * entity's names, ignoring case, gets the entity's id.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

/** Escape LIKE wildcards so `ilike` compares the whole value literally. */
export function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Distinct, trimmed, non-empty names, compared without case. */
export function uniqueNames(names: Array<string | null | undefined>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of names) {
    const name = (raw ?? "").trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out;
}

/**
 * Set `entity_id` on unlinked company tags that match any of the entity's
 * names (its canonical name and all of its aliases). Returns how many tag
 * rows were linked. Tags already linked to an entity are left alone.
 */
export async function linkCompanyTagsToEntity(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  supabase: SupabaseClient<any, any, any>,
  entityId: string,
  canonicalName: string
): Promise<{ linked: number; error?: string }> {
  const { data: aliasRows, error: aliasError } = await supabase
    .from("entity_aliases")
    .select("alias")
    .eq("entity_id", entityId);
  if (aliasError) return { linked: 0, error: aliasError.message };

  const names = uniqueNames([
    canonicalName,
    ...((aliasRows || []) as Array<{ alias: string }>).map((r) => r.alias),
  ]);

  let linked = 0;
  for (const name of names) {
    const { data, error } = await supabase
      .from("content_tags")
      .update({ entity_id: entityId })
      .eq("dimension", "company")
      .ilike("value", escapeLike(name))
      .is("entity_id", null)
      .select("id");
    if (error) return { linked, error: error.message };
    linked += (data || []).length;
  }
  return { linked };
}

/**
 * Company tag values on an item that need entity resolution: the existing
 * tags plus any the AI tagger added, without duplicates.
 */
export function companyTagsToResolve(
  existing: string[] | null | undefined,
  aiAdded: string[] | null | undefined
): string[] {
  return [...new Set([...(existing || []), ...(aiAdded || [])])];
}
