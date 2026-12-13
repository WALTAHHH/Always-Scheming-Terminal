-- 029: allowed_emails is service-role only
--
-- Migration 017 disabled row-level security on this table. With RLS off, the
-- table-level grants Supabase gives the `anon` and `authenticated` roles apply
-- directly. Enable RLS with no policies and revoke those grants, so only the
-- service role can read or write the signup allowlist.
--
-- DEPLOY ORDER: apply AFTER the application code is live. The login page must
-- already be calling /api/auth/check-invite (service role); the previous
-- bundle read this table from the browser and will find no rows once this
-- runs. Apply it straight after the deploy. Idempotent.
--
-- Before applying, run supabase/ops/029_allowlist_review.sql and clean up the
-- rows it lists.

ALTER TABLE allowed_emails ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE allowed_emails FROM anon, authenticated;
GRANT ALL ON TABLE allowed_emails TO service_role;
