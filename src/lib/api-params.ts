import { SIGNAL_TYPES } from "./signal-prompt";

/**
 * Query-parameter checks shared by the public REST routes. A caller that is an
 * agent cannot see that a typo was ignored, so a bad value gets a 400 that
 * names the parameter and the values it accepts, instead of an empty or
 * unfiltered 200.
 */

export type ParamResult<T> = { ok: true; value: T } | { ok: false; error: string };

/** Page size: missing means `fallback`; values above `max` are capped; anything else that is not a whole number of at least 1 is an error. */
export function parseLimit(raw: string | null, fallback: number, max: number): ParamResult<number> {
  if (raw === null || raw === "") return { ok: true, value: fallback };
  if (!/^\d+$/.test(raw) || Number(raw) < 1) {
    return { ok: false, error: `limit must be a whole number from 1 to ${max}; got "${raw}"` };
  }
  return { ok: true, value: Math.min(Number(raw), max) };
}

/** Signal type filter: missing means no filter; unknown values are an error that lists the known ones. */
export function parseSignalType(raw: string | null): ParamResult<string | null> {
  if (raw === null || raw === "") return { ok: true, value: null };
  if (!(SIGNAL_TYPES as readonly string[]).includes(raw)) {
    return { ok: false, error: `Unknown signal_type "${raw}". Use one of: ${SIGNAL_TYPES.join(", ")}` };
  }
  return { ok: true, value: raw };
}

/**
 * The 400 message for the first name a route does not accept, or null. An
 * ignored name returns an unfiltered answer that looks like a filtered one.
 */
export function unknownParam(
  names: Iterable<string>,
  accepted: readonly string[],
  hints: Record<string, string> = {}
): string | null {
  for (const name of names) {
    if (accepted.includes(name)) continue;
    return `Unknown parameter "${name}".${hints[name] ? ` ${hints[name]}` : ""} Accepted: ${accepted.join(", ")}`;
  }
  return null;
}

/** A score filter: missing means no filter; otherwise a number from 0 to 1. */
export function parseScore(name: string, raw: string | null): ParamResult<number | null> {
  if (raw === null || raw === "") return { ok: true, value: null };
  const n = Number(raw);
  if (!/^(\d+\.?\d*|\.\d+)$/.test(raw) || n > 1) {
    return { ok: false, error: `${name} must be a number from 0 to 1; got "${raw}"` };
  }
  return { ok: true, value: n };
}

/** Starts with a year, month and day that exist. Date.parse alone also reads "week 5" and February 30. */
export function isIsoDate(raw: string): boolean {
  const day = /^\d{4}-\d{2}-\d{2}/.exec(raw)?.[0];
  if (!day || Number.isNaN(Date.parse(raw))) return false;
  const midnight = Date.parse(`${day}T00:00:00Z`);
  return !Number.isNaN(midnight) && new Date(midnight).toISOString().startsWith(day);
}

/** An ISO date or timestamp, e.g. 2026-12-01. Missing means no bound; anything else is an error. */
export function parseIsoDate(name: string, raw: string | null): ParamResult<string | null> {
  if (raw === null || raw === "") return { ok: true, value: null };
  if (!isIsoDate(raw)) {
    return { ok: false, error: `${name} must be an ISO date, e.g. 2026-12-01; got "${raw}"` };
  }
  return { ok: true, value: raw };
}
