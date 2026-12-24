import type { ParamResult } from "./api-params";
import { KNOWN_THEMES } from "./tagger";

/**
 * Paging and filters for GET /api/v1/items.
 *
 * Items are ordered by published_at, newest first, then by id, so rows that
 * share a timestamp still have a fixed order. The cursor carries both values
 * of the last row on a page, so the next page starts right after it and no
 * row with the same timestamp is skipped.
 */

/** Query parameters /items accepts. Anything else is a 400. */
export const ITEMS_PARAMS = [
  "source_id",
  "signal_type",
  "date_from",
  "date_to",
  "limit",
  "cursor",
  "min_importance",
  "theme",
] as const;

/** A 400 message for the first parameter /items does not accept, or null. */
export function unknownItemsParam(params: URLSearchParams): string | null {
  for (const name of params.keys()) {
    if ((ITEMS_PARAMS as readonly string[]).includes(name)) continue;
    const hint =
      name === "offset" || name === "page"
        ? " Page with cursor: pass the next_cursor value from the previous page."
        : "";
    return `Unknown query parameter "${name}".${hint} Accepted: ${ITEMS_PARAMS.join(", ")}`;
  }
  return null;
}

export interface ItemsCursor {
  /** published_at of the last row, or null when that row has none. */
  publishedAt: string | null;
  id: string;
}

export function encodeItemsCursor(c: ItemsCursor): string {
  return Buffer.from(JSON.stringify({ p: c.publishedAt, i: c.id }), "utf8").toString("base64url");
}

const ISO_PREFIX = /^\d{4}-\d{2}-\d{2}/;

/**
 * Reads a cursor. Accepts the compound cursor this route returns, and the
 * bare published_at timestamp it returned before Dec 2026 (paged the old,
 * strict way, so ties at that timestamp can still be skipped).
 */
export function parseItemsCursor(
  raw: string | null
): ParamResult<ItemsCursor | { legacyPublishedAt: string } | null> {
  if (raw === null || raw === "") return { ok: true, value: null };
  if (ISO_PREFIX.test(raw) && !Number.isNaN(Date.parse(raw))) {
    return { ok: true, value: { legacyPublishedAt: raw } };
  }
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8"));
    const p = parsed?.p;
    const i = parsed?.i;
    if (typeof i === "string" && i && (p === null || (typeof p === "string" && !Number.isNaN(Date.parse(p))))) {
      return { ok: true, value: { publishedAt: p, id: i } };
    }
  } catch {
    // fall through
  }
  return { ok: false, error: "cursor is not valid. Pass the next_cursor value from the previous page unchanged." };
}

/** PostgREST quotes a value that holds reserved characters in a logic tree. */
function q(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/**
 * The PostgREST `or` filter for "rows after this cursor" in the order
 * published_at desc (nulls last), id desc.
 */
export function itemsCursorFilter(c: ItemsCursor): string {
  if (c.publishedAt === null) {
    // Past the dated rows: only undated rows with a smaller id are left.
    return `and(published_at.is.null,id.lt.${q(c.id)})`;
  }
  return [
    `published_at.lt.${q(c.publishedAt)}`,
    `and(published_at.eq.${q(c.publishedAt)},id.lt.${q(c.id)})`,
    "published_at.is.null",
  ].join(",");
}

/** Minimum importance score: missing means no filter; otherwise a number from 0 to 1. */
export function parseMinImportance(raw: string | null): ParamResult<number | null> {
  if (raw === null || raw === "") return { ok: true, value: null };
  const n = Number(raw);
  if (!/^\d*\.?\d+$/.test(raw) || !Number.isFinite(n) || n < 0 || n > 1) {
    return { ok: false, error: `min_importance must be a number from 0 to 1; got "${raw}"` };
  }
  return { ok: true, value: n };
}

/**
 * Theme filter: missing means no filter; unknown values are an error that
 * lists the known ones. `extra` is the themes an admin added (decision 030).
 */
export function parseTheme(raw: string | null, extra: readonly string[] = []): ParamResult<string | null> {
  if (raw === null || raw === "") return { ok: true, value: null };
  const theme = raw.trim().toLowerCase();
  const known = [...KNOWN_THEMES, ...extra.filter((t) => !KNOWN_THEMES.includes(t))];
  if (!known.includes(theme)) {
    return { ok: false, error: `Unknown theme "${raw}". Use one of: ${known.join(", ")}` };
  }
  return { ok: true, value: theme };
}
