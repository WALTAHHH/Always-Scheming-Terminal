-- 030: api_keys is service-role only
--
-- Migration 008 created the policy "Service role full access" as
-- FOR ALL USING (true) WITH CHECK (true) with no role, so it applied to every
-- role. The app reads and writes api_keys only with the service role, which
-- bypasses row-level security, so the table needs no policy at all.
--
-- Applied on the live database by Matt on 2026-12-15. Idempotent.

ALTER TABLE api_keys ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Service role full access" ON api_keys;
REVOKE ALL ON TABLE api_keys FROM anon, authenticated;
GRANT ALL ON TABLE api_keys TO service_role;
