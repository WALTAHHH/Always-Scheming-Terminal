/**
 * Find one tracked company from what an agent is likely to type: its name,
 * an alias ("EA", "Take-Two") or its ticker ("TTWO"). Used by the MCP tools and
 * the REST `company` filters.
 */
import type { RawSignalRow } from "./signals-api";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyClient = { from: (table: string) => any };

export const COMPANY_FIELDS =
  "id, canonical_name, entity_type, ticker, exchange, is_public, description, ir_url, segment, market_cap_b, market_cap_as_of, entity_aliases(alias)";

export interface CompanyRow {
  id: string;
  canonical_name: string;
  entity_type: string | null;
  ticker: string | null;
  exchange: string | null;
  is_public: boolean | null;
  description: string | null;
  ir_url: string | null;
  segment: string | null;
  market_cap_b: number | null;
  /** When market_cap_b was read; null when there is no value. */
  market_cap_as_of: string | null;
  entity_aliases?: Array<{ alias: string }> | null;
}

/** ilike treats % and _ as wildcards; escape them so a lookup is an exact, case-insensitive match. */
export function escapeIlike(s: string): string {
  return s.replace(/[\\%_]/g, (c) => `\\${c}`);
}

/** Exact match on name, then alias, then ticker, all ignoring case. Null when nothing matches. */
export async function resolveCompany(client: AnyClient, raw: string): Promise<CompanyRow | null> {
  const q = raw.trim();
  if (!q) return null;
  const pattern = escapeIlike(q);

  const { data: byName } = await client.from("entities").select(COMPANY_FIELDS).ilike("canonical_name", pattern).limit(1);
  if (byName?.[0]) return byName[0] as CompanyRow;

  const { data: byAlias } = await client
    .from("entity_aliases")
    .select(`entity_id, entities(${COMPANY_FIELDS})`)
    .ilike("alias", pattern)
    .limit(1);
  const aliasEntity = byAlias?.[0]?.entities;
  if (aliasEntity) return (Array.isArray(aliasEntity) ? aliasEntity[0] : aliasEntity) as CompanyRow;

  const { data: byTicker } = await client.from("entities").select(COMPANY_FIELDS).eq("ticker", q.toUpperCase()).limit(1);
  if (byTicker?.[0]) return byTicker[0] as CompanyRow;

  return null;
}

/** Signal rows whose story is tagged with this entity (by id, so "EA" never matches "Sea"). */
export function rowsTaggedWith(rows: RawSignalRow[], entityId: string): RawSignalRow[] {
  return rows.filter((r) => (r.content?.content_tags ?? []).some((t) => t.dimension === "company" && t.entity_id === entityId));
}

/** The REST version of companyNotFound; the alias list needs no key. */
export function unknownCompanyParam(name: string): string {
  return `No tracked company matches company "${name}". GET /api/v1/entity-aliases lists every name AST knows (no key needed).`;
}

export function companyNotFound(name: string): string {
  return `No tracked company matches "${name}". Call ast_get_entities to list the companies AST tracks, then retry with a name or ticker from that list.`;
}
