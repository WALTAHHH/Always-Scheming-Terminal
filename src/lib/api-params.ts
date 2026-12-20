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

/** An ISO date or timestamp, e.g. 2026-12-01. Missing means no bound; anything Date cannot read is an error. */
export function parseIsoDate(name: string, raw: string | null): ParamResult<string | null> {
  if (raw === null || raw === "") return { ok: true, value: null };
  if (Number.isNaN(Date.parse(raw))) {
    return { ok: false, error: `${name} must be an ISO date, e.g. 2026-12-01; got "${raw}"` };
  }
  return { ok: true, value: raw };
}
