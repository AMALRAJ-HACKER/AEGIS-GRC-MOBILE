-- 0020_easy_checks_server_only_and_monitoring.sql
-- Requires 0013 (check engine), 0015 (regression notifications) and 0019 (easy-setup checks).
--   1) Domain + GitHub-security evidence and results can only be written by the
--      easy-checks Edge Function (service role), so members can't record a fake pass.
--   2) check_targets: domains / repositories monitored daily.
--   3) pg_cron job that calls easy-checks every day at 06:30 UTC.
-- Pass→fail regressions notify admins through the existing
-- trg_notify_check_regression trigger on check_results (0015).
-- Safe to re-run.

-- Resolve unqualified table names in public, whatever the SQL Editor's search_path is.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1) Server-only writes for easy-setup checks
-- ---------------------------------------------------------------------------
drop policy if exists easy_checks_evidence_server_only on public.evidence;
create policy easy_checks_evidence_server_only on public.evidence as restrictive
  for insert to anon, authenticated
  with check (source not in ('domain', 'github_security'));

drop policy if exists easy_checks_results_server_only on public.check_results;
create policy easy_checks_results_server_only on public.check_results as restrictive
  for insert to anon, authenticated
  with check (
    check_id not like 'dom-%'
    and not exists (
      select 1 from public.controls_checks c
      where c.id = check_id and c.source in ('domain', 'github_security')
    )
  );

-- ---------------------------------------------------------------------------
-- 2) Monitored targets
-- ---------------------------------------------------------------------------
create or replace function public.can_run_checks(org_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from organization_memberships m
    where m.organization_id = org_id
      and m.user_id = auth.uid()
      and m.status = 'active'
      and m.role in ('super_admin', 'org_admin', 'grc_analyst', 'it_security')
  );
$$;

create table if not exists public.check_targets (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  source text not null check (source in ('domain', 'github_security')),
  target text not null check (char_length(target) between 3 and 253),
  enabled boolean not null default true,
  cadence text not null default 'daily' check (cadence in ('daily')),
  next_run_at timestamptz not null default now(),
  last_run_at timestamptz,
  last_status text check (last_status in ('pass', 'fail', 'unknown', 'error')),
  last_error text,
  last_evidence_id uuid references evidence(id) on delete set null,
  created_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, source, target)
);

create index if not exists check_targets_due_idx
  on public.check_targets (next_run_at) where enabled = true;

alter table public.check_targets enable row level security;

drop policy if exists check_targets_select_member on public.check_targets;
create policy check_targets_select_member on public.check_targets
  for select using (is_org_member(organization_id));

drop policy if exists check_targets_insert_runner on public.check_targets;
create policy check_targets_insert_runner on public.check_targets
  for insert with check (can_run_checks(organization_id) and created_by = auth.uid());

-- Members may pause/resume or remove a target; run results are written by the server.
drop policy if exists check_targets_update_runner on public.check_targets;
create policy check_targets_update_runner on public.check_targets
  for update using (can_run_checks(organization_id)) with check (can_run_checks(organization_id));

drop policy if exists check_targets_delete_runner on public.check_targets;
create policy check_targets_delete_runner on public.check_targets
  for delete using (can_run_checks(organization_id));

-- Clients may only change these columns; the rest belong to the scheduler.
revoke insert, update on public.check_targets from anon, authenticated;
grant insert (organization_id, source, target, enabled, created_by) on public.check_targets to authenticated;
grant update (enabled, updated_at) on public.check_targets to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.check_targets;
exception when duplicate_object or undefined_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- 3) Daily invocation (pg_cron + pg_net)
-- Reads the project URL and scheduler secret from Supabase Vault
-- (names: supabase_url, scheduler_secret), falling back to the
-- app.settings.* values that 0015 uses. Does nothing if neither is set.
-- ---------------------------------------------------------------------------
create or replace function public.invoke_daily_easy_checks()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text;
  v_secret text;
begin
  begin
    select decrypted_secret into v_url from vault.decrypted_secrets where name = 'supabase_url' limit 1;
    select decrypted_secret into v_secret from vault.decrypted_secrets where name = 'scheduler_secret' limit 1;
  exception when others then
    null; -- Vault not available
  end;
  v_url := coalesce(nullif(v_url, ''), current_setting('app.settings.supabase_url', true));
  v_secret := coalesce(nullif(v_secret, ''), current_setting('app.settings.scheduler_secret', true));
  if v_url is null or v_url = '' or v_secret is null or v_secret = '' then
    return;
  end if;

  if exists (select 1 from pg_extension where extname = 'pg_net') then
    perform net.http_post(
      url := rtrim(v_url, '/') || '/functions/v1/easy-checks',
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-scheduler-secret', v_secret),
      body := '{"action":"scheduled"}'::jsonb,
      timeout_milliseconds := 120000
    );
  end if;
end;
$$;

revoke execute on function public.invoke_daily_easy_checks() from anon, authenticated, public;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    if not exists (select 1 from cron.job where jobname = 'aegis-daily-easy-checks') then
      perform cron.schedule('aegis-daily-easy-checks', '30 6 * * *', 'select public.invoke_daily_easy_checks();');
    end if;
  end if;
end $$;
