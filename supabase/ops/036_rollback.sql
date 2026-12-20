-- Rollback for 036_saved_filters.sql. Deletes every saved filter set.
-- Deploy a build without the saved filter routes first, or the Saved section
-- and the agent tools will answer with errors.
drop table if exists public.saved_filters;
