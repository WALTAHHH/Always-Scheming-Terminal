-- 025_ea_private.sql
--
-- Electronic Arts is no longer publicly traded.
--
-- The $55B leveraged buyout by Saudi Arabia's PIF, Silver Lake Partners and
-- Affinity Partners closed on 4 August 2026, and EA's common stock ceased
-- trading and was delisted from NASDAQ. Shareholders received $210/share cash.
-- Sources:
--   * SEC 8-K EX-99.1, filed 2026-08-04 ("EA Announces Completion of
--     Acquisition by PIF, Silver Lake, and Affinity Partners")
--   * AP News, "Video game giant Electronic Arts closes $55 billion go-private
--     sale of its business" (updated 2026-08-05)
--   * Wikipedia, "Leveraged buyout of Electronic Arts" (Completed 2026-08-04)
--
-- `entities.is_public` means "publicly traded", so EA flips to private. The row
-- stays followable — the app resolves entities by name/alias at runtime and the
-- 'EA' ticker alias is retained, so articles that still say "EA" keep matching
-- Electronic Arts. ticker/exchange are cleared to match every other private
-- entity (Valve, Epic, …), where a non-null ticker would mean "has a live,
-- quotable ticker".
--
-- Data change was applied to prod by hand (REST PATCH against the entities
-- row); this file is the durable, replayable record of it so a fresh
-- environment (CI, a new Supabase project, local dev) ends up in the same
-- state. Mirrors the 023_niantic_rename.sql catch-up pattern. Per the note in
-- 023, the applied seed migration 011_seed_entities.sql is intentionally left
-- untouched — it must stay a faithful record of what was seeded initially, and
-- its ON CONFLICT (canonical_name) DO NOTHING means a re-run cannot re-assert
-- EA as public anyway.
--
-- Idempotent + guarded: only fires while the row is still flagged public or
-- still carries a ticker, so re-running it (including against prod, where the
-- change is already applied) is a safe no-op.
update public.entities
set is_public = false,
    ticker    = null,
    exchange  = null
where canonical_name = 'Electronic Arts'
  and (is_public is distinct from false or ticker is not null);
