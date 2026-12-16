-- 0014_admin_mfa_and_audit_log.sql
-- Adds org-admin MFA enforcement setting (`organizations.require_admin_mfa`)
-- and comprehensive append-only audit logging (`activity_logs`) for:
--   * organization & membership setting changes
--   * evidence & agent-action approvals / rejections
--   * agent scans (in addition to compliance_check_run)
-- Safe to re-run (idempotent).

-- ---------------------------------------------------------------------------
-- 1) Org-admin MFA enforcement setting
-- ---------------------------------------------------------------------------
alter table organizations
  add column if not exists require_admin_mfa boolean not null default false;

-- ---------------------------------------------------------------------------
-- 2) Audit trigger: organization setting changes
-- ---------------------------------------------------------------------------
create or replace function public.audit_org_settings_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_changed text[] := '{}';
begin
  if new.name is distinct from old.name then
    v_changed := array_append(v_changed, 'name');
  end if;
  if new.industry is distinct from old.industry then
    v_changed := array_append(v_changed, 'industry');
  end if;
  if new.country is distinct from old.country then
    v_changed := array_append(v_changed, 'country');
  end if;
  if new.timezone is distinct from old.timezone then
    v_changed := array_append(v_changed, 'timezone');
  end if;
  if new.default_framework_id is distinct from old.default_framework_id then
    v_changed := array_append(v_changed, 'default_framework_id');
  end if;
  if new.report_schedule is distinct from old.report_schedule then
    v_changed := array_append(v_changed, 'report_schedule');
  end if;
  if new.require_admin_mfa is distinct from old.require_admin_mfa then
    v_changed := array_append(v_changed, 'require_admin_mfa');
  end if;

  if array_length(v_changed, 1) is not null then
    insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
    values (
      new.id,
      coalesce(auth.uid(), new.created_by),
      case
        when new.require_admin_mfa is distinct from old.require_admin_mfa
          and array_length(v_changed, 1) = 1
          then 'org_mfa_policy_updated'
        else 'org_settings_updated'
      end,
      'system',
      new.id,
      jsonb_build_object(
        'changed_fields', to_jsonb(v_changed),
        'require_admin_mfa', new.require_admin_mfa
      )
    );
  end if;

  return new;
end;
$$;

drop trigger if exists trg_audit_org_settings_change on organizations;
create trigger trg_audit_org_settings_change
  after update on organizations
  for each row execute function public.audit_org_settings_change();

-- ---------------------------------------------------------------------------
-- 3) Audit trigger: membership role / status changes & removals
-- ---------------------------------------------------------------------------
create or replace function public.audit_membership_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    if new.role is distinct from old.role or new.status is distinct from old.status then
      insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
      values (
        new.organization_id,
        auth.uid(),
        case
          when new.role is distinct from old.role then 'member_role_changed'
          else 'member_status_changed'
        end,
        'system',
        new.user_id,
        jsonb_build_object(
          'from_role', old.role,
          'to_role', new.role,
          'from_status', old.status,
          'to_status', new.status
        )
      );
    end if;
    return new;
  elsif tg_op = 'DELETE' then
    insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
    values (
      old.organization_id,
      auth.uid(),
      'member_removed',
      'system',
      old.user_id,
      jsonb_build_object('role', old.role)
    );
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_audit_membership_change on organization_memberships;
create trigger trg_audit_membership_change
  after update or delete on organization_memberships
  for each row execute function public.audit_membership_change();

-- ---------------------------------------------------------------------------
-- 4) Audit trigger: evidence approvals / rejections
-- ---------------------------------------------------------------------------
create or replace function public.audit_evidence_status_change()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status and new.status in ('approved', 'rejected') then
    insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
    values (
      new.organization_id,
      coalesce(auth.uid(), new.owner_id),
      case when new.status = 'approved' then 'evidence_approved' else 'evidence_rejected' end,
      'evidence',
      new.id,
      jsonb_build_object('title', new.title, 'from', old.status, 'to', new.status)
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_audit_evidence_status_change on evidence;
create trigger trg_audit_evidence_status_change
  after update on evidence
  for each row execute function public.audit_evidence_status_change();

-- ---------------------------------------------------------------------------
-- 5) Audit agent_runs (scans) & reject_agent_action (rejections)
-- ---------------------------------------------------------------------------
create or replace function public.audit_agent_run_insert()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
  values (
    new.organization_id,
    coalesce(auth.uid(), new.created_by),
    'agent_scan_run',
    'agent_action',
    new.id,
    jsonb_build_object('agent_type', new.agent_type, 'status', new.status)
  );
  return new;
end;
$$;

drop trigger if exists trg_audit_agent_run_insert on agent_runs;
create trigger trg_audit_agent_run_insert
  after insert on agent_runs
  for each row execute function public.audit_agent_run_insert();

create or replace function public.reject_agent_action(p_action_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  a agent_actions%rowtype;
  v_role text;
begin
  select * into a from agent_actions where id = p_action_id for update;
  if not found then raise exception 'Agent action not found'; end if;
  if not is_org_member(a.organization_id) then raise exception 'Not authorized'; end if;

  select role into v_role from organization_memberships
  where organization_id = a.organization_id and user_id = auth.uid() and status = 'active'
  limit 1;

  if v_role is null or v_role not in ('super_admin', 'org_admin', 'grc_analyst', 'it_security') then
    raise exception 'Not authorized to reject agent actions';
  end if;

  update agent_actions
    set status = 'rejected',
        decided_by = auth.uid(),
        decided_at = now(),
        error = p_reason
    where id = a.id and status = 'pending';

  if found then
    insert into activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
    values (
      a.organization_id,
      auth.uid(),
      'agent_action_rejected',
      'agent_action',
      a.id,
      jsonb_build_object('action_type', a.action_type, 'title', a.title, 'reason', p_reason)
    );
  end if;

  return jsonb_build_object('status', 'rejected', 'id', a.id);
end;
$$;
