-- Only the server may bind a GitHub installation or create its scan targets.
create table if not exists public.github_connections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null unique references public.organizations on delete cascade,
  installation_id bigint not null unique check (installation_id > 0),
  account_id bigint not null check (account_id > 0),
  account_login text not null,
  account_type text not null check (account_type in ('User','Organization')),
  connected_by uuid not null references public.profiles,
  connected_at timestamptz not null default now()
);

-- Starting over replaces the previous attempt. Only hashes of browser state
-- are persisted. Claiming the OAuth callback clears the hash before exchange.
create table if not exists public.github_link_requests (
  organization_id uuid primary key references public.organizations on delete cascade,
  id uuid not null unique default gen_random_uuid(),
  requested_by uuid not null references public.profiles on delete cascade,
  state_hash text unique,
  installation_id bigint check (installation_id > 0),
  expires_at timestamptz not null
);

alter table public.github_connections enable row level security;
alter table public.github_link_requests enable row level security;
revoke all on public.github_connections, public.github_link_requests from public, anon, authenticated;
grant select,insert,update,delete on public.github_connections, public.github_link_requests to service_role;

drop policy if exists scan_schedules_admin_write on public.scan_schedules;
revoke insert,update,delete,truncate on public.scan_schedules from public, anon, authenticated;
grant select,insert,update,delete on public.scan_schedules to service_role;
alter table public.scan_schedules add column if not exists connection_id uuid
  references public.github_connections on delete cascade;
alter table public.scan_schedules add column if not exists repository_id bigint check (repository_id > 0);
create unique index if not exists github_schedule_repo on public.scan_schedules(connection_id,repository_id);
-- Never authorize a scan from an installation ID typed in an older client.
update public.scan_schedules set enabled=false where connection_id is null and enabled;

create or replace function public.finish_github_link(
  p_request uuid, p_account bigint, p_login text, p_type text, p_repos jsonb
) returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  attempt public.github_link_requests%rowtype;
  link uuid;
begin
  delete from public.github_link_requests where id=p_request and expires_at>now()
    and state_hash is null and installation_id is not null returning * into attempt;
  if not found or not exists (
    select 1 from public.organization_memberships where organization_id=attempt.organization_id
      and user_id=attempt.requested_by and status='active' and role in ('super_admin','org_admin')
  ) then raise exception 'Authorization expired'; end if;
  if jsonb_array_length(p_repos) is not distinct from 0 or p_repos is null then
    raise exception 'No accessible repositories';
  end if;

  insert into public.github_connections(organization_id,installation_id,account_id,account_login,account_type,connected_by)
    values(attempt.organization_id,attempt.installation_id,p_account,p_login,p_type,attempt.requested_by)
    on conflict (organization_id) do update set account_login=excluded.account_login,
      connected_by=excluded.connected_by, connected_at=now()
    where github_connections.installation_id=excluded.installation_id and github_connections.account_id=excluded.account_id
    returning id into link;
  if link is null then raise exception 'Disconnect existing installation first'; end if;

  -- Retain schedules only for the same verified repository identity.
  delete from public.scan_schedules s where s.connection_id=link and not exists (
    select from jsonb_to_recordset(p_repos) as r(id bigint,name text)
    where r.id=s.repository_id and r.name=s.repo and s.owner=p_login
  );
  insert into public.scan_schedules(organization_id,connection_id,installation_id,repository_id,
      owner,repo,github_org,created_by,enabled)
    select attempt.organization_id,link,attempt.installation_id,r.id,p_login,r.name,p_login,attempt.requested_by,false
    from jsonb_to_recordset(p_repos) as r(id bigint,name text)
    on conflict(organization_id,provider,owner,repo) do update
      set connection_id=excluded.connection_id, installation_id=excluded.installation_id,
          repository_id=excluded.repository_id, github_org=excluded.github_org, created_by=excluded.created_by,
          enabled=false, last_status=null, last_run_at=null, last_error=null, updated_at=now()
      where scan_schedules.connection_id is null;
end $$;

create or replace function public.disconnect_github(p_org uuid)
returns void language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  delete from public.github_link_requests where organization_id=p_org;
  delete from public.github_connections where organization_id=p_org;
end $$;
revoke all on function public.finish_github_link(uuid,bigint,text,text,jsonb), public.disconnect_github(uuid) from public,anon,authenticated;
grant execute on function public.finish_github_link(uuid,bigint,text,text,jsonb), public.disconnect_github(uuid) to service_role;

-- Only the backend can label a capture as a GitHub scan.
drop policy if exists github_evidence_server_only on public.evidence;
create policy github_evidence_server_only on public.evidence as restrictive for insert to anon, authenticated
  with check (source is distinct from 'github');
drop policy if exists github_results_server_only on public.check_results;
create policy github_results_server_only on public.check_results as restrictive for insert to anon, authenticated
  with check (check_id not like 'gh-%');
