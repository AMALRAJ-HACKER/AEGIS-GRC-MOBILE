-- 0021_checks_drive_compliance.sql
-- Turns automated check results into compliance work, for every check source
-- (domain, GitHub, AWS):
--   * A failing check opens one remediation task per (check, target), assigned to
--     the linked control's owner. When the check passes again, the task closes
--     itself with a comment pointing at the evidence.
--   * Each linked control gets an automated status (passing / failing / partial).
--     All recent results pass → the control moves to "implemented".
--     Any result fails → an "implemented" control drops to "needs_review".
--     "non_compliant" and "not_applicable" are never touched, and a
--     "needs_review" set by a person is never overridden.
-- Only results from the last 30 days count, so a target nobody scans any more
-- stops affecting the control.
-- Requires 0013 (check engine) and 0019 (easy-setup checks). Safe to re-run.

-- Resolve unqualified table names in public, whatever the SQL Editor's search_path is.
set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1) Columns
-- ---------------------------------------------------------------------------
alter table public.controls_checks add column if not exists severity text not null default 'medium';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'controls_checks_severity_chk') then
    alter table public.controls_checks add constraint controls_checks_severity_chk
      check (severity in ('critical', 'high', 'medium', 'low'));
  end if;
end $$;

update public.controls_checks c set severity = v.severity, updated_at = now()
from (values
  ('gh-branch-protection','high'), ('gh-pr-approvals','high'), ('gh-org-2fa','critical'),
  ('aws-root-mfa','critical'), ('aws-iam-users-mfa','high'), ('aws-s3-public-access-block','critical'),
  ('aws-cloudtrail-enabled','high'), ('aws-ebs-s3-encryption','high'), ('aws-access-keys-age-90d','medium'),
  ('aws-sg-ssh-open','critical'),
  ('dom-https-valid','critical'), ('dom-http-redirect','high'), ('dom-hsts','medium'), ('dom-security-headers','medium'),
  ('dom-spf','high'), ('dom-dmarc','high'), ('dom-dnssec','low'), ('dom-security-txt','low'), ('dom-no-exposed-files','critical'),
  ('gh-secret-scanning','high'), ('gh-push-protection','high'), ('gh-dependabot-alerts','high'), ('gh-no-critical-vulns','critical'),
  ('gh-dependabot-config','medium'), ('gh-security-policy','low'), ('gh-codeowners','medium'), ('gh-force-push-blocked','high'),
  ('gh-actions-readonly-token','medium')
) as v(id, severity)
where c.id = v.id and c.severity is distinct from v.severity;

alter table public.compliance_assessments add column if not exists automated_status text;
alter table public.compliance_assessments add column if not exists automated_at timestamptz;
alter table public.compliance_assessments add column if not exists status_set_by text not null default 'manual';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'compliance_assessments_automated_status_chk') then
    alter table public.compliance_assessments add constraint compliance_assessments_automated_status_chk
      check (automated_status is null or automated_status in ('passing', 'failing', 'partial'));
  end if;
  if not exists (select 1 from pg_constraint where conname = 'compliance_assessments_status_set_by_chk') then
    alter table public.compliance_assessments add constraint compliance_assessments_status_set_by_chk
      check (status_set_by in ('manual', 'automation'));
  end if;
end $$;

alter table public.tasks add column if not exists automation_key text;
create unique index if not exists tasks_open_automation_key_uidx
  on public.tasks (organization_id, automation_key)
  where automation_key is not null and status in ('todo', 'in_progress', 'blocked', 'pending_review');

create index if not exists check_results_org_controlid_idx
  on public.check_results (organization_id, control_id, evaluated_at desc)
  where control_id is not null;

-- ---------------------------------------------------------------------------
-- 2) A status change made by a person is recorded as manual
-- ---------------------------------------------------------------------------
create or replace function public.mark_manual_status_change()
returns trigger
language plpgsql
as $$
begin
  if new.status is distinct from old.status
     and coalesce(current_setting('aegis.automation', true), '') <> 'on' then
    new.status_set_by := 'manual';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_assessment_manual_status on public.compliance_assessments;
create trigger trg_assessment_manual_status
  before update on public.compliance_assessments
  for each row execute function public.mark_manual_status_change();

-- ---------------------------------------------------------------------------
-- 3) Apply each batch of check results
-- ---------------------------------------------------------------------------
create or replace function public.apply_check_results_to_compliance()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  r record;
  v_key text;
  v_task uuid;
  v_assess_id uuid;
  v_owner uuid;
  v_status text;
  v_new_status text;
  v_auto text;
  v_fail int;
  v_pass int;
  v_total int;
  v_due int;
begin
  -- 3a) Remediation tasks: one per (organization, check, target) in this batch
  for r in
    select distinct on (n.organization_id, n.check_id, e.account_repo_id)
      n.organization_id, n.check_id, n.result, n.reason, n.evidence_id, n.evaluated_by, n.evaluated_at,
      coalesce(e.account_repo_id, 'unknown target') as target,
      c.title, c.severity
    from new_rows n
    join evidence e on e.id = n.evidence_id
    join controls_checks c on c.id = n.check_id
    order by n.organization_id, n.check_id, e.account_repo_id, n.evaluated_at desc
  loop
    v_key := 'check:' || r.check_id || ':' || r.target;
    select t.id into v_task
    from tasks t
    where t.organization_id = r.organization_id
      and t.automation_key = v_key
      and t.status in ('todo', 'in_progress', 'blocked', 'pending_review')
    limit 1;

    if r.result = 'fail' and v_task is null then
      select ca.id, ca.owner_id into v_assess_id, v_owner
      from compliance_assessments ca
      where ca.organization_id = r.organization_id
        and ca.control_id in (
          select n2.control_id from new_rows n2
          where n2.check_id = r.check_id and n2.evidence_id = r.evidence_id and n2.control_id is not null
        )
      order by ca.owner_id nulls last
      limit 1;

      v_due := case r.severity when 'critical' then 7 when 'high' then 14 when 'medium' then 30 else 60 end;
      begin
        insert into tasks (organization_id, title, description, status, priority, owner_id, assigned_to,
                           due_date, linked_control_id, created_by, automation_key)
        values (
          r.organization_id,
          left('Fix: ' || r.title || ' (' || r.target || ')', 200),
          coalesce(r.reason, 'Automated check failed.')
            || E'\n\nOpened automatically by AEGIS automated checks. See Automated Checks for the fix. '
            || 'This task closes itself when the check passes again.',
          'todo',
          r.severity::task_priority,
          v_owner,
          v_owner,
          current_date + v_due,
          v_assess_id,
          r.evaluated_by,
          v_key
        );
      exception when unique_violation then
        null; -- another batch opened it at the same moment
      end;
      v_assess_id := null;
      v_owner := null;

    elsif r.result = 'pass' and v_task is not null then
      update tasks set status = 'done', updated_at = now() where id = v_task;
      insert into task_comments (task_id, user_id, comment)
      values (v_task, r.evaluated_by,
        'Closed automatically: the check passed on ' || to_char(r.evaluated_at at time zone 'UTC', 'YYYY-MM-DD HH24:MI') ||
        ' UTC (evidence ' || r.evidence_id || ').');
    end if;
  end loop;

  -- 3b) Control status from the latest result of every (check, target) on that control
  perform set_config('aegis.automation', 'on', true);
  for r in
    select distinct n.organization_id, n.control_id from new_rows n where n.control_id is not null
  loop
    select ca.id, ca.status::text into v_assess_id, v_status
    from compliance_assessments ca
    where ca.organization_id = r.organization_id and ca.control_id = r.control_id;
    if v_assess_id is null then
      continue; -- framework not activated for this organization
    end if;

    select count(*) filter (where l.result = 'fail'), count(*) filter (where l.result = 'pass'), count(*)
      into v_fail, v_pass, v_total
    from (
      select distinct on (cr.check_id, e.account_repo_id) cr.result
      from check_results cr
      join evidence e on e.id = cr.evidence_id
      where cr.organization_id = r.organization_id
        and cr.control_id = r.control_id
        and cr.evaluated_at > now() - interval '30 days'
      order by cr.check_id, e.account_repo_id, cr.evaluated_at desc, cr.created_at desc
    ) l;

    v_auto := case when v_fail > 0 then 'failing' when v_total > 0 and v_pass = v_total then 'passing' else 'partial' end;
    v_new_status := v_status;
    if v_auto = 'failing' and v_status = 'implemented' then
      v_new_status := 'needs_review';
    elsif v_auto = 'passing' and (
      v_status in ('not_started', 'in_progress')
      or (v_status = 'needs_review' and exists (
        select 1 from compliance_assessments x where x.id = v_assess_id and x.status_set_by = 'automation'))
    ) then
      v_new_status := 'implemented';
    end if;

    update compliance_assessments
    set automated_status = v_auto,
        automated_at = now(),
        status = v_new_status::control_status,
        status_set_by = case when v_new_status <> v_status then 'automation' else status_set_by end,
        last_assessed_at = now(),
        updated_at = now()
    where id = v_assess_id;

    if v_new_status <> v_status then
      insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
      values (r.organization_id, null, 'control_status_automated', 'compliance_assessment', v_assess_id,
        jsonb_build_object('from', v_status, 'to', v_new_status, 'automated_status', v_auto,
                           'passing', v_pass, 'failing', v_fail, 'total', v_total));
    end if;
    v_assess_id := null;
  end loop;
  perform set_config('aegis.automation', 'off', true);

  return null;
end;
$$;

drop trigger if exists trg_check_results_drive_compliance on public.check_results;
create trigger trg_check_results_drive_compliance
  after insert on public.check_results
  referencing new table as new_rows
  for each statement execute function public.apply_check_results_to_compliance();
