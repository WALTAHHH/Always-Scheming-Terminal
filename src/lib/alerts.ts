/**
 * Watchlist alert fan-out (spec `docs/specs/watchlists-alerts.md` §3).
 *
 * When the extract-signals cron inserts new `signals` rows, every user whose
 * watchlist covers an entity linked to that signal — and whose per-user
 * `watchlist_min_score` threshold the signal clears — gets one `alert_events`
 * row. That row is the in-app unread badge source and the input to the weekly
 * email digest.
 *
 * Idempotency / dedup is deliberately layered:
 *
 *   1. In-memory (`buildAlertCandidates`): one alert per `(user_id, signal_id)`
 *      even if a user watches two entities named in the same article. This is
 *      the TypeScript equivalent of the spec's `SELECT DISTINCT ON (user_id, id)`.
 *   2. Database (`fanOutAlerts` → `ON CONFLICT (user_id, signal_id) DO NOTHING`):
 *      the `alert_events` UNIQUE constraint makes re-runs (the cron self-chains)
 *      safe no-ops.
 *
 * The alert score source is `signals.investment_relevance_score` (Matt's
 * decision Q1); the default threshold is {@link DEFAULT_WATCHLIST_MIN_SCORE}
 * (0.65 since the rubric-v2 rescale, decision 010; was 0.75).
 */

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import {
  buildDigestUnsubHeaders,
  buildDigestUnsubUrl,
  digestRelevance,
  generateDigestUnsubToken,
  getDigestFooterAddress,
  getEmailConfig,
  getSiteUrl,
  renderDigestHtml,
  renderDigestSubject,
  renderDigestText,
  sendEmail,
  type DigestAlert,
} from "./email";
import { SEGMENTS, displayIdForEntitySegment, entitySegmentsForUser } from "./segments";

/** Default `user_preferences.watchlist_min_score` when a user has no prefs row. */
export const DEFAULT_WATCHLIST_MIN_SCORE = 0.65;

/**
 * Default cap on the number of **segment-sourced** candidates per user
 * (audit t_6a6d2a53 §5c). Watchlist-sourced candidates are never capped: they
 * are an explicit opt-in and preserve the pre-segments behaviour. A user who
 * selects three large segments could otherwise pull 40+ items into one digest;
 * `10` keeps the email (and the in-app alert feed) digestible. `0`, a negative
 * value or a non-finite value disables the cap (same convention as
 * {@link DEFAULT_DIGEST_MAX_USERS}).
 */
export const DEFAULT_DIGEST_SEGMENT_ITEM_CAP = 10;

export type AlertsClient = SupabaseClient<Database>;

/** Minimal projections of the rows the fan-out reads. */
export interface SignalRow {
  id: string;
  content_id: string;
  signal_type: string;
  investment_relevance_score: number | null;
}

export interface ContentTagRow {
  content_id: string;
  entity_id: string | null;
}

export interface WatchlistRow {
  id: string;
  user_id: string;
  entity_id: string;
}

export interface PrefRow {
  user_id: string;
  watchlist_min_score: number | null;
  /**
   * Stored segment ids (`user_preferences.segments`). Absent / `null` / `[]`
   * when the user follows no segments — the digest then behaves exactly as it
   * did before segments existed.
   */
  segments?: string[] | null;
}

/** Minimal projection of `entities` used to resolve an entity's segment. */
export interface EntitySegmentRow {
  id: string;
  segment: string | null;
}

/** Why a candidate qualified for a user's digest. */
export type DigestSource = "watchlist" | "segment";

/** A row destined for `alert_events`. */
export interface AlertCandidate {
  user_id: string;
  signal_id: string;
  /**
   * The watch row that triggered a watchlist candidate, or `null` for a
   * segment-sourced candidate (which has no watch). `alert_events.watchlist_id`
   * is nullable, so this maps straight through.
   */
  watchlist_id: string | null;
  entity_id: string;
  signal_type: string;
  score: number;
  /**
   * Why the item is included. `"watchlist"` takes precedence when an entity is
   * both watched and covered by one of the user's segments, so an item is never
   * double-counted.
   */
  source: DigestSource;
  /**
   * The stored/display segment id (e.g. `Platform Holders & Big Tech`) when
   * {@link AlertCandidate.source} is `"segment"`, else `null`. This is the
   * reader-facing name; it is NOT the `entities.segment` value.
   */
  segment: string | null;
}

export interface FanOutResult {
  /** Alerts that qualified (after in-memory dedup + threshold). */
  candidates: number;
  /** Rows actually inserted (conflicts on re-runs are excluded). */
  created: number;
}

/**
 * Pure candidate selection for the alert fan-out / digest (audit t_6a6d2a53 §5).
 *
 * A signal yields one candidate per qualifying user. A user qualifies for an
 * entity when either:
 *
 *   - the user watches it (`watchlists`)                          → source `"watchlist"`
 *   - one of the user's stored segments maps to the entity's
 *     `entities.segment` value (`prefs[].segments` + `entities`)  → source `"segment"`
 *
 * …and the signal's score clears the user's `watchlist_min_score` threshold
 * (falling back to {@link DEFAULT_WATCHLIST_MIN_SCORE}).
 *
 * Semantics:
 * - **Union** — watchlist and segment sources are combined here (at fan-out),
 *   not at send time.
 * - **Dedupe by `(user_id, signal_id)`** (the `alert_events` UNIQUE key). An
 *   entity that is both watched and covered by a segment collapses to ONE
 *   candidate tagged `"watchlist"` — the watchlist always wins the reason tag.
 *   Among several watched entities for the same signal the lowest `watchlist_id`
 *   wins, so the result is deterministic.
 * - **Threshold** applies to both sources.
 * - **Segment-only cap** — at most `opts.segmentItemCap`
 *   ({@link DEFAULT_DIGEST_SEGMENT_ITEM_CAP}) segment-sourced candidates per
 *   user, highest score first; watchlist candidates are never capped.
 * - **Empty segments / empty watchlist** — with no segments (or no `entities`
 *   passed) the result is identical to the pre-segments behaviour; a
 *   segment-driven user with an empty watchlist still gets candidates.
 *
 * Exported separately from {@link fanOutAlerts} so it can be unit-tested with
 * plain arrays (no Supabase client).
 */
export function buildAlertCandidates(
  signals: SignalRow[],
  contentTags: ContentTagRow[],
  watchlists: WatchlistRow[],
  prefs: PrefRow[],
  entities: EntitySegmentRow[] = [],
  opts: { segmentItemCap?: number } = {},
): AlertCandidate[] {
  // user_id -> threshold, and user_id -> entities.segment values they cover.
  const thresholdByUser = new Map<string, number>();
  const entitySegmentsByUser = new Map<string, Set<string>>();
  for (const p of prefs) {
    if (typeof p.watchlist_min_score === "number" && !Number.isNaN(p.watchlist_min_score)) {
      thresholdByUser.set(p.user_id, p.watchlist_min_score);
    }
    if (p?.user_id) {
      const covered = entitySegmentsForUser(p.segments);
      if (covered.size > 0) entitySegmentsByUser.set(p.user_id, covered);
    }
  }

  // entity_id -> entities.segment
  const segmentByEntity = new Map<string, string>();
  for (const e of entities) {
    if (e?.id && e.segment) segmentByEntity.set(e.id, e.segment);
  }

  // entity_id -> watchers
  const watchersByEntity = new Map<string, WatchlistRow[]>();
  for (const w of watchlists) {
    if (!w?.entity_id || !w.user_id) continue;
    const list = watchersByEntity.get(w.entity_id);
    if (list) list.push(w);
    else watchersByEntity.set(w.entity_id, [w]);
  }

  // content_id -> distinct entity_ids
  const entitiesByContent = new Map<string, string[]>();
  for (const t of contentTags) {
    if (!t?.entity_id || !t.content_id) continue;
    const list = entitiesByContent.get(t.content_id);
    if (list) {
      if (!list.includes(t.entity_id)) list.push(t.entity_id);
    } else {
      entitiesByContent.set(t.content_id, [t.entity_id]);
    }
  }

  // entities.segment value -> users whose segments cover it
  const usersByEntitySegment = new Map<string, string[]>();
  for (const [userId, covered] of entitySegmentsByUser) {
    for (const entitySegment of covered) {
      const list = usersByEntitySegment.get(entitySegment);
      if (list) list.push(userId);
      else usersByEntitySegment.set(entitySegment, [userId]);
    }
  }

  // Distinct signals, first occurrence wins (mirrors the old `seenSignal`).
  const uniqueSignals: SignalRow[] = [];
  const seenSignal = new Set<string>();
  for (const s of signals) {
    if (!s?.id || seenSignal.has(s.id)) continue;
    seenSignal.add(s.id);
    uniqueSignals.push(s);
  }

  const picked = new Map<string, AlertCandidate>();

  // Pass A — watchlist candidates. Runs to completion before the segment pass,
  // so a watchlist match always wins the `(user_id, signal_id)` slot.
  for (const s of uniqueSignals) {
    const score =
      typeof s.investment_relevance_score === "number" ? s.investment_relevance_score : 0;
    const ents = entitiesByContent.get(s.content_id) ?? [];
    for (const entityId of ents) {
      for (const w of watchersByEntity.get(entityId) ?? []) {
        const threshold = thresholdByUser.get(w.user_id) ?? DEFAULT_WATCHLIST_MIN_SCORE;
        if (score < threshold) continue;

        const key = `${w.user_id}\u0000${s.id}`;
        const existing = picked.get(key);
        // Deterministic tiebreak: keep the lowest watchlist id for this pair.
        if (!existing || w.id < (existing.watchlist_id ?? "")) {
          picked.set(key, {
            user_id: w.user_id,
            signal_id: s.id,
            watchlist_id: w.id,
            entity_id: entityId,
            signal_type: s.signal_type,
            score,
            source: "watchlist",
            segment: null,
          });
        }
      }
    }
  }

  // Pass B — segment-only candidates, for pairs the watchlist pass did not claim.
  for (const s of uniqueSignals) {
    const score =
      typeof s.investment_relevance_score === "number" ? s.investment_relevance_score : 0;
    const ents = entitiesByContent.get(s.content_id) ?? [];
    for (const entityId of ents) {
      const entitySegment = segmentByEntity.get(entityId);
      if (!entitySegment) continue;
      for (const userId of usersByEntitySegment.get(entitySegment) ?? []) {
        const key = `${userId}\u0000${s.id}`;
        if (picked.has(key)) continue; // a watchlist (or earlier) match wins
        const threshold = thresholdByUser.get(userId) ?? DEFAULT_WATCHLIST_MIN_SCORE;
        if (score < threshold) continue;

        picked.set(key, {
          user_id: userId,
          signal_id: s.id,
          watchlist_id: null,
          entity_id: entityId,
          signal_type: s.signal_type,
          score,
          source: "segment",
          segment: displayIdForEntitySegment(entitySegment),
        });
      }
    }
  }

  const ordered = Array.from(picked.values()).sort(compareCandidates);
  return applySegmentItemCap(ordered, opts.segmentItemCap);
}

/** Deterministic candidate ordering: user_id asc, then signal_id asc. */
function compareCandidates(a: AlertCandidate, b: AlertCandidate): number {
  if (a.user_id !== b.user_id) return a.user_id < b.user_id ? -1 : 1;
  if (a.signal_id !== b.signal_id) return a.signal_id < b.signal_id ? -1 : 1;
  return 0;
}

/**
 * Cap the **segment-sourced** candidates per user (audit t_6a6d2a53 §5c).
 * Watchlist-sourced candidates are never dropped. Segment candidates are ranked
 * by score desc, then `entity_id` asc, then `signal_id` asc, so the survivors
 * are deterministic regardless of input order.
 *
 * `cap` of `0`, negative or non-finite disables the cap (the same convention as
 * `maxUsers` / `maxPendingRows` elsewhere in this module).
 */
export function applySegmentItemCap(
  candidates: AlertCandidate[],
  cap: number = DEFAULT_DIGEST_SEGMENT_ITEM_CAP,
): AlertCandidate[] {
  const limit = Number.isFinite(cap) ? Math.max(0, Math.floor(cap)) : cap;
  if (!Number.isFinite(limit) || limit <= 0) return candidates.slice();

  const segmentByUser = new Map<string, AlertCandidate[]>();
  for (const c of candidates) {
    if (c.source !== "segment") continue;
    const list = segmentByUser.get(c.user_id);
    if (list) list.push(c);
    else segmentByUser.set(c.user_id, [c]);
  }

  const keep = new Set<AlertCandidate>();
  for (const list of segmentByUser.values()) {
    const ranked = list.slice().sort((a, b) => {
      if (a.score !== b.score) return b.score - a.score;
      if (a.entity_id !== b.entity_id) return a.entity_id < b.entity_id ? -1 : 1;
      if (a.signal_id === b.signal_id) return 0;
      return a.signal_id < b.signal_id ? -1 : 1;
    });
    for (let i = 0; i < limit && i < ranked.length; i++) keep.add(ranked[i]);
  }

  return candidates.filter((c) => c.source !== "segment" || keep.has(c));
}

/**
 * Fan out alerts for a batch of freshly-inserted signal ids.
 *
 * Reads the signal → entity link from `content_tags` (dimension `company`),
 * matches it against `watchlists` **and** against users whose stored segments
 * cover the linked entities' `entities.segment` value, applies the per-user
 * threshold, then inserts the survivors into `alert_events` with
 * `ON CONFLICT DO NOTHING` so retries and the cron's self-chaining invocations
 * never double-alert.
 *
 * Degrades gracefully (logs and returns zeros) when Supabase credentials are
 * unset and no client was injected, and to watchlist-only fan-out when the
 * `entities(segment)` or segment-subscriber reads fail.
 *
 * @param signalIds ids of signals inserted by this cron invocation
 * @param opts.supabase optional client (service role) — injected in tests
 */
export async function fanOutAlerts(
  signalIds: string[],
  opts: { supabase?: AlertsClient } = {},
): Promise<FanOutResult> {
  const ids = Array.from(new Set((signalIds ?? []).filter((id): id is string => !!id)));
  if (ids.length === 0) return { candidates: 0, created: 0 };

  let supabase = opts.supabase;
  if (!supabase) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      console.warn("[alerts] Supabase service credentials unset — skipping alert fan-out");
      return { candidates: 0, created: 0 };
    }
    supabase = createClient<Database>(url, key, { auth: { persistSession: false } });
  }

  // 1. Signals inserted in this run.
  const { data: signals, error: signalError } = await supabase
    .from("signals")
    .select("id, content_id, signal_type, investment_relevance_score")
    .in("id", ids);

  if (signalError) {
    console.error("[alerts] signal lookup failed:", signalError.message);
    return { candidates: 0, created: 0 };
  }
  if (!signals || signals.length === 0) return { candidates: 0, created: 0 };

  const contentIds = Array.from(new Set(signals.map((s) => s.content_id)));

  // 2. Company → entity link for those content rows.
  const { data: contentTags, error: tagError } = await supabase
    .from("content_tags")
    .select("content_id, entity_id")
    .in("content_id", contentIds)
    .eq("dimension", "company")
    .not("entity_id", "is", null);

  if (tagError) {
    console.error("[alerts] content_tags lookup failed:", tagError.message);
    return { candidates: 0, created: 0 };
  }

  const entityIds = Array.from(
    new Set((contentTags ?? []).map((t) => t.entity_id).filter((id): id is string => !!id)),
  );
  if (entityIds.length === 0) return { candidates: 0, created: 0 };

  // 3. Who watches those entities. May be empty — segment-driven users get
  //    candidates without watching anything.
  const { data: watchlists, error: watchError } = await supabase
    .from("watchlists")
    .select("id, user_id, entity_id")
    .in("entity_id", entityIds);

  if (watchError) {
    console.error("[alerts] watchlists lookup failed:", watchError.message);
    return { candidates: 0, created: 0 };
  }
  const watchlistRows = (watchlists ?? []) as WatchlistRow[];

  // 4. Each entity's segment (membership). Degrade to watchlist-only fan-out on
  //    error rather than dropping the whole batch.
  const { data: entityRows, error: entityError } = await supabase
    .from("entities")
    .select("id, segment")
    .in("id", entityIds);
  if (entityError) {
    console.warn(
      "[alerts] entities(segment) lookup failed — fanning out watchlist-only:",
      entityError.message,
    );
  }
  const entities = ((entityRows ?? []) as EntitySegmentRow[]).filter((e) => !!e?.id);

  // 5. Users whose stored segments cover one of those entities' segments.
  //    `user_preferences.segments` holds stored/display ids, so match against
  //    the display ids that map to the entity segments present in this batch.
  const entitySegmentsPresent = new Set(
    entities.map((e) => e.segment).filter((s): s is string => !!s),
  );
  const matchingSegmentIds = SEGMENTS.filter((s) =>
    entitySegmentsPresent.has(s.entitySegment),
  ).map((s) => s.id);

  const watchUserIds = Array.from(new Set(watchlistRows.map((w) => w.user_id)));
  let segmentUserIds: string[] = [];
  if (matchingSegmentIds.length > 0) {
    const { data: segPrefs, error: segError } = await supabase
      .from("user_preferences")
      .select("user_id")
      .overlaps("segments", matchingSegmentIds);
    if (segError) {
      console.warn(
        "[alerts] segment-subscriber lookup failed — segment fan-out skipped:",
        segError.message,
      );
    } else {
      segmentUserIds = ((segPrefs ?? []) as { user_id: string }[]).map((p) => p.user_id);
    }
  }

  const userIds = Array.from(new Set([...watchUserIds, ...segmentUserIds]));
  if (userIds.length === 0) return { candidates: 0, created: 0 };

  // 6. Per-user thresholds + segments.
  const { data: prefs, error: prefError } = await supabase
    .from("user_preferences")
    .select("user_id, watchlist_min_score, segments")
    .in("user_id", userIds);

  if (prefError) {
    console.error("[alerts] user_preferences lookup failed:", prefError.message);
    return { candidates: 0, created: 0 };
  }

  // 7. Pure union + dedup + threshold + segment cap.
  const candidates = buildAlertCandidates(
    signals as SignalRow[],
    (contentTags ?? []) as ContentTagRow[],
    watchlistRows,
    (prefs ?? []) as unknown as PrefRow[],
    entities,
  );
  if (candidates.length === 0) return { candidates: 0, created: 0 };

  // 8. Layer-1 dedup at the DB: UNIQUE(user_id, signal_id) + DO NOTHING.
  //    The reason tag (`source`/`segment`) IS persisted (migration 024) so the
  //    weekly digest can render the right "why am I seeing this" line without
  //    recomputing it at send time (kanban t_890dd507 — recompute would drift
  //    if the user edits their segments/watchlist between fan-out and send).
  const rows = candidates.map((c) => ({
    user_id: c.user_id,
    signal_id: c.signal_id,
    watchlist_id: c.watchlist_id,
    entity_id: c.entity_id,
    signal_type: c.signal_type,
    score: c.score,
    source: c.source,
    segment: c.segment,
  }));

  try {
    const { data: inserted, error: insertError } = await supabase
      .from("alert_events")
      .upsert(rows, { onConflict: "user_id,signal_id", ignoreDuplicates: true })
      .select("id");

    if (insertError) {
      console.error("[alerts] alert_events insert failed:", insertError.message);
      return { candidates: candidates.length, created: 0 };
    }
    return { candidates: candidates.length, created: inserted?.length ?? 0 };
  } catch (err) {
    console.error("[alerts] alert_events insert threw:", err);
    return { candidates: candidates.length, created: 0 };
  }
}

// ── weekly email digest (card W8) ──────────────────────────────────────────
//
// The digest rides on the tail of the extract-signals cron (no new cron slot —
// Hobby caps crons at 2/day) and is gated so it is idempotent on retries:
//
//   1. It only runs on **Monday UTC**. Any other weekday is a hard no-op, so
//      the cron's self-chaining invocations the rest of the week never send.
//   2. Per user, it requires `user_preferences.last_digest_sent_at` to be
//      absent or at least DIGEST_MIN_INTERVAL_DAYS (6) days old.
//   3. `alert_events.email_sent_at` is stamped only *after* a successful send,
//      and the digest only contains rows where it is still NULL — so a re-run
//      (or a same-day second invocation) finds nothing left to send.
//   4. The pass is capped at DEFAULT_DIGEST_MAX_USERS users, taken in `user_id`
//      ascending order, so the cron tail can't run past `maxDuration`. Users
//      past the cap are simply served on the next Monday (nothing is stamped
//      for them, so no digest is lost).
//
//   5. The pending-alert read itself is bounded (DEFAULT_DIGEST_MAX_PENDING_ROWS
//      rows, oldest first) so a large backlog is never materialised in full
//      before the user cap slices it. Rows past the bound keep `email_sent_at`
//      NULL and are read on the next Monday. The read is FIFO by `created_at`,
//      so the rows closest to falling out of the DIGEST_LOOKBACK_DAYS window
//      are always the ones served first.
//
//   6. **Atomic claim (at-most-once).** Before touching a user's alerts the pass
//      flips `user_preferences.last_digest_sent_at → now()` with a single
//      compare-and-swap `UPDATE … WHERE user_id = $1 AND last_digest_sent_at IS
//      [NOT DISTINCT FROM] <observed> RETURNING user_id`. Postgres serializes
//      concurrent updates on the row, so when two overlapping runs (the cron's
//      self-chaining invocations) both observed a stale/`NULL` cadence stamp
//      exactly one of them matches and gets a row back; the loser gets zero rows
//      and skips. That is what prevents the duplicate-send race the earlier
//      "stamp after send" ordering allowed. The claim is released (restored to
//      the observed value) only when nothing was delivered, so genuine send
//      failures stay retryable; a send that succeeded but whose subsequent
//      `email_sent_at` stamp failed keeps the claim held, so the user is not
//      emailed twice on the same Monday.
//
//   7. **Wall-clock budget.** The pass stops before starting another user's
//      claim once DEFAULT_DIGEST_MAX_ELAPSED_MS of wall-clock time has elapsed
//      (override with `opts.maxElapsedMs`; `0` = no time bound). The user cap
//      bounds *how many* users one pass attempts but not *how long* they take:
//      200 users × (claim + prefs + auth lookup + token persist + ledger stamp +
//      Resend HTTP) can still overrun what is left of the cron's `maxDuration`.
//      On breach the loop breaks *before* the next user's claim, so no user is
//      left half-processed; the rest are deferred to the next Monday (nothing
//      stamped for them) and counted in `skippedByBudget`.
//
// Digest content = unsent `alert_events` from the past DIGEST_LOOKBACK_DAYS (7)
// days, grouped by entity. Every digest carries the one-click unsubscribe link
// (W9 route `/unsubscribe?token=…`) and the physical-address footer line from
// `DIGEST_FOOTER_ADDRESS`. When Resend is unconfigured the whole pass is a
// logged no-op and *nothing* is stamped (so the next configured run sends).

/** Minimum days between two digests for one user. */
export const DIGEST_MIN_INTERVAL_DAYS = 6;
/** How far back the digest looks for unsent alerts. */
export const DIGEST_LOOKBACK_DAYS = 7;
/**
 * Maximum number of users one digest pass will process. The digest rides on
 * the tail of the extract-signals cron (which already spends most of its
 * `maxDuration=300` on LLM work), so an unbounded sequential loop over every
 * user with pending alerts risks timing out mid-pass and silently starving
 * later users until the following Monday. Capping bounds the tail; the users
 * left over are simply picked up on the next eligible Monday (their
 * `alert_events.email_sent_at` stays NULL, so nothing is lost).
 */
export const DEFAULT_DIGEST_MAX_USERS = 200;

/**
 * Maximum number of `alert_events` rows one digest pass will read.
 *
 * The digest content is "every unsent alert of the last
 * DIGEST_LOOKBACK_DAYS (7) days", which is unbounded: a large backlog (a
 * fan-out burst, or a first digest after the cron was down for a while) would
 * otherwise be materialised in full — every row loaded into memory and shipped
 * from Postgres — *before* the per-user cap above slices it. That is the cron
 * tail's `maxDuration` risk this bound removes: one pass never pulls more than
 * `DEFAULT_DIGEST_MAX_PENDING_ROWS` rows (override with `opts.maxPendingRows`).
 *
 * Rows past the bound keep `email_sent_at` NULL and are read on the next
 * Monday, so nothing is lost. The read is FIFO by `created_at`, so the rows
 * closest to falling out of the 7-day lookback window are always served first.
 */
export const DEFAULT_DIGEST_MAX_PENDING_ROWS = 5000;

/**
 * Wall-clock budget (milliseconds) for one digest pass.
 *
 * The user cap bounds how many users a pass *attempts*, not how long those
 * attempts take. Each user costs a claim `UPDATE`, a prefs read, an auth
 * lookup, a token persist and a Resend HTTP round trip; 200 of those can still
 * overrun what is left of the extract-signals cron's `maxDuration=300` after
 * the LLM extraction that runs first. This budget stops the pass before it
 * starts another user's claim once the wall clock is spent, leaving the
 * un-attempted users deferred to the next Monday (nothing stamped for them, so
 * nothing is lost). 60 s leaves ~240 s of the 300 s function budget for the LLM
 * work and fan-out that precede the digest; override with `opts.maxElapsedMs`.
 */
export const DEFAULT_DIGEST_MAX_ELAPSED_MS = 60_000;

/** `true` when `now` is a Monday in UTC — the single allowed digest weekday. */
export function isMondayUtc(now: Date): boolean {
  return now.getUTCDay() === 1;
}

/**
 * Cadence gate: a digest is due when the user has never had one, or the last
 * one is at least `minDays` days old. An unparseable timestamp is treated as
 * "never" so a corrupt value can't wedge a user out of the digest forever.
 */
export function isDigestDue(
  lastSentAt: string | null | undefined,
  now: Date,
  minDays: number = DIGEST_MIN_INTERVAL_DAYS,
): boolean {
  if (!lastSentAt) return true;
  const last = new Date(lastSentAt).getTime();
  if (Number.isNaN(last)) return true;
  return now.getTime() - last >= minDays * 24 * 60 * 60 * 1000;
}

/**
 * Email-channel gate — **opt-in**. The digest is sent only when the user has
 * explicitly enabled it, i.e. `notification_prefs.watchlist_email === true`.
 *
 * Missing key (every pre-migration blob), a missing prefs object, an explicit
 * `false`, or any other value counts as **disabled**. This is the same rule the
 * profile UI toggle uses and the value the one-click unsubscribe route writes
 * (`watchlist_email: false`), so no user is ever emailed without opting in.
 *
 * The legacy `digest` key is deliberately ignored: it is a vestige superseded
 * by `watchlist_email` and must never be able to turn the digest on.
 */
export function isDigestEnabled(prefs: unknown): boolean {
  if (!prefs || typeof prefs !== "object") return false;
  const p = prefs as Record<string, unknown>;
  return p.watchlist_email === true;
}

/** `alert_events` row shape read by the digest pass. */
export interface PendingAlertRow {
  id: string;
  user_id: string;
  signal_id: string;
  entity_id: string | null;
  signal_type: string;
  score: number;
  created_at: string | null;
  /**
   * Persisted reason tag (kanban t_890dd507). `'segment'` when the alert was
   * pulled in by a followed segment, `'watchlist'` otherwise. Optional so
   * legacy rows (written before the tag existed) and existing test fixtures
   * stay valid — `undefined`/`null` renders exactly as `'watchlist'`.
   */
  source?: string | null;
  /**
   * Reader-facing segment display id (e.g. `Platform Holders & Big Tech`) when
   * {@link PendingAlertRow.source} is `'segment'`, else `null`/`undefined`.
   */
  segment?: string | null;
}

export interface DigestPrefRow {
  user_id: string;
  notification_prefs: unknown;
  last_digest_sent_at: string | null;
  digest_unsub_token: string | null;
}

export type WeeklyDigestSkip = "not_monday" | "unconfigured" | "no_client" | null;

export interface WeeklyDigestResult {
  /** Why the pass did nothing, or `null` when it actually ran. */
  skipped: WeeklyDigestSkip;
  /** Users with an unsent alert considered in this pass. */
  usersConsidered: number;
  /** Digests handed to Resend successfully. */
  sent: number;
  /** Per-user send failures (left unsent for the next Monday). */
  failed: number;
  /** `alert_events` rows stamped `email_sent_at` in this pass. */
  alertsEmailed: number;
  /** Users deferred to the next Monday because the per-pass cap was hit. */
  skippedByCap: number;
  /** Users deferred to the next Monday because the wall-clock budget was hit. */
  skippedByBudget: number;
  /**
   * `alert_events` rows the pending-alert read returned. Never more than the
   * row bound (`opts.maxPendingRows`), so `usersConsidered` above is derived
   * from — and may be smaller than — the true backlog.
   */
  pendingRowsRead: number;
  /**
   * Pending rows inside the lookback window that this pass did **not** read
   * because the row bound was hit; `0` when the read was complete.
   *
   * `null` means the read filled the bound but the server did not report the
   * unbounded match count, so the exact figure is unknown (it is always at
   * least 1 in that case). Rows counted here keep `email_sent_at` NULL and are
   * picked up on the next Monday.
   */
  pendingRowsTruncated: number | null;
}

export interface SendWeeklyDigestsOptions {
  /** Service-role client; built from env when omitted. */
  supabase?: AlertsClient;
  /** Clock injection for tests (defaults to `new Date()`). */
  now?: Date;
  /** Transport injection for tests (defaults to the real Resend sender). */
  sendEmailImpl?: typeof sendEmail;
  /** Override the CAN-SPAM footer line (defaults to `DIGEST_FOOTER_ADDRESS`). */
  footerAddress?: string;
  /** Override the public origin used for links (defaults to `NEXT_PUBLIC_SITE_URL`). */
  siteUrl?: string;
  /**
   * Maximum users to process this pass (defaults to
   * {@link DEFAULT_DIGEST_MAX_USERS}). Coerced to a non-negative integer:
   * fractional values are floored, and `0` (or a negative / non-finite
   * value) means an uncapped pass. Users beyond the cap are deferred to the
   * next Monday.
   */
  maxUsers?: number;
  /**
   * Maximum `alert_events` rows to read this pass (defaults to
   * {@link DEFAULT_DIGEST_MAX_PENDING_ROWS}). Same coercion as
   * {@link maxUsers}: fractional values are floored, and `0` (or a negative /
   * non-finite value) disables the bound — an escape hatch, since the default
   * is bounded. Rows beyond the bound are deferred to the next Monday.
   */
  maxPendingRows?: number;
  /**
   * Wall-clock budget in milliseconds for this pass (defaults to
   * {@link DEFAULT_DIGEST_MAX_ELAPSED_MS}). Same coercion as {@link maxUsers}:
   * fractional values are floored, and `0` (or a negative / non-finite value)
   * means no time bound. Checked before each user's claim; once the budget is
   * spent the loop stops and the remaining users are deferred to the next
   * Monday (nothing is stamped for them).
   */
  maxElapsedMs?: number;
  /**
   * Millisecond clock injection for tests (defaults to `Date.now`). Only the
   * wall-clock budget reads it; the Monday/cadence gates use {@link now}.
   */
  nowMs?: () => number;
}

/**
 * Build the digest's `DigestAlert[]` for one user from raw rows, resolving the
 * entity display name, the article URL and the source (publication) name.
 * Pure so it can be unit-tested.
 *
 * `content` rows may carry an optional `source_name` (the joined
 * `sources.name`); when absent the per-item meta line simply omits the source
 * half (the article date is still shown).
 */
export function buildDigestAlerts(
  alerts: PendingAlertRow[],
  entities: {
    id: string;
    canonical_name: string;
    ticker?: string | null;
    is_public?: boolean | null;
  }[],
  signals: { id: string; summary: string; content_id: string }[],
  content: {
    id: string;
    url: string;
    title?: string | null;
    published_at?: string | null;
    source_name?: string | null;
  }[],
): DigestAlert[] {
  const entityById = new Map(entities.map((e) => [e.id, e]));
  const signalById = new Map(signals.map((s) => [s.id, s]));
  const contentById = new Map(content.map((c) => [c.id, c]));

  const out: DigestAlert[] = [];
  for (const a of alerts) {
    const signal = signalById.get(a.signal_id);
    const contentRow = signal ? contentById.get(signal.content_id) : undefined;
    const entity = a.entity_id ? entityById.get(a.entity_id) : undefined;
    const score = typeof a.score === "number" ? a.score : 0;
    // Read the persisted reason tag back (migration 024). Null/legacy or any
    // non-'segment' value collapses to 'watchlist' so pre-segments digests and
    // rows written before the tag existed render exactly as before.
    const source: "watchlist" | "segment" =
      a.source === "segment" ? "segment" : "watchlist";
    out.push({
      entityName: entity?.canonical_name || "Unknown company",
      signalType: a.signal_type,
      summary: signal?.summary ?? "Signal details unavailable",
      score,
      relevance: digestRelevance(score),
      url: contentRow?.url ?? "",
      sourceName: contentRow?.source_name ?? null,
      title: contentRow?.title ?? null,
      publishedAt: contentRow?.published_at ?? null,
      createdAt: a.created_at,
      ticker: entity?.ticker ?? null,
      isPublic: entity?.is_public ?? null,
      source,
      segment: source === "segment" ? (a.segment ?? null) : null,
    });
  }
  return out;
}

/** Outcome of an atomic digest-window claim attempt. */
export type DigestClaim = "claimed" | "taken" | "error";

/**
 * Atomically claim one user's digest window (at-most-once guarantee, HIGH #2).
 *
 * Issues a single compare-and-swap `UPDATE` that flips
 * `last_digest_sent_at → nowIso` only while the row still holds the value this
 * pass observed. Postgres runs the UPDATE as one statement and locks the row,
 * so when two overlapping invocations both read a stale/`NULL` cadence stamp,
 * one update matches (returns a row → `"claimed"`) and the other, re-evaluated
 * against the now-updated tuple, matches nothing (`"taken"`). Exactly one
 * caller therefore proceeds to send for that user.
 *
 * `observedLastSentAt` must be the `last_digest_sent_at` value read in this pass
 * (before any other run could have changed it); a `null` observed value claims
 * via `IS NULL`.
 */
export async function claimDigestWindow(
  supabase: AlertsClient,
  userId: string,
  observedLastSentAt: string | null,
  nowIso: string,
): Promise<DigestClaim> {
  try {
    let query = supabase
      .from("user_preferences")
      .update({ last_digest_sent_at: nowIso })
      .eq("user_id", userId);
    query = observedLastSentAt == null
      ? query.is("last_digest_sent_at", null)
      : query.eq("last_digest_sent_at", observedLastSentAt);

    const { data, error } = await query.select("user_id");
    if (error) {
      console.error(`[alerts] digest claim failed for ${userId}:`, error.message);
      return "error";
    }
    return (data?.length ?? 0) > 0 ? "claimed" : "taken";
  } catch (err) {
    console.error("[alerts] digest claim threw:", err);
    return "error";
  }
}

/**
 * Hand a claimed digest window back so a later run can retry it. Only restores
 * the observed value while the row still holds *our* claim timestamp, so it can
 * never stomp a newer claim won by a concurrent run. Used solely on paths where
 * nothing was delivered (no recipient address / failed send); a delivered send
 * keeps its claim.
 */
export async function releaseDigestClaim(
  supabase: AlertsClient,
  userId: string,
  observedLastSentAt: string | null,
  claimedAtIso: string,
): Promise<void> {
  try {
    const { error } = await supabase
      .from("user_preferences")
      .update({ last_digest_sent_at: observedLastSentAt })
      .eq("user_id", userId)
      .eq("last_digest_sent_at", claimedAtIso);
    if (error) {
      console.error(
        `[alerts] digest claim release failed for ${userId}:`,
        error.message,
      );
    }
  } catch (err) {
    console.error("[alerts] digest claim release threw:", err);
  }
}

/**
 * Weekly digest send pass. See the block comment above for the gates.
 *
 * Bounded: at most {@link DEFAULT_DIGEST_MAX_USERS} users are processed per
 * pass (override with `opts.maxUsers`; `0` = uncapped), taken in `user_id`
 * ascending order so a capped run always serves the same users first. Anyone
 * beyond the cap keeps their unsent alerts and is served next Monday.
 *
 * Also bounded: at most {@link DEFAULT_DIGEST_MAX_PENDING_ROWS} `alert_events`
 * rows are read (override with `opts.maxPendingRows`; `0` = uncapped), oldest
 * first. A pass therefore never materialises the whole backlog; rows past the
 * bound keep `email_sent_at` NULL and are read next Monday. Note the tradeoff
 * this introduces: the *row* window advances as rows get stamped, so the set of
 * users served can differ between passes (a later pass picks up the users whose
 * alerts were past the previous bound). User-level selection stays
 * deterministic — given a row set, the same users are served in `user_id` order.
 *
 * Time-bounded: the pass stops before starting another user's claim once
 * {@link DEFAULT_DIGEST_MAX_ELAPSED_MS} of wall-clock time has elapsed (override
 * with `opts.maxElapsedMs`; `0` = no time bound). The un-attempted users keep
 * their unsent alerts (nothing is stamped for them) and are served next Monday.
 *
 * Degrades gracefully: returns `{ skipped: "unconfigured" }` (after a log line)
 * when `RESEND_API_KEY`/`DIGEST_FROM` are unset and `{ skipped: "no_client" }`
 * when Supabase service credentials are missing. Neither stamps any state, so
 * a later configured run sends the same alerts.
 */
export async function sendWeeklyDigests(
  opts: SendWeeklyDigestsOptions = {},
): Promise<WeeklyDigestResult> {
  const empty: WeeklyDigestResult = {
    skipped: null,
    usersConsidered: 0,
    sent: 0,
    failed: 0,
    alertsEmailed: 0,
    skippedByCap: 0,
    skippedByBudget: 0,
    pendingRowsRead: 0,
    pendingRowsTruncated: 0,
  };

  const now = opts.now ?? new Date();

  // Gate 0: Monday UTC only.
  if (!isMondayUtc(now)) return { ...empty, skipped: "not_monday" };

  // Gate 1: Resend must be configured (unless the transport is injected).
  if (!opts.sendEmailImpl && getEmailConfig() === null) {
    console.warn("[alerts] digest skipped: RESEND_API_KEY/DIGEST_FROM unset");
    return { ...empty, skipped: "unconfigured" };
  }

  let supabase = opts.supabase;
  if (!supabase) {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !key) {
      console.warn("[alerts] digest skipped: Supabase service credentials unset");
      return { ...empty, skipped: "no_client" };
    }
    supabase = createClient<Database>(url, key, { auth: { persistSession: false } });
  }

  // Wall-clock budget (card t_68c356d3). Coerced exactly like `maxUsers`: a
  // fractional budget is floored, and `0` / negative / non-finite disables the
  // time bound. The clock starts here — before the reads — so the budget covers
  // the whole pass, not just the send loop; the check itself runs before each
  // user's claim (see the loop). `nowMs` is a monotonic-ish millisecond clock,
  // injectable for tests, separate from the `now` Date that drives the
  // Monday/cadence gates.
  const nowMs = opts.nowMs ?? (() => Date.now());
  const requestedMaxElapsedMs =
    opts.maxElapsedMs ?? DEFAULT_DIGEST_MAX_ELAPSED_MS;
  const maxElapsedMs = Number.isFinite(requestedMaxElapsedMs)
    ? Math.max(0, Math.floor(requestedMaxElapsedMs))
    : requestedMaxElapsedMs;
  if (
    Number.isFinite(requestedMaxElapsedMs) &&
    !Number.isInteger(requestedMaxElapsedMs)
  ) {
    console.warn(
      `[alerts] digest: maxElapsedMs=${requestedMaxElapsedMs} is not a non-negative integer; coercing to ${maxElapsedMs}`,
    );
  }
  const timeBounded = Number.isFinite(maxElapsedMs) && maxElapsedMs > 0;
  const startedAtMs = nowMs();

  const nowIso = now.toISOString();
  const lookbackIso = new Date(
    now.getTime() - DIGEST_LOOKBACK_DAYS * 24 * 60 * 60 * 1000,
  ).toISOString();

  // Row bound (card t_0d9c0c7c). Coerced exactly like `maxUsers` above: a
  // fractional bound is floored rather than used raw (`.limit(0.5)` would be a
  // zero-row read), and `0` / negative / non-finite disables the bound.
  const requestedMaxPendingRows =
    opts.maxPendingRows ?? DEFAULT_DIGEST_MAX_PENDING_ROWS;
  const maxPendingRows = Number.isFinite(requestedMaxPendingRows)
    ? Math.max(0, Math.floor(requestedMaxPendingRows))
    : requestedMaxPendingRows;
  if (
    Number.isFinite(requestedMaxPendingRows) &&
    !Number.isInteger(requestedMaxPendingRows)
  ) {
    console.warn(
      `[alerts] digest: maxPendingRows=${requestedMaxPendingRows} is not a non-negative integer; coercing to ${maxPendingRows}`,
    );
  }
  const rowBounded = Number.isFinite(maxPendingRows) && maxPendingRows > 0;

  // 1. Unsent alerts from the last 7 days — oldest first, and bounded so a
  // backlog is never pulled into memory whole (the per-user cap below slices
  // *after* the read, so it cannot bound this).
  //
  // Ordering is `created_at` ascending (FIFO) with an `id` tiebreaker:
  // `created_at` is not unique — one fan-out batch stamps every row with the
  // same `now()` — so without the tiebreaker the row that lands on the
  // `.limit()` cut-off is not pinned down, and two passes over the same
  // database state could serve different users. With it, the row window is
  // total-ordered and stable, so a partial pass never reshuffles who is served.
  // FIFO also means the rows nearest to ageing out of DIGEST_LOOKBACK_DAYS are
  // the ones read first.
  //
  // `count: "exact"` reports the *unbounded* match count in the same round
  // trip, so the log line can state how many rows the bound left behind
  // instead of just that it was hit.
  const pendingQuery = supabase
    .from("alert_events")
    .select("id, user_id, signal_id, entity_id, signal_type, score, source, segment, created_at", {
      count: "exact",
    })
    .is("email_sent_at", null)
    .gte("created_at", lookbackIso)
    .order("created_at", { ascending: true })
    .order("id", { ascending: true });

  const {
    data: pendingData,
    count: pendingCount,
    error: pendingError,
  } = rowBounded
    ? await pendingQuery.limit(maxPendingRows)
    : await pendingQuery;

  if (pendingError) {
    console.error("[alerts] digest pending-alert lookup failed:", pendingError.message);
    return empty;
  }
  const pending = (pendingData ?? []) as PendingAlertRow[];
  const pendingRowsRead = pending.length;
  // Rows the bound kept out of this pass. Exact when the server reported the
  // unbounded match count; `null` when the read filled the bound but no count
  // came back (custom/mock client) — i.e. "at least one, exact figure unknown".
  const pendingRowsTruncated: number | null =
    typeof pendingCount === "number"
      ? Math.max(0, pendingCount - pendingRowsRead)
      : rowBounded && pendingRowsRead >= maxPendingRows
        ? null
        : 0;
  if (pending.length === 0) return empty;

  const byUser = new Map<string, PendingAlertRow[]>();
  for (const row of pending) {
    const list = byUser.get(row.user_id);
    if (list) list.push(row);
    else byUser.set(row.user_id, [row]);
  }
  // Deterministic order: `user_id` ascending. A capped pass therefore always
  // processes the same users in the same order, so a partial run never
  // reshuffles who gets the digest.
  const userIds = Array.from(byUser.keys()).sort();

  // Cap the pass. Users beyond the cap keep their unsent alerts (nothing is
  // stamped for them) and are picked up on the next eligible Monday.
  //
  // `maxUsers` is coerced to a non-negative integer: fractional values are
  // floored (a cap of `0.5` would otherwise become an empty `slice(0, 0)`
  // and silently mail nobody), and negative values are treated as `0`
  // (uncapped). Non-finite values (`NaN`, `Infinity`) also mean uncapped.
  const requestedMaxUsers = opts.maxUsers ?? DEFAULT_DIGEST_MAX_USERS;
  const maxUsers = Number.isFinite(requestedMaxUsers)
    ? Math.max(0, Math.floor(requestedMaxUsers))
    : requestedMaxUsers;
  if (Number.isFinite(requestedMaxUsers) && !Number.isInteger(requestedMaxUsers)) {
    console.warn(
      `[alerts] digest: maxUsers=${requestedMaxUsers} is not a non-negative integer; coercing to ${maxUsers}`,
    );
  }
  const capped = Number.isFinite(maxUsers) && maxUsers > 0;
  const processUsers = capped ? userIds.slice(0, maxUsers) : userIds;
  const skippedByCap = userIds.length - processUsers.length;
  if (skippedByCap > 0) {
    console.warn(
      `[alerts] digest: stopping early — processing ${processUsers.length} of ${userIds.length} users this pass (cap=${maxUsers}); ${skippedByCap} deferred to the next Monday`,
    );
  }

  // 2. Per-user digest preferences (cadence + token + channel toggle).
  const { data: prefData, error: prefError } = await supabase
    .from("user_preferences")
    .select("user_id, notification_prefs, last_digest_sent_at, digest_unsub_token")
    .in("user_id", processUsers);

  if (prefError) {
    console.error("[alerts] digest user_preferences lookup failed:", prefError.message);
    return empty;
  }
  const prefByUser = new Map(
    ((prefData ?? []) as DigestPrefRow[]).map((p) => [p.user_id, p]),
  );

  // 3. Bulk-resolve display data for everything the digest will render.
  // Only the processed users' alerts are resolved — the capped-out tail is
  // left untouched (its `.in()` lists would otherwise grow without bound).
  const processSet = new Set(processUsers);
  const alertRows = pending.filter((a) => processSet.has(a.user_id));
  const entityIds = Array.from(
    new Set(alertRows.map((a) => a.entity_id).filter((id): id is string => !!id)),
  );
  const signalIds = Array.from(new Set(alertRows.map((a) => a.signal_id)));

  const [entityRes, signalRes] = await Promise.all([
    entityIds.length
      ? supabase
          .from("entities")
          .select("id, canonical_name, ticker, is_public")
          .in("id", entityIds)
      : Promise.resolve({ data: [], error: null }),
    signalIds.length
      ? supabase.from("signals").select("id, summary, content_id").in("id", signalIds)
      : Promise.resolve({ data: [], error: null }),
  ]);

  const entities = (entityRes.data ?? []) as {
    id: string;
    canonical_name: string;
    ticker: string | null;
    is_public: boolean | null;
  }[];
  const signals = (signalRes.data ?? []) as {
    id: string;
    summary: string;
    content_id: string;
  }[];

  const contentIds = Array.from(new Set(signals.map((s) => s.content_id)));
  const { data: contentData } = contentIds.length
    ? await supabase
        .from("content")
        .select("id, url, title, published_at, source_id")
        .in("id", contentIds)
    : {
        data: [] as {
          id: string;
          url: string;
          title: string | null;
          published_at: string | null;
          source_id: string | null;
        }[],
      };
  const contentRows = (contentData ?? []) as {
    id: string;
    url: string;
    title: string | null;
    published_at: string | null;
    source_id: string | null;
  }[];

  // Resolve the publication name for the per-item meta line ("<source> · <date>").
  // `content.source_id` is nullable, so content without a source simply renders
  // a date-only meta line.
  const sourceIds = Array.from(
    new Set(contentRows.map((c) => c.source_id).filter((id): id is string => !!id)),
  );
  const { data: sourceData } = sourceIds.length
    ? await supabase.from("sources").select("id, name").in("id", sourceIds)
    : { data: [] as { id: string; name: string }[] };
  const sourceNameById = new Map(
    ((sourceData ?? []) as { id: string; name: string }[]).map((s) => [s.id, s.name]),
  );
  const content = contentRows.map((c) => ({
    id: c.id,
    url: c.url,
    title: c.title,
    published_at: c.published_at,
    source_name: (c.source_id && sourceNameById.get(c.source_id)) || null,
  }));

  const send = opts.sendEmailImpl ?? sendEmail;
  const footerAddress = opts.footerAddress ?? getDigestFooterAddress();
  const siteUrl = opts.siteUrl ?? getSiteUrl();

  // CAN-SPAM (15 U.S.C. §7704) requires a valid physical postal address in every
  // commercial email. When `DIGEST_FOOTER_ADDRESS` is unset the digest renders
  // without that footer line — a compliance risk we surface loudly. Warn **once
  // per run** (not once per recipient) the first time a digest is actually about
  // to be sent, so the signal shows up in Vercel/console logs without flooding
  // them for a large audience.
  const footerAddressMissing = footerAddress.trim().length === 0;
  let footerWarningLogged = false;

  const result: WeeklyDigestResult = { ...empty };
  result.usersConsidered = userIds.length;
  result.skippedByCap = skippedByCap;
  result.pendingRowsRead = pendingRowsRead;
  result.pendingRowsTruncated = pendingRowsTruncated;
  let newAlertsEmailed = 0;
  let skippedByBudget = 0;

  for (let i = 0; i < processUsers.length; i++) {
    const userId = processUsers[i];

    // Wall-clock budget (card t_68c356d3): stop *before* starting another
    // user's claim once the pass has spent its budget. Breaking here — between
    // users rather than mid-user — means the user being worked on is either
    // fully processed or not started at all, so a breach never releases a claim
    // mid-flight or leaves a partial state. The un-attempted users keep their
    // unsent alerts (nothing stamped for them) and are served next Monday.
    if (timeBounded && nowMs() - startedAtMs >= maxElapsedMs) {
      skippedByBudget = processUsers.length - i;
      console.warn(
        `[alerts] digest: stopping early — wall-clock budget of ${maxElapsedMs}ms reached after ${i} of ${processUsers.length} users this pass; ${skippedByBudget} deferred to the next Monday`,
      );
      break;
    }

    const alerts = byUser.get(userId) ?? [];
    if (alerts.length === 0) continue;

    const pref = prefByUser.get(userId);
    // No prefs row → can't record cadence or the unsub token; skip rather than
    // risk mailing the same person on every cron tick.
    if (!pref) continue;
    // Channel opt-in gate: `watchlist_email === true` is the only enabling
    // value (see `isDigestEnabled`); a missing key — every pre-migration row —
    // and the one-click unsubscribe's `false` both mean "do not email".
    if (!isDigestEnabled(pref.notification_prefs)) continue;
    // Cheap cadence pre-filter. The authoritative gate is the atomic claim
    // below, which also serializes overlapping runs on the same user.
    if (!isDigestDue(pref.last_digest_sent_at, now)) continue;

    // Atomic claim (HIGH #2): at most one run may send this user's digest.
    // A concurrent run that read the same (stale) cadence stamp loses the
    // compare-and-swap and bows out here.
    const claim = await claimDigestWindow(
      supabase,
      userId,
      pref.last_digest_sent_at,
      nowIso,
    );
    if (claim === "taken") continue;
    if (claim === "error") {
      result.failed += 1;
      continue;
    }

    // Recipient address comes from auth (service role only).
    let email: string | undefined;
    try {
      const { data: userData, error: userError } = await supabase.auth.admin.getUserById(userId);
      if (userError) {
        console.error(`[alerts] digest user lookup failed for ${userId}:`, userError.message);
      }
      email = userData?.user?.email ?? undefined;
    } catch (err) {
      console.error("[alerts] digest user lookup threw:", err);
    }
    if (!email) {
      console.warn(`[alerts] digest skipped for ${userId}: no email address`);
      // Nothing delivered — hand the window back so a later run can retry.
      await releaseDigestClaim(supabase, userId, pref.last_digest_sent_at, nowIso);
      continue;
    }

    // The W9 route looks the token up on `user_preferences`, so persist a fresh
    // one before linking to it. A previously stored token is reused as-is.
    let token = pref.digest_unsub_token;
    if (!token) {
      token = generateDigestUnsubToken(userId);
      const { error: tokenError } = await supabase
        .from("user_preferences")
        .update({ digest_unsub_token: token })
        .eq("user_id", userId);
      if (tokenError) {
        // The unsubscribe link would point at a token that was never stored
        // (the W9 route looks it up on `user_preferences`), so the email's
        // one-click unsubscribe would 404 — a CAN-SPAM violation. Fail this
        // user's send instead of mailing a broken link; their alerts stay
        // pending and they are retried on the next digest pass.
        console.error(
          `[alerts] digest token persist failed for ${userId}:`,
          tokenError.message,
        );
        result.failed += 1;
        // Nothing delivered — hand the window back so a later run retries it.
        await releaseDigestClaim(supabase, userId, pref.last_digest_sent_at, nowIso);
        continue;
      }
    }

    const unsubscribeUrl = buildDigestUnsubUrl(token, siteUrl);
    const digestAlerts = buildDigestAlerts(alerts, entities, signals, content);
    const renderInput = { alerts: digestAlerts, unsubscribeUrl, footerAddress, siteUrl };

    // CAN-SPAM: warn once per run, on the first digest actually being sent
    // without a physical mailing address configured.
    if (footerAddressMissing && !footerWarningLogged) {
      footerWarningLogged = true;
      console.warn(
        "[alerts] DIGEST_FOOTER_ADDRESS is unset — sending weekly digest without the CAN-SPAM physical mailing address footer",
      );
    }

    const sendResult = await send({
      to: email,
      subject: renderDigestSubject(digestAlerts.length),
      html: renderDigestHtml(renderInput),
      text: renderDigestText(renderInput),
      headers: buildDigestUnsubHeaders(token, siteUrl),
    });

    if (!sendResult.ok) {
      result.failed += 1;
      // No message was delivered — release the claim so a later run retries it.
      await releaseDigestClaim(supabase, userId, pref.last_digest_sent_at, nowIso);
      continue;
    }

    // Stamp the alert ledger only after the send succeeded. The cadence stamp
    // was already written by the atomic claim *before* the send, so a failure
    // here keeps the claim held and the user is never emailed twice on the same
    // Monday (at-most-once is the correct bias for a digest).
    const ids = alerts.map((a) => a.id);
    const { error: markError } = await supabase
      .from("alert_events")
      .update({ email_sent_at: nowIso })
      .in("id", ids);
    if (markError) {
      console.error(
        `[alerts] digest email_sent_at stamp failed for ${userId} (claim retained, no re-send this window):`,
        markError.message,
      );
      result.failed += 1;
      continue;
    }

    result.sent += 1;
    newAlertsEmailed += ids.length;
  }

  result.alertsEmailed = newAlertsEmailed;
  result.skippedByBudget = skippedByBudget;

  if (result.usersConsidered > 0) {
    // Ops signal: when the row bound truncated the read, `usersConsidered` is a
    // floor of the true backlog (not the whole of it), so state how many pending
    // rows the bound left behind.
    const truncation =
      pendingRowsTruncated === 0
        ? ""
        : `, ${pendingRowsTruncated === null ? "at least 1" : pendingRowsTruncated} pending rows truncated by the row bound (${pendingRowsRead} read, maxPendingRows=${maxPendingRows})`;
    console.log(
      `[alerts] weekly digest pass: ${result.usersConsidered} users considered, ${result.sent} sent, ${result.failed} failed, ${result.skippedByCap} skipped by cap, ${result.skippedByBudget} skipped by budget, ${result.alertsEmailed} alerts emailed${truncation}`,
    );
  }

  return result;
}
