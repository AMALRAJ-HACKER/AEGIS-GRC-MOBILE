-- 0015_scheduled_scans_and_drift_alerts.sql
-- Scheduled daily compliance scans via GitHub App (installation_id only — zero secrets in DB)
-- and automatic "Failed since yesterday" regression notifications when a check drops from pass -> fail.
-- Safe to re-run (idempotent).

-- ---------------------------------------------------------------------------
-- 1) scan_schedules (non-secret GitHub App installation metadata only)
-- ---------------------------------------------------------------------------
create table if not exists scan_schedules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  provider text not null default 'github_app' check (provider in ('github_app')),
  installation_id bigint not null check (installation_id > 0),
  owner text not null,
  repo text not null,
  github_org text,
  cadence text not null default 'daily' check (cadence in ('daily')),
  enabled boolean not null default true,
  last_run_at timestamptz,
  next_run_at timestamptz not null default (now() + interval '1 day'),
  last_status text check (last_status in ('pass', 'fail', 'unknown', 'error')),
  last_error text,
  created_by uuid references profiles(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, provider, owner, repo)
);

create index if not exists scan_schedules_due_idx
  on scan_schedules (enabled, next_run_at)
  where enabled = true;

alter table scan_schedules enable row level security;

drop policy if exists "scan_schedules_select_member" on scan_schedules;
create policy "scan_schedules_select_member" on scan_schedules
  for select using (is_org_member(organization_id));

drop policy if exists "scan_schedules_admin_write" on scan_schedules;
create policy "scan_schedules_admin_write" on scan_schedules
  for all
  using (is_org_admin(organization_id))
  with check (is_org_admin(organization_id));

-- ---------------------------------------------------------------------------
-- 2) Audit log trigger for schedule changes
-- ---------------------------------------------------------------------------
create or replace function public.audit_scan_schedule_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'INSERT' then
    insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
    values (
      new.organization_id,
      coalesce(auth.uid(), new.created_by),
      'scan_schedule_created',
      'system',
      new.id,
      jsonb_build_object(
        'provider', new.provider,
        'installation_id', new.installation_id,
        'target', new.owner || '/' || new.repo,
        'cadence', new.cadence,
        'enabled', new.enabled
      )
    );
    return new;
  elsif tg_op = 'UPDATE' then
    if new.enabled is distinct from old.enabled
       or new.installation_id is distinct from old.installation_id
       or new.owner is distinct from old.owner
       or new.repo is distinct from old.repo then
      insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
      values (
        new.organization_id,
        coalesce(auth.uid(), new.created_by),
        'scan_schedule_updated',
        'system',
        new.id,
        jsonb_build_object(
          'installation_id', new.installation_id,
          'target', new.owner || '/' || new.repo,
          'enabled', new.enabled
        )
      );
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
    values (
      old.organization_id,
      auth.uid(),
      'scan_schedule_deleted',
      'system',
      old.id,
      jsonb_build_object('target', old.owner || '/' || old.repo)
    );
    return old;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_audit_scan_schedule_change on scan_schedules;
create trigger trg_audit_scan_schedule_change
  after insert or update or delete on scan_schedules
  for each row execute function public.audit_scan_schedule_change();

-- ---------------------------------------------------------------------------
-- 3) "Failed since yesterday" regression notifications on check_results insert
-- ---------------------------------------------------------------------------
create or replace function public.trg_notify_check_regression()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_prev_result text;
  v_prev_at timestamptz;
  v_assessment_id uuid;
  v_owner_id uuid;
  v_recipient record;
  v_title text;
  v_body text;
begin
  -- Only notify on actual failures
  if new.result <> 'fail' then
    return new;
  end if;

  -- Find the immediately preceding evaluation for this check + control in the org
  select cr.result, cr.evaluated_at
    into v_prev_result, v_prev_at
  from check_results cr
  where cr.organization_id = new.organization_id
    and cr.check_id = new.check_id
    and cr.control_code = new.control_code
    and cr.id <> new.id
    and cr.evaluated_at < new.evaluated_at
  order by cr.evaluated_at desc, cr.created_at desc
  limit 1;

  -- Trigger ONLY on a pass -> fail regression within 48h ("unknown" is never a pass)
  if v_prev_result is distinct from 'pass' or v_prev_at < (new.evaluated_at - interval '48 hours') then
    return new;
  end if;

  -- Resolve assessment / owner if present
  if new.control_id is not null then
    select ca.id, ca.owner_id
      into v_assessment_id, v_owner_id
    from compliance_assessments ca
    where ca.organization_id = new.organization_id
      and ca.control_id = new.control_id
    limit 1;
  end if;

  v_title := 'Failed since yesterday: ' || new.control_code || ' (' || new.check_id || ')';
  v_body := coalesce(new.reason, 'Control check regressed from pass to fail.');

  -- Notify active admins, analysts, IT security, plus the control owner
  for v_recipient in
    select distinct m.user_id
    from organization_memberships m
    where m.organization_id = new.organization_id
      and m.status = 'active'
      and (
        m.role in ('super_admin', 'org_admin', 'grc_analyst', 'it_security')
        or m.user_id = v_owner_id
      )
  loop
    perform public.notify_user(
      v_recipient.user_id,
      new.organization_id,
      'check_regressed',
      v_title,
      v_body,
      'control',
      coalesce(v_assessment_id, new.control_id, new.evidence_id),
      'risk_changes',
      20
    );
  end loop;

  return new;
end;
$$;

drop trigger if exists trg_check_results_regression_notify on check_results;
create trigger trg_check_results_regression_notify
  after insert on check_results
  for each row execute function public.trg_notify_check_regression();

-- ---------------------------------------------------------------------------
-- 4) Realtime + pg_cron daily invocation (if pg_cron / pg_net available)
-- ---------------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table scan_schedules;
exception when duplicate_object then null;
end $$;

create or replace function public.invoke_daily_scheduled_scans()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_url text := current_setting('app.settings.supabase_url', true);
  v_secret text := current_setting('app.settings.scheduler_secret', true);
begin
  if v_url is null or v_url = '' or v_secret is null or v_secret = '' then
    return;
  end if;

  if exists (select 1 from pg_extension where extname = 'pg_net') then
    perform net.http_post(
      url := v_url || '/functions/v1/run-scheduled-scans',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-scheduler-secret', v_secret
      ),
      body := '{"mode":"daily"}'::jsonb
    );
  end if;
end;
$$;

revoke execute on function public.invoke_daily_scheduled_scans() from anon, public;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    execute $q$
      select cron.schedule(
        'aegis-daily-scheduled-scans',
        '0 6 * * *',
        'select public.invoke_daily_scheduled_scans();'
      )
      where not exists (select 1 from cron.job where jobname = 'aegis-daily-scheduled-scans')
    $q$;
  end if;
end;
$$;
