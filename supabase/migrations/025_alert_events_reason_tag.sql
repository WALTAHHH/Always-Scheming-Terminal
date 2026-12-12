-- 025: alert_events reason tag (source / segment)
-- Persist WHY a digest item exists so the weekly email can render the correct
-- per-item reason line ("On your watchlist" vs "Because you follow <segment>").
--
-- Context (kanban t_890dd507): segment-aware selection (t_4ac5d97b) tags each
-- candidate with `source: 'watchlist' | 'segment'` and, for segment items, the
-- reader-facing `segment` display id (e.g. `Platform Holders & Big Tech`).
-- fanOutAlerts used to strip that tag before inserting (it was not a column),
-- so by the time sendWeeklyDigests rendered the digest the reason was lost and
-- every item fell back to "On your watchlist".
--
-- Decision (t_890dd507): STORE the tag at fan-out and read it back at render,
-- rather than recompute it at send time. Recomputing would drift if the user
-- changes their segments (or their watchlist) between fan-out and the Monday
-- send, mislabeling items already queued.
--
-- Both columns are NULLABLE on purpose: rows written before this migration
-- (and watchlist-sourced rows) have `source IS NULL`, which the render treats
-- exactly as `'watchlist'` — so existing / legacy digests are unchanged.
--
-- This migration is NOT applied by the worker; Matt applies it out-of-band.

ALTER TABLE alert_events
  ADD COLUMN IF NOT EXISTS source  text,  -- 'watchlist' | 'segment'; NULL = watchlist (legacy)
  ADD COLUMN IF NOT EXISTS segment text;  -- reader-facing segment id when source = 'segment'

-- No new index: the digest still reads by (email_sent_at IS NULL, created_at);
-- the reason tag is payload, never a filter.
