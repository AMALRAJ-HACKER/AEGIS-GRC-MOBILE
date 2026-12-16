-- 0027_policies.sql
-- Policy library for the supported frameworks.
--   policy_profiles  company details used to fill the templates
--   policies         one per template per organisation, with the controls
--                    the approved policy is evidence for
--   policy_versions  draft -> submitted -> approved | rejected; approved and
--                    superseded versions are immutable
-- approve_policy_version() enforces segregation of duties (approver is not
-- the author unless nobody else can approve; then it is labelled), checks the
-- content fingerprint, supersedes the previous version and publishes the
-- policy as approved evidence (source 'policy', append-only) linked to its
-- controls, replacing the previous version's links. Approved policies are due
-- for review after 12 months.
-- Requires 0026. Safe to re-run.

set search_path = public, extensions;

create table if not exists public.policy_profiles (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  answers jsonb not null default '{}'::jsonb,
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table if not exists public.policies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  template_key text not null check (template_key ~ '^[a-z0-9-]{3,60}$'),
  title text not null check (length(trim(title)) between 3 and 200),
  control_codes text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'in_review', 'approved', 'retired')),
  current_version int,
  owner_id uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  review_due date,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, template_key)
);

create table if not exists public.policy_versions (
  id uuid primary key default gen_random_uuid(),
  policy_id uuid not null references public.policies(id) on delete cascade,
  organization_id uuid not null references public.organizations(id) on delete cascade,
  version int not null check (version > 0),
  content text not null check (length(content) between 50 and 200000),
  content_sha256 text,
  answers jsonb,
  change_summary text,
  status text not null default 'draft' check (status in ('draft', 'submitted', 'approved', 'rejected', 'superseded')),
  authored_by uuid references public.profiles(id) on delete set null default auth.uid(),
  submitted_at timestamptz,
  approved_by uuid references public.profiles(id) on delete set null,
  approved_at timestamptz,
  self_approved boolean not null default false,
  review_note text,
  evidence_id uuid references public.evidence(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (policy_id, version)
);
create index if not exists policy_versions_policy_idx on public.policy_versions (policy_id, version desc);

-- ---------------------------------------------------------------------------
-- RLS: members read and draft; only the RPCs approve.
-- ---------------------------------------------------------------------------
alter table public.policy_profiles enable row level security;
alter table public.policies enable row level security;
alter table public.policy_versions enable row level security;

grant select, insert, update on public.policy_profiles to authenticated;
grant select, insert, update on public.policies to authenticated;
grant select, insert, update on public.policy_versions to authenticated;
grant delete on public.policies to authenticated;
revoke all on public.policy_profiles, public.policies, public.policy_versions from anon;

drop policy if exists policy_profiles_member on public.policy_profiles;
create policy policy_profiles_member on public.policy_profiles for all
  using (is_org_member(organization_id)) with check (is_org_member(organization_id));

drop policy if exists policies_member_select on public.policies;
create policy policies_member_select on public.policies for select using (is_org_member(organization_id));
drop policy if exists policies_member_insert on public.policies;
create policy policies_member_insert on public.policies for insert with check (is_org_member(organization_id));
drop policy if exists policies_member_update on public.policies;
create policy policies_member_update on public.policies for update
  using (is_org_member(organization_id)) with check (is_org_member(organization_id));
-- Only never-approved policies can be deleted, by administrators.
drop policy if exists policies_admin_delete on public.policies;
create policy policies_admin_delete on public.policies for delete
  using (is_org_admin(organization_id) and current_version is null);

drop policy if exists policy_versions_member_select on public.policy_versions;
create policy policy_versions_member_select on public.policy_versions for select using (is_org_member(organization_id));
drop policy if exists policy_versions_member_insert on public.policy_versions;
create policy policy_versions_member_insert on public.policy_versions for insert
  with check (is_org_member(organization_id) and status = 'draft');
drop policy if exists policy_versions_member_update on public.policy_versions;
create policy policy_versions_member_update on public.policy_versions for update
  using (is_org_member(organization_id) and status in ('draft', 'rejected', 'submitted'))
  with check (is_org_member(organization_id));

-- ---------------------------------------------------------------------------
-- Guards
-- ---------------------------------------------------------------------------
create or replace function public.policy_versions_guard()
returns trigger language plpgsql set search_path = public, extensions as $$
declare
  v_rpc boolean := coalesce(current_setting('aegis.policy_rpc', true), '') = 'on';
begin
  if tg_op = 'INSERT' then
    if not v_rpc and new.status <> 'draft' then
      raise exception 'New policy versions start as drafts.' using errcode = 'check_violation';
    end if;
    new.organization_id := (select organization_id from policies where id = new.policy_id);
    new.content_sha256 := encode(digest(convert_to(new.content, 'UTF8'), 'sha256'), 'hex');
    new.authored_by := coalesce(new.authored_by, auth.uid());
    return new;
  end if;

  new.policy_id := old.policy_id;
  new.organization_id := old.organization_id;
  new.version := old.version;
  new.authored_by := old.authored_by;
  new.created_at := old.created_at;

  if not v_rpc then
    if old.status in ('approved', 'superseded') then
      raise exception 'Approved policy versions cannot be changed. Start a revision instead.' using errcode = 'check_violation';
    end if;
    if new.status in ('approved', 'superseded') or new.approved_by is distinct from old.approved_by
       or new.approved_at is distinct from old.approved_at or new.evidence_id is distinct from old.evidence_id
       or new.self_approved is distinct from old.self_approved then
      raise exception 'Policies are approved through the approval action.' using errcode = 'insufficient_privilege';
    end if;
    if old.status = 'submitted' and new.content is distinct from old.content then
      raise exception 'This version is waiting for approval. Withdraw it to edit.' using errcode = 'check_violation';
    end if;
    if new.status = 'rejected' and old.status is distinct from 'rejected' then
      raise exception 'Policies are rejected through the approval action.' using errcode = 'insufficient_privilege';
    end if;
    -- Editing a rejected version reopens it as a draft.
    if old.status = 'rejected' and new.content is distinct from old.content then
      new.status := 'draft';
    end if;
    if new.status = 'submitted' and old.status is distinct from 'submitted' then
      if new.content ~ '\[\[[^\]]+\]\]' then
        raise exception 'Fill in every [[placeholder]] before submitting.' using errcode = 'check_violation';
      end if;
      new.submitted_at := now();
    end if;
  end if;

  new.content_sha256 := encode(digest(convert_to(new.content, 'UTF8'), 'sha256'), 'hex');
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_policy_versions_guard on public.policy_versions;
create trigger trg_policy_versions_guard before insert or update on public.policy_versions
  for each row execute function public.policy_versions_guard();

create or replace function public.policies_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' and coalesce(current_setting('aegis.policy_rpc', true), '') <> 'on' and auth.uid() is not null then
    new.organization_id := old.organization_id;
    new.template_key := old.template_key;
    -- Status follows the versions (set by the approval actions); people may only retire or reinstate.
    if new.status is distinct from old.status
       and not (new.status = 'retired' or (old.status = 'retired' and new.status = case when old.current_version is null then 'draft' else 'approved' end)) then
      raise exception 'Policy status follows its versions.' using errcode = 'insufficient_privilege';
    end if;
    new.current_version := old.current_version;
    new.approved_at := old.approved_at;
    new.review_due := old.review_due;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_policies_guard on public.policies;
create trigger trg_policies_guard before update on public.policies
  for each row execute function public.policies_guard();

-- Policy evidence is created only by approve_policy_version().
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
  if new.source = 'policy' and coalesce(current_setting('aegis.policy_rpc', true), '') <> 'on' then
    raise exception 'Policy evidence is published by approving the policy.' using errcode = 'insufficient_privilege';
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Approval
-- ---------------------------------------------------------------------------
create or replace function public.approve_policy_version(p_version uuid, p_file_path text, p_note text default null)
returns public.policy_versions
language plpgsql security definer set search_path = public, extensions as $$
declare
  v_uid uuid := auth.uid();
  v_v public.policy_versions;
  v_p public.policies;
  v_role text;
  v_others int;
  v_self boolean := false;
  v_prev public.policy_versions;
  v_ev uuid;
  v_linked int := 0;
begin
  if v_uid is null then
    raise exception 'Sign in to approve policies.' using errcode = 'insufficient_privilege';
  end if;
  select * into v_v from policy_versions where id = p_version for update;
  if not found then raise exception 'Policy version not found.' using errcode = 'no_data_found'; end if;
  select * into v_p from policies where id = v_v.policy_id for update;

  select role::text into v_role from organization_memberships
   where organization_id = v_v.organization_id and user_id = v_uid and status = 'active';
  if v_role is null or v_role not in ('super_admin', 'org_admin', 'grc_analyst', 'management') then
    raise exception 'Only administrators, GRC analysts and management can approve policies.' using errcode = 'insufficient_privilege';
  end if;
  if v_v.status <> 'submitted' then
    raise exception 'Only a version submitted for approval can be approved.' using errcode = 'check_violation';
  end if;
  if v_v.content_sha256 is distinct from encode(digest(convert_to(v_v.content, 'UTF8'), 'sha256'), 'hex') then
    raise exception 'The policy text does not match its fingerprint. Resubmit it.' using errcode = 'data_corrupted';
  end if;
  if p_file_path is null or split_part(p_file_path, '/', 1) <> v_v.organization_id::text then
    raise exception 'Invalid file location.' using errcode = 'invalid_parameter_value';
  end if;

  if v_v.authored_by = v_uid then
    select count(*) into v_others from organization_memberships
     where organization_id = v_v.organization_id and status = 'active' and user_id <> v_uid
       and role in ('super_admin', 'org_admin', 'grc_analyst', 'management');
    if v_others > 0 then
      raise exception 'You wrote this version, so someone else must approve it.' using errcode = 'insufficient_privilege';
    end if;
    v_self := true;
  end if;

  perform set_config('aegis.policy_rpc', 'on', true);

  -- Previous approved version is superseded; its evidence stops counting here.
  select * into v_prev from policy_versions where policy_id = v_v.policy_id and status = 'approved' for update;
  if found then
    update policy_versions set status = 'superseded' where id = v_prev.id;
    if v_prev.evidence_id is not null then
      delete from evidence_control_links where evidence_id = v_prev.evidence_id;
    end if;
  end if;

  insert into evidence (organization_id, title, description, type, file_path, mime_type, owner_id, status, source,
                        raw_payload, account_repo_id, sha256_hash, captured_at, reviewed_by, reviewed_at, self_reviewed, review_note)
  values (v_v.organization_id, v_p.title || ' v' || v_v.version,
          'Approved policy, published from the AEGIS policy library.', 'md', p_file_path, 'text/markdown', v_v.authored_by,
          'approved', 'policy',
          jsonb_build_object('policy_id', v_p.id, 'template_key', v_p.template_key, 'version', v_v.version,
                             'approved_by', v_uid, 'self_approved', v_self, 'content_sha256', v_v.content_sha256),
          'policy:' || v_p.template_key, v_v.content_sha256, now(), v_uid, now(), v_self, nullif(trim(coalesce(p_note, '')), ''))
  returning id into v_ev;

  insert into evidence_control_links (evidence_id, control_assessment_id)
  select v_ev, ca.id
    from compliance_assessments ca
    join framework_controls fc on fc.id = ca.control_id
   where ca.organization_id = v_v.organization_id
     and fc.control_id = any (v_p.control_codes)
     and fc.retired_at is null
     and not exists (select 1 from evidence_control_links l where l.evidence_id = v_ev and l.control_assessment_id = ca.id);
  get diagnostics v_linked = row_count;

  update policy_versions
     set status = 'approved', approved_by = v_uid, approved_at = now(), self_approved = v_self,
         review_note = nullif(trim(coalesce(p_note, '')), ''), evidence_id = v_ev
   where id = p_version
  returning * into v_v;

  update policies
     set status = 'approved', current_version = v_v.version, approved_at = now(),
         review_due = (current_date + interval '12 months')::date
   where id = v_p.id;

  perform set_config('aegis.policy_rpc', 'off', true);

  insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
  values (v_v.organization_id, v_uid, 'policy_approved', 'policy', v_p.id,
          jsonb_build_object('title', v_p.title, 'version', v_v.version, 'sha256', v_v.content_sha256,
                             'self_approved', v_self, 'controls_linked', v_linked));
  return v_v;
end;
$$;

create or replace function public.reject_policy_version(p_version uuid, p_note text)
returns public.policy_versions
language plpgsql security definer set search_path = public as $$
declare
  v_uid uuid := auth.uid();
  v_v public.policy_versions;
  v_role text;
begin
  select * into v_v from policy_versions where id = p_version for update;
  if not found then raise exception 'Policy version not found.' using errcode = 'no_data_found'; end if;
  select role::text into v_role from organization_memberships
   where organization_id = v_v.organization_id and user_id = v_uid and status = 'active';
  if v_role is null or v_role not in ('super_admin', 'org_admin', 'grc_analyst', 'management') then
    raise exception 'Only administrators, GRC analysts and management can review policies.' using errcode = 'insufficient_privilege';
  end if;
  if v_v.status <> 'submitted' then
    raise exception 'Only a submitted version can be sent back.' using errcode = 'check_violation';
  end if;
  if length(trim(coalesce(p_note, ''))) < 5 then
    raise exception 'Say what needs to change.' using errcode = 'check_violation';
  end if;
  perform set_config('aegis.policy_rpc', 'on', true);
  update policy_versions set status = 'rejected', review_note = trim(p_note) where id = p_version returning * into v_v;
  update policies set status = case when current_version is null then 'draft' else 'approved' end where id = v_v.policy_id;
  perform set_config('aegis.policy_rpc', 'off', true);
  insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
  values (v_v.organization_id, v_uid, 'policy_rejected', 'policy', v_v.policy_id,
          jsonb_build_object('version', v_v.version, 'note', trim(p_note)));
  return v_v;
end;
$$;

revoke all on function public.approve_policy_version(uuid, text, text) from public, anon;
revoke all on function public.reject_policy_version(uuid, text) from public, anon;
grant execute on function public.approve_policy_version(uuid, text, text) to authenticated;
grant execute on function public.reject_policy_version(uuid, text) to authenticated;
