-- Manual review for allowed_emails. Run in the Supabase SQL editor. Nothing in
-- this file runs automatically; read each result before running any write.

-- 1. Allowlist rows with no matching auth user. Rows an admin added were sent
--    an invite, which creates an auth user, so rows listed here were either
--    added by the old public request form or never received their invite.
--    Decide per row: keep, or move to access_requests (step 3).
SELECT a.id, a.email, a.created_at
FROM allowed_emails a
LEFT JOIN auth.users u ON lower(u.email) = lower(trim(a.email))
WHERE u.id IS NULL
ORDER BY a.created_at DESC;

-- 2. Addresses that differ only by case or surrounding spaces. Resolve these
--    (delete the extras) before step 4, or the UPDATE will hit the unique
--    constraint.
SELECT lower(trim(email)) AS normalized, count(*) AS copies, array_agg(email) AS variants
FROM allowed_emails
GROUP BY 1
HAVING count(*) > 1;

-- 3. Move ONE unvetted row back to a request (repeat per address; requires
--    migration 028). Replace the address before running.
-- WITH moved AS (
--   DELETE FROM allowed_emails WHERE lower(trim(email)) = 'someone@example.com' RETURNING email, created_at
-- )
-- INSERT INTO access_requests (email, created_at)
-- SELECT lower(trim(email)), created_at FROM moved
-- ON CONFLICT (email) DO NOTHING;

-- 4. Normalise stored addresses (after step 2 returns no rows). The app now
--    writes and looks up addresses trimmed and lowercased.
-- UPDATE allowed_emails SET email = lower(trim(email)) WHERE email <> lower(trim(email));
