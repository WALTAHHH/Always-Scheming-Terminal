-- Rollback for 049_fold_tags.sql. Items stay with the tag they were folded
-- into. Folded built-in tags stay turned off and folded added ones stay
-- dismissed; the old names stop working as API filters.
drop function if exists public.admin_fold_custom_tag(uuid, uuid, text);
alter table public.custom_tags drop column if exists merged_into;
notify pgrst, 'reload schema';
