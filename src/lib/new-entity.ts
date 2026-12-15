/**
 * Validation for creating an entity from the admin resolution queue.
 * Kept separate from the route so it can be tested without Supabase.
 */
import { SEGMENTS } from "./segments";
import { isValidUuid } from "./entity-validation";

export const ENTITY_TYPES = ["company", "person", "game", "event", "org"] as const;
export type EntityType = (typeof ENTITY_TYPES)[number];

/** `entities.segment` values the app knows about. */
export const ENTITY_SEGMENTS: readonly string[] = SEGMENTS.map((s) => s.entitySegment);

export interface NewEntity {
  canonical_name: string;
  entity_type: EntityType;
  segment: string | null;
  is_public: boolean;
  ticker: string | null;
}

/** Parse a request body into a new entity, or return the reason it is invalid. */
export function parseNewEntity(body: unknown): { ok: true; value: NewEntity } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Body must be a JSON object" };
  const b = body as Record<string, unknown>;

  const name = typeof b.canonical_name === "string" ? b.canonical_name.trim().replace(/\s+/g, " ") : "";
  if (!name) return { ok: false, error: "Name is required" };
  if (name.length > 120) return { ok: false, error: "Name must be 120 characters or fewer" };
  // PostgREST reads "*" in like patterns as a wildcard.
  if (name.includes("*")) return { ok: false, error: "Name can't contain *" };

  const type = b.entity_type === undefined || b.entity_type === "" ? "company" : b.entity_type;
  if (typeof type !== "string" || !(ENTITY_TYPES as readonly string[]).includes(type)) {
    return { ok: false, error: `Type must be one of: ${ENTITY_TYPES.join(", ")}` };
  }

  let segment: string | null = null;
  if (b.segment !== undefined && b.segment !== null && b.segment !== "") {
    if (typeof b.segment !== "string" || !ENTITY_SEGMENTS.includes(b.segment)) {
      return { ok: false, error: "Unknown segment" };
    }
    segment = b.segment;
  }

  const is_public = b.is_public === true;
  const t = parseTicker(b.ticker);
  if (!t.ok) return t;
  const ticker = t.value;

  return { ok: true, value: { canonical_name: name, entity_type: type as EntityType, segment, is_public, ticker } };
}

/** A Yahoo-style ticker ("DIS", "9697.T"), upper-cased; blank means none. */
function parseTicker(raw: unknown): { ok: true; value: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: null };
  if (typeof raw !== "string") return { ok: false, error: "Ticker must be text" };
  const ticker = raw.trim().toUpperCase();
  if (!ticker) return { ok: true, value: null };
  if (ticker.length > 16 || !/^[A-Z0-9.\-]+$/.test(ticker)) {
    return { ok: false, error: "Ticker may only use letters, digits, dots and dashes" };
  }
  return { ok: true, value: ticker };
}

export interface EntityUpdate {
  id: string;
  changes: { ticker?: string | null; is_public?: boolean; segment?: string | null };
}

/**
 * Parse an admin edit of an existing entity. Only the ticker, the public flag
 * and the segment can change; any other field in the body is ignored.
 */
export function parseEntityUpdate(body: unknown): { ok: true; value: EntityUpdate } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Body must be a JSON object" };
  const b = body as Record<string, unknown>;
  if (!isValidUuid(b.id)) return { ok: false, error: "A valid entity id is required" };

  const changes: EntityUpdate["changes"] = {};
  if ("ticker" in b) {
    const t = parseTicker(b.ticker);
    if (!t.ok) return t;
    changes.ticker = t.value;
  }
  if ("is_public" in b) {
    if (typeof b.is_public !== "boolean") return { ok: false, error: "is_public must be true or false" };
    changes.is_public = b.is_public;
  }
  if ("segment" in b) {
    if (b.segment === null || b.segment === "") changes.segment = null;
    else if (typeof b.segment === "string" && ENTITY_SEGMENTS.includes(b.segment)) changes.segment = b.segment;
    else return { ok: false, error: "Unknown segment" };
  }
  if (Object.keys(changes).length === 0) return { ok: false, error: "Nothing to change" };
  // A private company has no ticker; a ticker only goes with is_public: true.
  if (changes.is_public === false) changes.ticker = null;
  else if (changes.ticker && changes.is_public !== true) {
    return { ok: false, error: "Send is_public: true with a ticker" };
  }
  return { ok: true, value: { id: b.id, changes } };
}

/** Parse a request to remove one alias from an entity. */
export function parseAliasRemoval(body: unknown): { ok: true; value: { entity_id: string; alias: string } } | { ok: false; error: string } {
  if (!body || typeof body !== "object") return { ok: false, error: "Body must be a JSON object" };
  const b = body as Record<string, unknown>;
  if (!isValidUuid(b.entity_id)) return { ok: false, error: "A valid entity id is required" };
  if (typeof b.alias !== "string" || !b.alias.trim()) return { ok: false, error: "Alias is required" };
  return { ok: true, value: { entity_id: b.entity_id, alias: b.alias } };
}
