-- 042: profiles, own row only
--
-- Applied live by Matt on 2026-12-24.
--
-- Signed-in people read their own profile row and change its display name and
-- avatar. role and subscription_tier are written only by the service role,
-- which bypasses row-level security. The public key reads nothing here.
-- Replaces the read policy and the default grants from 011. Safe to run twice.

BEGIN;

REVOKE INSERT, UPDATE, DELETE ON TABLE public.profiles FROM anon, authenticated;
GRANT UPDATE (display_name, avatar_url, updated_at) ON TABLE public.profiles TO authenticated;

DROP POLICY IF EXISTS "Public profiles are viewable by everyone" ON public.profiles;
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile" ON public.profiles
  FOR SELECT TO authenticated USING (auth.uid() = id);
REVOKE SELECT ON TABLE public.profiles FROM anon;

COMMIT;
