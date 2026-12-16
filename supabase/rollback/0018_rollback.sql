-- Rollback for 0018_github_connect_and_webhooks.sql
-- Export github_connections and activity_logs records first if retention is required.

drop trigger if exists trg_guard_profile_platform_owner on public.profiles;
drop function if exists public.guard_profile_platform_owner();
alter table public.profiles drop column if exists is_platform_owner;

drop table if exists public.github_connect_states;

drop policy if exists github_connections_select_member on public.github_connections;
revoke select on public.github_connections from authenticated;

alter table public.github_connections
  drop column if exists updated_at,
  drop column if exists last_verified_at,
  drop column if exists status,
  drop column if exists repository_selection;
