/**
 * What each plan's API keys and connected apps may do (decision 049). The API
 * enforces these numbers and the plans page prints them.
 */
import { SELF_SERVE_RATE_LIMIT_RPM } from "./api-keys";

export type PlanId = "free" | "pro" | "api";

export interface PlanLimits {
  /** For each key, and for all of an account's connected apps together. */
  requestsPerMinute: number;
  /** For the account, per UTC day. Null: no cap. */
  requestsPerDay: number | null;
  /** For the account, per UTC day. */
  briefsPerDay: number;
  /** Agents read only the last RECENT_DAYS days. */
  recentOnly: boolean;
  /** Agents may use the account's saved filters. */
  savedFilters: boolean;
}

export const PLAN_LIMITS: Record<PlanId, PlanLimits> = {
  free: { requestsPerMinute: 20, requestsPerDay: 100, briefsPerDay: 3, recentOnly: true, savedFilters: false },
  pro: { requestsPerMinute: SELF_SERVE_RATE_LIMIT_RPM, requestsPerDay: null, briefsPerDay: 50, recentOnly: false, savedFilters: true },
  api: { requestsPerMinute: 300, requestsPerDay: null, briefsPerDay: 250, recentOnly: false, savedFilters: true },
};

/**
 * Off: Free accounts keep Pro's limits, as they had before plans set limits.
 * On: they get Free's. That cuts what people have today, so it needs Matt's yes.
 */
export const FREE_LIMITS_ON: boolean = false;
