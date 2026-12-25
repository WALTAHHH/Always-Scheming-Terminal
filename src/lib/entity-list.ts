/**
 * The company list behind the MCP ast_get_entities tool. A filter that matches
 * nothing is an error that lists the real values: an empty list reads as "AST
 * tracks no such companies".
 */
import { escapeIlike } from "./company-lookup";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = { from: (table: string) => any };

const FIELDS = "id, canonical_name, entity_type, ticker, exchange, segment, market_cap_b, market_cap_as_of, is_public";

export type EntityList = { ok: true; rows: Array<Record<string, unknown>> } | { ok: false; error: string };

export async function listEntities(
  client: AnyClient,
  { limit, entityType, segment }: { limit: number; entityType?: string; segment?: string }
): Promise<EntityList> {
  let q = client.from("entities").select(FIELDS).order("canonical_name", { ascending: true }).limit(limit);
  if (entityType) q = q.eq("entity_type", entityType);
  if (segment) q = q.ilike("segment", `%${escapeIlike(segment.trim())}%`);
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  if (data?.length || (!entityType && !segment)) return { ok: true, rows: data ?? [] };

  const { data: all, error: allError } = await client.from("entities").select("entity_type, segment");
  if (allError) throw new Error(allError.message);
  const values = (key: string) =>
    [...new Set(((all ?? []) as Array<Record<string, string | null>>).map((r) => r[key]).filter(Boolean))].sort().join("; ");
  const asked = [entityType && `entity_type "${entityType}"`, segment && `segment "${segment}"`].filter(Boolean).join(" and ");
  return {
    ok: false,
    error: `No tracked company matches ${asked}. Entity types: ${values("entity_type")}. Segments: ${values("segment")}.`,
  };
}
