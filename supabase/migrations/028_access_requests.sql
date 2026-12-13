-- 028: access_requests
--
-- Where the public "request access" form records a request. An admin reviews
-- these in the Invites tab and approves them onto allowed_emails.
-- Service role only: RLS on with no policies, no anon/authenticated grants.
--
-- DEPLOY ORDER: safe to apply BEFORE the application code that uses it. Apply
-- it first so no requests are dropped between the deploy and this migration.
-- Idempotent.

CREATE TABLE IF NOT EXISTS access_requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE NOT NULL,
  created_at timestamptz DEFAULT now()
);

ALTER TABLE access_requests ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE access_requests FROM anon, authenticated;
GRANT ALL ON TABLE access_requests TO service_role;
