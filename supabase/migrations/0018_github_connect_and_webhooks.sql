-- Migration 0018: GitHub App connection status tracking, single-use OAuth states,
-- and platform-owner profile flag (staging / non-prod rollout).

-- 1) Evolve github_connections (created in 0017) with selection, lifecycle status, and timestamps
alter table public.github_connections alter column account_id drop not null;

alter table public.github_connections
  add column if not exists repository_selection text not null default 'all'
    check (repository_selection in ('all', 'selected')),
  add column if not exists status text not null default 'active'
    check (status in ('active', 'suspended', 'removed')),
  add column if not exists last_verified_at timestamptz,
  add column if not exists updated_at timestamptz not null default now();

-- Org members SELECT only; zero client writes (service_role only for mutations)
alter table public.github_connections enable row level security;
revoke all on public.github_connections from public, anon, authenticated;
grant select on public.github_connections to authenticated;
grant select, insert, update, delete on public.github_connections to service_role;

drop policy if exists github_connections_select_member on public.github_connections;
create policy github_connections_select_member
  on public.github_connections
  for select
  to authenticated
  using (
    exists (
      select 1
      from public.organization_memberships m
      where m.organization_id = github_connections.organization_id
        and m.user_id = auth.uid()
        and m.status = 'active'
    )
  );

-- 2) Single-use OAuth/install state table (10-minute TTL, service_role only, zero tokens stored)
create table if not exists public.github_connect_states (
  id uuid primary key default gen_random_uuid(),
  nonce_hash text not null unique,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  expires_at timestamptz not null default (now() + interval '10 minutes'),
  used_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_github_connect_states_org_created
  on public.github_connect_states (organization_id, created_at desc);

alter table public.github_connect_states enable row level security;
revoke all on public.github_connect_states from public, anon, authenticated;
grant select, insert, update, delete on public.github_connect_states to service_role;

-- 3) Platform super-owner flag on profiles (service_role-guarded against client self-elevation)
alter table public.profiles
  add column if not exists is_platform_owner boolean not null default false;

create or replace function public.guard_profile_platform_owner()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    if tg_op = 'INSERT' then
      new.is_platform_owner := false;
    elsif tg_op = 'UPDATE' and new.is_platform_owner is distinct from old.is_platform_owner then
      raise exception 'Only service_role may change is_platform_owner';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_platform_owner on public.profiles;
create trigger trg_guard_profile_platform_owner
  before insert or update on public.profiles
  for each row execute function public.guard_profile_platform_owner();
