/**
 * Validation for creating an entity from the admin resolution queue.
 * Kept separate from the route so it can be tested without Supabase.
 */
import { SEGMENTS } from "./segments";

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
  let ticker: string | null = null;
  if (typeof b.ticker === "string" && b.ticker.trim()) {
    ticker = b.ticker.trim().toUpperCase();
    if (ticker.length > 16 || !/^[A-Z0-9.\-]+$/.test(ticker)) {
      return { ok: false, error: "Ticker may only use letters, digits, dots and dashes" };
    }
  }

  return { ok: true, value: { canonical_name: name, entity_type: type as EntityType, segment, is_public, ticker } };
}
