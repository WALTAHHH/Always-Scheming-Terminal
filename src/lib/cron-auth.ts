import { timingSafeEqual } from "crypto";

/**
 * Shared-secret check for scheduled and server-to-server calls.
 *
 * Vercel sends `Authorization: Bearer <CRON_SECRET>` on cron invocations when
 * the CRON_SECRET environment variable is set on the project. Request headers
 * such as `x-vercel-cron` can be set by any caller and are never trusted.
 *
 * Fails closed: when CRON_SECRET is not configured, nothing is authorized.
 */
export function hasValidCronSecret(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;

  const header = req.headers.get("authorization");
  if (!header) return false;

  const expected = Buffer.from(`Bearer ${secret}`);
  const actual = Buffer.from(header);
  if (expected.length !== actual.length) return false;
  return timingSafeEqual(expected, actual);
}

/**
 * Headers for a route calling itself (or a sibling) server-side, e.g. to chain
 * the next batch. Empty when CRON_SECRET is unset, so the call is rejected by
 * the receiving route rather than silently trusted.
 */
export function cronAuthHeaders(): Record<string, string> {
  const secret = process.env.CRON_SECRET;
  return secret ? { Authorization: `Bearer ${secret}` } : {};
}
