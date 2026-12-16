-- 0024_dpdp_certin_automation.sql
-- Automated checks now feed DPDP and CERT-In controls, not only SOC 2.
--   1) check_control_crosswalk: which checks support which DPDP / CERT-In
--      control, and why. When a check result is saved for its SOC 2 control,
--      a trigger records the same result (same evidence) for each crosswalk
--      control. Works for every scan source (domain, GitHub, AWS) without
--      changing or redeploying the Edge Functions.
--   2) check_results.control_id is resolved for any code of a supported
--      ("core") framework, so a check can link straight to a CERT-In control
--      (the new dom-clock-sync check links to CI-4).
--   3) framework_controls.automation_coverage: 'partial' marks controls that
--      checks can only partly prove (DPDP s.8(5) needs far more than HTTPS).
--      Automation still flags failures on them, but never marks them
--      Implemented by itself, and the readiness score does not treat passing
--      checks alone as proof for them.
-- Requires 0021 and 0023. Safe to re-run.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1) Coverage column
-- ---------------------------------------------------------------------------
alter table public.framework_controls add column if not exists automation_coverage text;
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'framework_controls_automation_coverage_chk') then
    alter table public.framework_controls add constraint framework_controls_automation_coverage_chk
      check (automation_coverage is null or automation_coverage in ('full', 'partial'));
  end if;
end $$;

update public.framework_controls fc set automation_coverage = 'partial'
  from public.frameworks f
 where fc.framework_id = f.id
   and ((f.slug = 'dpdp-act' and fc.control_id in ('DPDP-S8(5)', 'DPDP-S8-LOGS'))
     or (f.slug = 'cert-in' and fc.control_id in ('CI-2', 'CI-4')))
   and fc.automation_coverage is distinct from 'partial';

-- ---------------------------------------------------------------------------
-- 2) New check: public web server clock in sync (CERT-In Direction i)
-- ---------------------------------------------------------------------------
insert into public.controls_checks (id, version, source, title, description, linked_control_ids, severity)
values ('dom-clock-sync', 1, 'domain', 'Web server clock synchronised',
        'The HTTP Date header from the site is within 30 seconds of true time, indicating NTP synchronisation.',
        array['CI-4'], 'medium')
on conflict (id) do update set
  version = excluded.version, source = excluded.source, title = excluded.title,
  description = excluded.description, linked_control_ids = excluded.linked_control_ids,
  severity = excluded.severity, is_active = true, updated_at = now();

-- ---------------------------------------------------------------------------
-- 3) Crosswalk
-- ---------------------------------------------------------------------------
create table if not exists public.check_control_crosswalk (
  check_id text not null references public.controls_checks(id) on delete cascade,
  control_code text not null,
  rationale text not null,
  primary key (check_id, control_code)
);
alter table public.check_control_crosswalk enable row level security;
drop policy if exists check_control_crosswalk_read on public.check_control_crosswalk;
create policy check_control_crosswalk_read on public.check_control_crosswalk for select using (true);

-- Keep in sync with src/lib/checkEngine/crosswalk.ts (a unit test compares them).
insert into public.check_control_crosswalk (check_id, control_code, rationale)
select v.check_id, v.control_code, v.rationale
from (values
  ('dom-https-valid',            'DPDP-S8(5)',   'Encrypts personal data in transit to the website (Rule 6 encryption).'),
  ('dom-http-redirect',          'DPDP-S8(5)',   'No personal data is collected over unencrypted HTTP (Rule 6 encryption).'),
  ('dom-hsts',                   'DPDP-S8(5)',   'Browsers cannot be downgraded to unencrypted HTTP (Rule 6 encryption).'),
  ('dom-no-exposed-files',       'DPDP-S8(5)',   'Source code and secrets that guard personal data are not publicly downloadable.'),
  ('gh-secret-scanning',         'DPDP-S8(5)',   'Leaked credentials that could expose personal data are detected.'),
  ('gh-push-protection',         'DPDP-S8(5)',   'Credentials are blocked before they reach the repository.'),
  ('gh-dependabot-alerts',       'DPDP-S8(5)',   'Known vulnerabilities in software that processes personal data are reported.'),
  ('gh-no-critical-vulns',       'DPDP-S8(5)',   'No open critical or high vulnerabilities in code that processes personal data.'),
  ('gh-org-2fa',                 'DPDP-S8(5)',   'Access to source code is protected by two-factor authentication (Rule 6 access control).'),
  ('aws-root-mfa',               'DPDP-S8(5)',   'The cloud root account is protected by MFA (Rule 6 access control).'),
  ('aws-iam-users-mfa',          'DPDP-S8(5)',   'Cloud console users are protected by MFA (Rule 6 access control).'),
  ('aws-s3-public-access-block', 'DPDP-S8(5)',   'Storage buckets cannot be made public by mistake.'),
  ('aws-ebs-s3-encryption',      'DPDP-S8(5)',   'Personal data at rest in cloud storage is encrypted (Rule 6 encryption).'),
  ('aws-cloudtrail-enabled',     'DPDP-S8(5)',   'Cloud activity is logged so breaches can be detected and investigated (Rule 6 logging).'),
  ('aws-cloudtrail-enabled',     'DPDP-S8-LOGS', 'Cloud activity logs are being recorded; confirm the trail bucket keeps them for at least one year.'),
  ('aws-cloudtrail-enabled',     'CI-2',         'Cloud activity logs are being recorded; confirm the trail bucket keeps them for at least 180 days.')
) as v(check_id, control_code, rationale)
where exists (select 1 from public.controls_checks c where c.id = v.check_id)
on conflict (check_id, control_code) do update set rationale = excluded.rationale;

-- ---------------------------------------------------------------------------
-- 4) Resolve control_id for any supported-framework code
-- ---------------------------------------------------------------------------
create or replace function public.resolve_check_result_control()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.control_id is null and new.control_code is not null then
    select fc.id into new.control_id
      from framework_controls fc
      join frameworks f on f.id = fc.framework_id
     where f.support_level = 'core' and fc.retired_at is null and fc.control_id = new.control_code
     limit 1;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_check_results_resolve_control on public.check_results;
create trigger trg_check_results_resolve_control
  before insert on public.check_results
  for each row execute function public.resolve_check_result_control();

-- ---------------------------------------------------------------------------
-- 5) Copy each new result to its crosswalk controls. Rows this trigger
--    inserts carry the crosswalk codes already, so the nested firing finds
--    nothing left to copy and returns early. Named "zz" so it fires after
--    trg_check_results_drive_compliance: remediation tasks stay attached to
--    the original SOC 2 control.
-- ---------------------------------------------------------------------------
create or replace function public.copy_check_results_to_crosswalk()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- A statement trigger also fires for an insert of zero rows, so stop when
  -- nothing in this batch has a crosswalk control still to be copied.
  if not exists (
    select 1 from new_rows n
      join check_control_crosswalk x on x.check_id = n.check_id
     where not exists (
       select 1 from new_rows d
        where d.check_id = n.check_id and d.evidence_id = n.evidence_id and d.control_code = x.control_code)
  ) then
    return null;
  end if;

  insert into check_results (organization_id, check_id, result, evidence_id, control_id, control_code,
                             rule_version, reason, evaluated_at, evaluated_by)
  select distinct on (n.organization_id, n.check_id, n.evidence_id, x.control_code)
         n.organization_id, n.check_id, n.result, n.evidence_id, null, x.control_code,
         n.rule_version, n.reason, n.evaluated_at, n.evaluated_by
    from new_rows n
    join check_control_crosswalk x on x.check_id = n.check_id
   where not exists (
     select 1 from new_rows d
      where d.check_id = n.check_id and d.evidence_id = n.evidence_id and d.control_code = x.control_code)
     and not exists (
     select 1 from check_results e
      where e.check_id = n.check_id and e.evidence_id = n.evidence_id and e.control_code = x.control_code)
   order by n.organization_id, n.check_id, n.evidence_id, x.control_code, n.evaluated_at desc;
  return null;
end;
$$;

drop trigger if exists trg_check_results_zz_crosswalk on public.check_results;
create trigger trg_check_results_zz_crosswalk
  after insert on public.check_results
  referencing new table as new_rows
  for each statement execute function public.copy_check_results_to_crosswalk();

-- ---------------------------------------------------------------------------
-- 6) apply_check_results_to_compliance (from 0021) — unchanged except that
--    automation never promotes a partial-coverage control to Implemented.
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
  v_partial boolean;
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
    -- Controls whose checks only partly cover them (automation_coverage =
    -- 'partial', e.g. DPDP s.8(5)) are never promoted by automation: passing
    -- checks are supporting evidence, a person still decides "implemented".
    select coalesce(fc.automation_coverage, 'full') = 'partial' into v_partial
      from framework_controls fc where fc.id = r.control_id;
    v_new_status := v_status;
    if v_auto = 'failing' and v_status = 'implemented' then
      v_new_status := 'needs_review';
    elsif v_auto = 'passing' and not coalesce(v_partial, false) and (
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
