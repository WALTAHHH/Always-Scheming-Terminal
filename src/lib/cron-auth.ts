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

/**
 * Batch routes chain the next batch by calling themselves. Two guards keep a
 * trigger bounded:
 *   - a batch only chains when it made progress (otherwise a queue whose head
 *     can never be processed would re-invoke itself forever), and
 *   - one trigger runs at most MAX_CHAINED_BATCHES batches in total.
 * The depth travels in a header and is only read on requests that already
 * passed the secret check.
 */
export const MAX_CHAINED_BATCHES = 3;
export const CHAIN_DEPTH_HEADER = "x-chain-depth";

/** Depth of this batch within its trigger: 0 for the first, 1 for the next... */
export function chainDepth(req: Request): number {
  const raw = Number.parseInt(req.headers.get(CHAIN_DEPTH_HEADER) ?? "0", 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/** Should a batch at `depth` that processed `progressed` items chain another? */
export function shouldChain(depth: number, progressed: number, remaining: number | null): boolean {
  return progressed > 0 && !!remaining && remaining > 0 && depth + 1 < MAX_CHAINED_BATCHES;
}

/** Headers for the chained call: the secret plus the next depth. */
export function chainHeaders(depth: number): Record<string, string> {
  return { ...cronAuthHeaders(), [CHAIN_DEPTH_HEADER]: String(depth + 1) };
}
