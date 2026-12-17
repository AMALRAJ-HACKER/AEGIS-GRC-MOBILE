-- 0026_control_workflow.sql
-- Working the controls day to day, for the supported frameworks:
--   1) Evidence review. Uploaded evidence counts as proof only after someone
--      other than the uploader approves it (segregation of duties). Approval
--      goes through review_evidence(); a trigger refuses approvals and
--      reviewer fields written any other way, and a replaced file goes back
--      to pending. Self-review is allowed only when the workspace has no
--      other reviewer, and is labelled as such.
--   2) Upload fingerprints move to evidence.file_sha256. Phase 3 wrote them to
--      sha256_hash, which the append-only guard and the update/delete
--      policies treat as "automated", so those uploads could no longer be
--      edited or deleted. Existing rows are moved here.
--   3) Periodic control reviews. record_control_review() writes an
--      append-only control_reviews row and sets the next due date from the
--      control's review frequency; a control gets its first due date when it
--      becomes implemented. A daily job opens a task for reviews due within
--      14 days or overdue, assigned to the control owner, and recording the
--      review closes it.
-- Requires 0013, 0021, 0023. Safe to re-run.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1) Evidence columns
-- ---------------------------------------------------------------------------
alter table public.evidence add column if not exists file_sha256 text;
alter table public.evidence add column if not exists reviewed_by uuid references public.profiles(id) on delete set null;
alter table public.evidence add column if not exists reviewed_at timestamptz;
alter table public.evidence add column if not exists review_note text;
alter table public.evidence add column if not exists self_reviewed boolean not null default false;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'evidence_file_sha256_chk') then
    alter table public.evidence add constraint evidence_file_sha256_chk
      check (file_sha256 is null or file_sha256 ~ '^[0-9a-f]{64}$');
  end if;
end $$;

-- Move upload fingerprints written to sha256_hash (manual rows only: no raw
-- payload, no account). The append-only guard is paused for this one update.
-- Only touches the trigger when such rows exist, and never fails the migration.
do $$
begin
  if exists (select 1 from public.evidence
              where source = 'manual' and raw_payload is null and account_repo_id is null
                and sha256_hash ~ '^[0-9a-f]{64}$') then
    alter table public.evidence disable trigger trg_evidence_append_only;
    update public.evidence
       set file_sha256 = coalesce(file_sha256, sha256_hash), sha256_hash = null
     where source = 'manual' and raw_payload is null and account_repo_id is null
       and sha256_hash ~ '^[0-9a-f]{64}$';
    alter table public.evidence enable trigger trg_evidence_append_only;
  end if;
exception when others then
  raise notice 'Could not move upload fingerprints (%). Those uploads stay read-only; everything else is applied.', sqlerrm;
end $$;

-- ---------------------------------------------------------------------------
-- 2) Guard: approvals only through review_evidence()
-- ---------------------------------------------------------------------------
create or replace function public.guard_evidence_review()
returns trigger language plpgsql set search_path = public as $$
declare
  v_via_review boolean := coalesce(current_setting('aegis.evidence_review', true), '') = 'on';
begin
  if not v_via_review and auth.uid() is not null then
    if new.status = 'approved' and old.status is distinct from 'approved' then
      raise exception 'Evidence is approved through the review action, by someone other than the uploader.'
        using errcode = 'insufficient_privilege';
    end if;
    if new.reviewed_by is distinct from old.reviewed_by
       or new.reviewed_at is distinct from old.reviewed_at
       or new.review_note is distinct from old.review_note
       or new.self_reviewed is distinct from old.self_reviewed then
      raise exception 'Reviewer details are recorded by the review action only.' using errcode = 'insufficient_privilege';
    end if;
  end if;

  -- A different file is a different piece of evidence: review it again.
  if new.file_path is distinct from old.file_path or new.file_sha256 is distinct from old.file_sha256 then
    if new.status in ('approved', 'rejected') then
      new.status := 'pending';
    end if;
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.review_note := null;
    new.self_reviewed := false;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_evidence_review_guard on public.evidence;
create trigger trg_evidence_review_guard before update on public.evidence
  for each row execute function public.guard_evidence_review();

-- Uploads always start pending, whatever the client sends.
create or replace function public.evidence_insert_defaults()
returns trigger language plpgsql set search_path = public as $$
begin
  if auth.uid() is not null and new.source = 'manual' then
    new.status := 'pending';
    new.reviewed_by := null;
    new.reviewed_at := null;
    new.review_note := null;
    new.self_reviewed := false;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_evidence_insert_defaults on public.evidence;
create trigger trg_evidence_insert_defaults before insert on public.evidence
  for each row execute function public.evidence_insert_defaults();

-- ---------------------------------------------------------------------------
-- 3) review_evidence()
-- ---------------------------------------------------------------------------
create or replace function public.review_evidence(p_evidence uuid, p_decision text, p_note text default null)
returns public.evidence
language plpgsql security definer set search_path = public as $$
declare
  v_ev public.evidence;
  v_uid uuid := auth.uid();
  v_role text;
  v_other_reviewers int;
  v_self boolean := false;
begin
  if v_uid is null then
    raise exception 'Sign in to review evidence.' using errcode = 'insufficient_privilege';
  end if;
  if p_decision not in ('approved', 'rejected') then
    raise exception 'Decision must be approved or rejected.' using errcode = 'invalid_parameter_value';
  end if;

  select * into v_ev from evidence where id = p_evidence for update;
  if not found then
    raise exception 'Evidence not found.' using errcode = 'no_data_found';
  end if;

  select role::text into v_role from organization_memberships
   where organization_id = v_ev.organization_id and user_id = v_uid and status = 'active';
  if v_role is null or v_role not in ('super_admin', 'org_admin', 'grc_analyst', 'auditor') then
    raise exception 'Only administrators, GRC analysts and auditors can review evidence.' using errcode = 'insufficient_privilege';
  end if;
  if v_ev.source is distinct from 'manual' then
    raise exception 'Automated evidence is approved when it is captured and cannot be reviewed again.' using errcode = 'check_violation';
  end if;
  if p_decision = 'rejected' and length(trim(coalesce(p_note, ''))) < 5 then
    raise exception 'Say why the evidence is rejected, so the owner can fix it.' using errcode = 'check_violation';
  end if;

  if v_ev.owner_id = v_uid then
    select count(*) into v_other_reviewers from organization_memberships
     where organization_id = v_ev.organization_id and status = 'active' and user_id <> v_uid
       and role in ('super_admin', 'org_admin', 'grc_analyst', 'auditor');
    if v_other_reviewers > 0 then
      raise exception 'You uploaded this evidence, so someone else must review it.' using errcode = 'insufficient_privilege';
    end if;
    v_self := true; -- nobody else can review in this workspace
  end if;

  perform set_config('aegis.evidence_review', 'on', true);
  update evidence
     set status = p_decision::evidence_status,
         reviewed_by = v_uid,
         reviewed_at = now(),
         review_note = nullif(trim(coalesce(p_note, '')), ''),
         self_reviewed = v_self,
         updated_at = now()
   where id = p_evidence
  returning * into v_ev;
  perform set_config('aegis.evidence_review', 'off', true);

  insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
  values (v_ev.organization_id, v_uid, 'evidence_' || p_decision, 'evidence', v_ev.id,
          jsonb_build_object('title', v_ev.title, 'note', v_ev.review_note, 'self_reviewed', v_self));
  return v_ev;
end;
$$;

revoke all on function public.review_evidence(uuid, text, text) from public, anon;
grant execute on function public.review_evidence(uuid, text, text) to authenticated;

-- ---------------------------------------------------------------------------
-- 4) Periodic control reviews
-- ---------------------------------------------------------------------------
alter table public.compliance_assessments add column if not exists last_reviewed_at timestamptz;
alter table public.compliance_assessments add column if not exists last_reviewed_by uuid references public.profiles(id) on delete set null;
alter table public.compliance_assessments add column if not exists next_review_due date;

create table if not exists public.control_reviews (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  assessment_id uuid not null references public.compliance_assessments(id) on delete cascade,
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz not null default now(),
  outcome text not null check (outcome in ('effective', 'needs_work')),
  note text not null check (length(trim(note)) >= 10),
  evidence_count int not null default 0,
  next_review_due date
);
create index if not exists control_reviews_assessment_idx on public.control_reviews (assessment_id, reviewed_at desc);

alter table public.control_reviews enable row level security;
grant select on public.control_reviews to authenticated;
revoke all on public.control_reviews from anon;
drop policy if exists control_reviews_member_select on public.control_reviews;
create policy control_reviews_member_select on public.control_reviews for select using (is_org_member(organization_id));
-- No insert/update/delete policies: rows are written by record_control_review() only.

create or replace function public.review_interval(p_frequency text)
returns interval language sql immutable as $$
  select case p_frequency when 'quarterly' then interval '3 months' else interval '12 months' end;
$$;

-- First due date when a control becomes implemented.
create or replace function public.set_first_review_due()
returns trigger language plpgsql set search_path = public as $$
declare
  v_freq text;
begin
  if new.status = 'implemented' and new.next_review_due is null
     and (tg_op = 'INSERT' or old.status is distinct from 'implemented') then
    select review_frequency into v_freq from framework_controls where id = new.control_id;
    new.next_review_due := (current_date + review_interval(v_freq))::date;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_assessment_first_review on public.compliance_assessments;
create trigger trg_assessment_first_review before insert or update of status on public.compliance_assessments
  for each row execute function public.set_first_review_due();

-- Implemented controls without a due date: due one interval after they were
-- last assessed, but never sooner than 14 days from today.
update public.compliance_assessments ca
   set next_review_due = greatest(
         (coalesce(ca.last_assessed_at, ca.updated_at, now())::date + review_interval(fc.review_frequency))::date,
         current_date + 14)
  from public.framework_controls fc
 where fc.id = ca.control_id and ca.status = 'implemented' and ca.next_review_due is null;

create or replace function public.record_control_review(p_assessment uuid, p_outcome text, p_note text)
returns public.control_reviews
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_a public.compliance_assessments;
  v_role text;
  v_freq text;
  v_next date;
  v_count int;
  v_row public.control_reviews;
begin
  if v_uid is null then
    raise exception 'Sign in to record a review.' using errcode = 'insufficient_privilege';
  end if;
  if p_outcome not in ('effective', 'needs_work') then
    raise exception 'Outcome must be effective or needs_work.' using errcode = 'invalid_parameter_value';
  end if;
  if length(trim(coalesce(p_note, ''))) < 10 then
    raise exception 'Describe what you checked (at least 10 characters).' using errcode = 'check_violation';
  end if;

  select * into v_a from compliance_assessments where id = p_assessment for update;
  if not found then
    raise exception 'Control not found.' using errcode = 'no_data_found';
  end if;
  select role::text into v_role from organization_memberships
   where organization_id = v_a.organization_id and user_id = v_uid and status = 'active';
  if v_role is null or (v_role not in ('super_admin', 'org_admin', 'grc_analyst', 'auditor') and v_a.owner_id is distinct from v_uid) then
    raise exception 'Only the control owner, administrators, GRC analysts and auditors can record a review.' using errcode = 'insufficient_privilege';
  end if;
  if v_a.status::text = 'not_applicable' then
    raise exception 'This control is not applicable; there is nothing to review.' using errcode = 'check_violation';
  end if;

  select review_frequency into v_freq from framework_controls where id = v_a.control_id;
  v_next := (current_date + review_interval(v_freq))::date;
  select count(*) into v_count
    from evidence_control_links l join evidence e on e.id = l.evidence_id
   where l.control_assessment_id = p_assessment and e.status = 'approved'
     and (e.expiry_date is null or e.expiry_date >= current_date);

  insert into control_reviews (organization_id, assessment_id, reviewed_by, outcome, note, evidence_count, next_review_due)
  values (v_a.organization_id, p_assessment, v_uid, p_outcome, trim(p_note), v_count, v_next)
  returning * into v_row;

  update compliance_assessments
     set last_reviewed_at = now(),
         last_reviewed_by = v_uid,
         next_review_due = v_next,
         last_assessed_at = now(),
         status = case when p_outcome = 'needs_work' and status = 'implemented' then 'needs_review'::control_status else status end,
         status_set_by = case when p_outcome = 'needs_work' and status = 'implemented' then 'manual' else status_set_by end,
         updated_at = now()
   where id = p_assessment;

  -- The review task, if one was opened, is done.
  update tasks set status = 'done', updated_at = now()
   where organization_id = v_a.organization_id and automation_key like 'review:' || p_assessment::text || ':%'
     and status::text in ('todo', 'in_progress', 'blocked', 'pending_review');

  insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
  values (v_a.organization_id, v_uid, 'control_reviewed', 'control', p_assessment,
          jsonb_build_object('outcome', p_outcome, 'next_review_due', v_next, 'approved_evidence', v_count));
  return v_row;
end;
$$;

revoke all on function public.record_control_review(uuid, text, text) from public, anon;
grant execute on function public.record_control_review(uuid, text, text) to authenticated;

-- Opens a task for each control review due within 14 days or overdue.
create or replace function public.sync_review_tasks(p_org uuid default null)
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_n int := 0;
begin
  if p_org is not null and auth.uid() is not null and not is_org_member(p_org) then
    raise exception 'Not a member of this organization.' using errcode = 'insufficient_privilege';
  end if;
  if p_org is null and auth.uid() is not null then
    raise exception 'Organization required.' using errcode = 'invalid_parameter_value';
  end if;

  insert into tasks (organization_id, title, description, status, priority, assigned_to, owner_id, due_date, linked_control_id, automation_key)
  select ca.organization_id,
         left('Review control ' || fc.control_id || ': ' || fc.title, 200),
         'Periodic review due ' || to_char(ca.next_review_due, 'DD Mon YYYY')
           || '. Check the control still works as described and its evidence is current, then record the review on the control page.',
         'todo',
         case when ca.next_review_due < current_date then 'high'::task_priority else 'medium'::task_priority end,
         ca.owner_id, ca.owner_id, ca.next_review_due, ca.id,
         'review:' || ca.id::text || ':' || ca.next_review_due::text
    from compliance_assessments ca
    join framework_controls fc on fc.id = ca.control_id
   where (p_org is null or ca.organization_id = p_org)
     and ca.next_review_due is not null
     and ca.next_review_due <= current_date + 14
     and ca.status::text <> 'not_applicable'
     and fc.retired_at is null
     and not exists (
       select 1 from tasks t
        where t.organization_id = ca.organization_id
          and t.automation_key = 'review:' || ca.id::text || ':' || ca.next_review_due::text);
  get diagnostics v_n = row_count;
  return v_n;
end;
$$;

revoke all on function public.sync_review_tasks(uuid) from public, anon;
grant execute on function public.sync_review_tasks(uuid) to authenticated;

do $$
begin
  perform cron.unschedule('aegis-daily-review-tasks');
exception when others then null;
end $$;
do $$
begin
  perform cron.schedule('aegis-daily-review-tasks', '0 3 * * *', 'select public.sync_review_tasks(null);');
exception when others then
  raise notice 'pg_cron not available: review tasks are created when someone opens My Work.';
end $$;
