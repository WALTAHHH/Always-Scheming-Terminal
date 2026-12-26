/**
 * Request limits for the public API and MCP server (decision 020).
 *
 * Counts live in Postgres (`count_api_use`, migration 038) because each
 * server instance has its own memory. If that call fails, an in-memory count
 * per instance stands in, so a database fault neither locks callers out nor
 * removes the limit.
 */
import { createHmac } from "crypto";
import { NextResponse } from "next/server";
import { userIdFromKeyOwner } from "./api-keys";
import { RECENT_DAYS } from "./api-keys-shared";
import { FREE_LIMITS_ON, PLAN_LIMITS, type PlanLimits } from "./plan-limits";
import { getClientIP, rateLimit } from "./rate-limit";
import { createServerClient } from "./supabase";

/** Requests a minute for one visitor with no key or with the shared demo key. */
export const VISITOR_REQUESTS_PER_MINUTE = 20;
/** Briefs a day (UTC) for one account on Pro, across all its keys. Other plans: PLAN_LIMITS. */
export const BRIEFS_PER_DAY = PLAN_LIMITS.pro.briefsPerDay;

const MINUTE = 60;
const DAY = 24 * 60 * 60;

/** What lifts the recent-only limit: any key of your own, until Free accounts have it too. */
const LIFTS_LIMIT = FREE_LIMITS_ON ? "a key from a Pro account" : "your own API key";

export const RECENT_ONLY_NOTICE = `Limited to the last ${RECENT_DAYS} days. Use ${LIFTS_LIMIT} for older stories and signals.`;

/** The notice, with how many older stories match when that is known. `atLeast`: more may exist than were read. */
export function recentOnlyNotice(hidden: number, atLeast = false): string {
  if (hidden < 1) return RECENT_ONLY_NOTICE;
  const count = `${atLeast ? "At least " : ""}${hidden} older ${hidden === 1 ? "one matches" : "ones match"}`;
  return `Limited to the last ${RECENT_DAYS} days. ${count} too: use ${LIFTS_LIMIT} to read ${hidden === 1 ? "it" : "them"}.`;
}

export type LimitResult = { ok: true } | { ok: false; retryAfter: number };

/** Count one call against `bucket` and say whether it is within `limit` for the window. */
async function countUse(bucket: string, windowSeconds: number, limit: number): Promise<LimitResult> {
  try {
    // The generated types do not know the function.
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (createServerClient() as any).rpc("count_api_use", {
      p_bucket: bucket,
      p_window_seconds: windowSeconds,
      p_limit: limit,
    });
    if (error) throw new Error(error.message);
    const row = data?.[0];
    if (typeof row?.allowed !== "boolean") throw new Error("count_api_use returned no row");
    return row.allowed ? { ok: true } : { ok: false, retryAfter: secondsUntil(Date.parse(row.reset_at)) };
  } catch (e) {
    console.error("[api-limits] counting in memory instead:", e instanceof Error ? e.message : e);
    const local = rateLimit(bucket, { windowMs: windowSeconds * 1000, maxRequests: limit });
    return local.success ? { ok: true } : { ok: false, retryAfter: secondsUntil(local.resetTime) };
  }
}

function secondsUntil(time: number): number {
  return Math.max(1, Math.ceil((time - Date.now()) / 1000));
}

/** One key's own requests a minute. */
export function countKeyRequest(keyId: string, perMinute: number): Promise<LimitResult> {
  return countUse(`key:${keyId}`, MINUTE, perMinute);
}

/** An account's requests in a UTC day, across its keys and connected apps. */
export function countAccountDay(userId: string, perDay: number): Promise<LimitResult> {
  return countUse(`day:${userId}`, DAY, perDay);
}

/**
 * A caller with no key or the demo key, counted by address, so one visitor
 * cannot use up the shared demo key for everyone. The address is hashed with
 * a server secret before it is stored.
 */
export function countVisitorRequest(request: Request): Promise<LimitResult> {
  const visitor = createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "")
    .update(getClientIP(request))
    .digest("hex")
    .slice(0, 32);
  return countUse(`visitor:${visitor}`, MINUTE, VISITOR_REQUESTS_PER_MINUTE);
}

/**
 * Briefs cost a model call. Counted by account, so a new key does not reset
 * the day; a key an admin made has no account and counts by itself.
 */
export function countBrief(key: { keyId: string; owner: string; limits: Pick<PlanLimits, "briefsPerDay"> }): Promise<LimitResult> {
  return countUse(`brief:${userIdFromKeyOwner(key.owner) ?? key.keyId}`, DAY, key.limits.briefsPerDay);
}

export function briefLimitError(limits: Pick<PlanLimits, "briefsPerDay">): string {
  return `This account has used its ${limits.briefsPerDay} briefs for today. The count resets at 00:00 UTC. News items and signals still work.`;
}

export const SAVED_FILTERS_ERROR = "Agents can use saved filters from a Pro account. In the feed they work on every plan.";

export function tooManyRequests(error: string, retryAfter: number): NextResponse {
  return NextResponse.json({ error }, { status: 429, headers: { "Retry-After": String(retryAfter) } });
}

/** The oldest publish date a caller held to recent stories may read. */
export function recentCutoff(now: Date = new Date()): string {
  return new Date(now.getTime() - RECENT_DAYS * DAY * 1000).toISOString();
}

/** The caller's own start date when it is inside the window, else the cutoff. */
export function recentStart(requested: string | null | undefined, now: Date = new Date()): string {
  const cutoff = recentCutoff(now);
  const asked = requested ? Date.parse(requested) : NaN;
  // Sent on as the date read here: Postgres reads some text differently.
  return asked > Date.parse(cutoff) ? new Date(asked).toISOString() : cutoff;
}

/**
 * The part of what a caller asked for that the recent-only limit hides: from
 * their own start date (null when they gave none) up to the cutoff. Null when
 * they asked for recent stories only, so nothing is hidden.
 */
export function hiddenRange(requested: string | null | undefined, now: Date = new Date()): { from: string | null; before: string } | null {
  const before = recentCutoff(now);
  const asked = requested ? Date.parse(requested) : NaN;
  if (Number.isNaN(asked)) return { from: null, before };
  return asked < Date.parse(before) ? { from: new Date(asked).toISOString(), before } : null;
}
