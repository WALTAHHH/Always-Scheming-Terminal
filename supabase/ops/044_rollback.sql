-- Rollback for 044_custom_tags.sql. Forgets every added and dismissed tag.
-- Items keep the added tag values they already carry (remove a tag in
-- Admin > Tags first to take it off items); the tagger stops assigning them.
drop function if exists public.admin_rename_custom_tag(uuid, text);
drop function if exists public.admin_remove_custom_tag(uuid);
drop table if exists public.custom_tags;
