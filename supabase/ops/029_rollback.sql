-- Rollback for 029_allowed_emails_lockdown.sql
-- Restores the pre-029 state of allowed_emails. Only use together with a
-- rollback of the application code that calls /api/auth/check-invite.

GRANT ALL ON TABLE allowed_emails TO anon, authenticated;
ALTER TABLE allowed_emails DISABLE ROW LEVEL SECURITY;
