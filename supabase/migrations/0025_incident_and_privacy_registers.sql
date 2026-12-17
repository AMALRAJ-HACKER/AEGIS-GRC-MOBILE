-- 0025_incident_and_privacy_registers.sql
-- India regulatory workflows for the supported frameworks:
--   1) incidents — security incident / personal data breach register with the
--      CERT-In 6-hour reporting clock (Directions 2022, Direction ii) and the
--      DPDP breach steps (s.8(6), Rule 7): intimate the Board and each
--      affected Data Principal without delay, detailed report to the Board
--      within 72 hours. Clocks start at detected_at.
--   2) data_principal_requests — access (s.11), correction / erasure (s.12),
--      grievance (s.13), nomination (s.14) and consent withdrawal (s.6(4)),
--      each with a due date (default 90 days, the Rule 14 cap for grievances).
--   3) register_events — append-only history for both registers, written by
--      triggers so the trail cannot be skipped.
-- Closing rules are enforced in the database: an incident cannot be closed
-- without a root cause and the regulatory steps that apply to it, and a
-- request cannot be completed or rejected without a recorded outcome.
-- Requires 0002 (is_org_member / is_org_admin). Safe to re-run.

set search_path = public, extensions;

-- ---------------------------------------------------------------------------
-- 1) Incidents
-- ---------------------------------------------------------------------------
create table if not exists public.incidents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  reference text not null,
  title text not null check (length(trim(title)) between 3 and 200),
  description text,
  category text not null,
  severity text not null default 'high' check (severity in ('critical', 'high', 'medium', 'low')),
  status text not null default 'open' check (status in ('open', 'contained', 'resolved', 'closed')),
  occurred_at timestamptz,
  detected_at timestamptz not null,
  systems_affected text,
  -- CERT-In
  cert_in_reportable boolean not null default true,
  not_reportable_reason text,
  cert_in_reported_at timestamptz,
  cert_in_reference text,
  -- DPDP personal data breach
  personal_data_involved boolean not null default false,
  principals_affected int check (principals_affected is null or principals_affected >= 0),
  data_categories text,
  dpb_intimated_at timestamptz,
  dpb_report_submitted_at timestamptz,
  principals_notified_at timestamptz,
  -- Response
  containment_actions text,
  root_cause text,
  lessons_learned text,
  owner_id uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, reference),
  constraint incidents_not_reportable_reason_chk
    check (cert_in_reportable or length(trim(coalesce(not_reportable_reason, ''))) >= 10),
  constraint incidents_detected_not_future_chk check (detected_at <= now() + interval '5 minutes'),
  constraint incidents_occurred_before_detected_chk check (occurred_at is null or occurred_at <= detected_at)
);
create index if not exists incidents_org_status_idx on public.incidents (organization_id, status, detected_at desc);

-- ---------------------------------------------------------------------------
-- 2) Data principal requests
-- ---------------------------------------------------------------------------
create table if not exists public.data_principal_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  reference text not null,
  request_type text not null check (request_type in ('access', 'correction', 'erasure', 'grievance', 'nomination', 'consent_withdrawal')),
  principal_name text not null check (length(trim(principal_name)) between 1 and 200),
  principal_contact text not null check (length(trim(principal_contact)) between 3 and 320),
  channel text not null default 'email' check (channel in ('email', 'web_form', 'in_app', 'phone', 'post', 'consent_manager', 'other')),
  details text,
  received_at timestamptz not null default now(),
  due_at timestamptz not null,
  identity_verified_at timestamptz,
  status text not null default 'received' check (status in ('received', 'verifying', 'in_progress', 'completed', 'rejected')),
  outcome text,
  processors_notified_at timestamptz,
  owner_id uuid references public.profiles(id) on delete set null,
  created_by uuid references public.profiles(id) on delete set null default auth.uid(),
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, reference),
  constraint dpr_due_after_received_chk check (due_at > received_at),
  constraint dpr_received_not_future_chk check (received_at <= now() + interval '5 minutes')
);
create index if not exists dpr_org_status_idx on public.data_principal_requests (organization_id, status, due_at);

-- ---------------------------------------------------------------------------
-- 3) Append-only history
-- ---------------------------------------------------------------------------
create table if not exists public.register_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  register text not null check (register in ('incident', 'privacy_request')),
  record_id uuid not null,
  kind text not null,
  note text,
  actor_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists register_events_record_idx on public.register_events (record_id, created_at);

-- ---------------------------------------------------------------------------
-- 4) RLS: any member can report and work items (staff must be able to report
--    an incident); only administrators delete; history is read-only.
-- ---------------------------------------------------------------------------
alter table public.incidents enable row level security;
alter table public.data_principal_requests enable row level security;
alter table public.register_events enable row level security;

grant select, insert, update, delete on public.incidents to authenticated;
grant select, insert, update, delete on public.data_principal_requests to authenticated;
grant select, insert on public.register_events to authenticated;  -- no update/delete: history is permanent
revoke all on public.incidents, public.data_principal_requests, public.register_events from anon;

drop policy if exists incidents_member_select on public.incidents;
create policy incidents_member_select on public.incidents for select using (is_org_member(organization_id));
drop policy if exists incidents_member_insert on public.incidents;
create policy incidents_member_insert on public.incidents for insert with check (is_org_member(organization_id));
drop policy if exists incidents_member_update on public.incidents;
create policy incidents_member_update on public.incidents for update
  using (is_org_member(organization_id)) with check (is_org_member(organization_id));
drop policy if exists incidents_admin_delete on public.incidents;
create policy incidents_admin_delete on public.incidents for delete using (is_org_admin(organization_id));

drop policy if exists dpr_member_select on public.data_principal_requests;
create policy dpr_member_select on public.data_principal_requests for select using (is_org_member(organization_id));
drop policy if exists dpr_member_insert on public.data_principal_requests;
create policy dpr_member_insert on public.data_principal_requests for insert with check (is_org_member(organization_id));
drop policy if exists dpr_member_update on public.data_principal_requests;
create policy dpr_member_update on public.data_principal_requests for update
  using (is_org_member(organization_id)) with check (is_org_member(organization_id));
drop policy if exists dpr_admin_delete on public.data_principal_requests;
create policy dpr_admin_delete on public.data_principal_requests for delete using (is_org_admin(organization_id));

drop policy if exists register_events_member_select on public.register_events;
create policy register_events_member_select on public.register_events for select using (is_org_member(organization_id));
-- Members may add a note; system events come from the triggers below.
drop policy if exists register_events_member_note on public.register_events;
create policy register_events_member_note on public.register_events for insert
  with check (is_org_member(organization_id) and kind = 'note' and actor_id = auth.uid());

-- ---------------------------------------------------------------------------
-- 5) Triggers: references, defaults, closing rules, history, notifications
-- ---------------------------------------------------------------------------
create or replace function public.next_register_reference(p_org uuid, p_prefix text, p_table text, p_at timestamptz)
returns text language plpgsql security definer set search_path = public as $$
declare
  v_year text := to_char(p_at at time zone 'Asia/Kolkata', 'YYYY');
  v_n int;
begin
  -- Serialise per org + register so two inserts never get the same number.
  perform pg_advisory_xact_lock(hashtext(p_org::text || p_prefix));
  execute format('select coalesce(max(nullif(regexp_replace(reference, ''^.*-'', ''''), '''')::int), 0) from %I where organization_id = $1 and reference like $2', p_table)
    into v_n using p_org, p_prefix || '-' || v_year || '-%';
  return p_prefix || '-' || v_year || '-' || lpad((v_n + 1)::text, 4, '0');
end;
$$;

create or replace function public.incidents_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.reference := next_register_reference(new.organization_id, 'INC', 'incidents', new.detected_at);
    new.created_by := coalesce(new.created_by, auth.uid());
  else
    new.reference := old.reference;            -- references never change
    new.organization_id := old.organization_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;

  if new.status = 'closed' then
    if length(trim(coalesce(new.root_cause, ''))) < 10 then
      raise exception 'Record the root cause before closing the incident.' using errcode = 'check_violation';
    end if;
    if new.cert_in_reportable and new.cert_in_reported_at is null then
      raise exception 'Record when the incident was reported to CERT-In before closing it, or mark it not reportable with a reason.' using errcode = 'check_violation';
    end if;
    if new.personal_data_involved and (new.dpb_intimated_at is null or new.dpb_report_submitted_at is null or new.principals_notified_at is null) then
      raise exception 'A personal data breach cannot be closed until the Data Protection Board intimation, the detailed Board report and the Data Principal notifications are recorded.' using errcode = 'check_violation';
    end if;
    new.closed_at := coalesce(new.closed_at, now());
  else
    new.closed_at := null;
  end if;

  if new.cert_in_reported_at is not null and new.cert_in_reported_at < new.detected_at then
    raise exception 'The CERT-In report time cannot be before the incident was detected.' using errcode = 'check_violation';
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_incidents_before_write on public.incidents;
create trigger trg_incidents_before_write before insert or update on public.incidents
  for each row execute function public.incidents_before_write();

create or replace function public.dpr_before_write()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'INSERT' then
    new.reference := next_register_reference(new.organization_id, 'DPR', 'data_principal_requests', new.received_at);
    new.created_by := coalesce(new.created_by, auth.uid());
    new.due_at := coalesce(new.due_at, new.received_at + interval '90 days');
  else
    new.reference := old.reference;
    new.organization_id := old.organization_id;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
  end if;

  if new.status in ('completed', 'rejected') then
    if length(trim(coalesce(new.outcome, ''))) < 10 then
      raise exception 'Record the outcome (what was done, or why the request was refused) before closing the request.' using errcode = 'check_violation';
    end if;
    new.completed_at := coalesce(new.completed_at, now());
  else
    new.completed_at := null;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_dpr_before_write on public.data_principal_requests;
create trigger trg_dpr_before_write before insert or update on public.data_principal_requests
  for each row execute function public.dpr_before_write();

-- History rows for every meaningful change.
create or replace function public.log_register_change()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_reg text := case tg_table_name when 'incidents' then 'incident' else 'privacy_request' end;
  v_actor uuid := auth.uid();
begin
  if tg_op = 'INSERT' then
    insert into register_events (organization_id, register, record_id, kind, note, actor_id)
    values (new.organization_id, v_reg, new.id, 'created', new.reference, v_actor);
    return null;
  end if;

  if new.status is distinct from old.status then
    insert into register_events (organization_id, register, record_id, kind, note, actor_id)
    values (new.organization_id, v_reg, new.id, 'status', old.status || ' → ' || new.status, v_actor);
  end if;

  if v_reg = 'incident' then
    if new.cert_in_reported_at is distinct from old.cert_in_reported_at and new.cert_in_reported_at is not null then
      insert into register_events (organization_id, register, record_id, kind, note, actor_id)
      values (new.organization_id, v_reg, new.id, 'cert_in_reported',
              'Reported to CERT-In ' || to_char(new.cert_in_reported_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') || ' IST'
              || coalesce(' (ref ' || new.cert_in_reference || ')', '')
              || case when new.cert_in_reported_at > new.detected_at + interval '6 hours' then ' — after the 6-hour deadline' else ' — within 6 hours' end,
              v_actor);
    end if;
    if new.dpb_intimated_at is distinct from old.dpb_intimated_at and new.dpb_intimated_at is not null then
      insert into register_events (organization_id, register, record_id, kind, note, actor_id)
      values (new.organization_id, v_reg, new.id, 'dpb_intimated',
              'Data Protection Board intimated ' || to_char(new.dpb_intimated_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') || ' IST', v_actor);
    end if;
    if new.dpb_report_submitted_at is distinct from old.dpb_report_submitted_at and new.dpb_report_submitted_at is not null then
      insert into register_events (organization_id, register, record_id, kind, note, actor_id)
      values (new.organization_id, v_reg, new.id, 'dpb_report',
              'Detailed report sent to the Board ' || to_char(new.dpb_report_submitted_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') || ' IST'
              || case when new.dpb_report_submitted_at > new.detected_at + interval '72 hours' then ' — after the 72-hour deadline' else ' — within 72 hours' end,
              v_actor);
    end if;
    if new.principals_notified_at is distinct from old.principals_notified_at and new.principals_notified_at is not null then
      insert into register_events (organization_id, register, record_id, kind, note, actor_id)
      values (new.organization_id, v_reg, new.id, 'principals_notified',
              'Affected Data Principals notified ' || to_char(new.principals_notified_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD HH24:MI') || ' IST', v_actor);
    end if;
    if new.cert_in_reportable is distinct from old.cert_in_reportable then
      insert into register_events (organization_id, register, record_id, kind, note, actor_id)
      values (new.organization_id, v_reg, new.id, 'cert_in_scope',
              case when new.cert_in_reportable then 'Marked reportable to CERT-In'
                   else 'Marked not reportable to CERT-In: ' || coalesce(new.not_reportable_reason, '') end, v_actor);
    end if;
    if new.personal_data_involved is distinct from old.personal_data_involved then
      insert into register_events (organization_id, register, record_id, kind, note, actor_id)
      values (new.organization_id, v_reg, new.id, 'personal_data',
              case when new.personal_data_involved then 'Marked as a personal data breach (DPDP s.8(6) applies)'
                   else 'Marked as not involving personal data' end, v_actor);
    end if;
  else
    if new.identity_verified_at is distinct from old.identity_verified_at and new.identity_verified_at is not null then
      insert into register_events (organization_id, register, record_id, kind, note, actor_id)
      values (new.organization_id, v_reg, new.id, 'identity_verified', 'Identity of the Data Principal verified', v_actor);
    end if;
    if new.processors_notified_at is distinct from old.processors_notified_at and new.processors_notified_at is not null then
      insert into register_events (organization_id, register, record_id, kind, note, actor_id)
      values (new.organization_id, v_reg, new.id, 'processors_notified', 'Data Processors told to act on the request', v_actor);
    end if;
    if new.due_at is distinct from old.due_at then
      insert into register_events (organization_id, register, record_id, kind, note, actor_id)
      values (new.organization_id, v_reg, new.id, 'due_changed',
              'Due date changed to ' || to_char(new.due_at at time zone 'Asia/Kolkata', 'YYYY-MM-DD'), v_actor);
    end if;
  end if;
  return null;
end;
$$;

drop trigger if exists trg_incidents_history on public.incidents;
create trigger trg_incidents_history after insert or update on public.incidents
  for each row execute function public.log_register_change();
drop trigger if exists trg_dpr_history on public.data_principal_requests;
create trigger trg_dpr_history after insert or update on public.data_principal_requests
  for each row execute function public.log_register_change();

-- New incident: notify administrators and GRC analysts straight away — the
-- CERT-In clock is already running.
create or replace function public.notify_new_incident()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  m record;
begin
  for m in
    select user_id from organization_memberships
     where organization_id = new.organization_id and status = 'active'
       and role in ('super_admin', 'org_admin', 'grc_analyst', 'it_security')
  loop
    insert into notifications (organization_id, user_id, type, title, body, resource_type, resource_id)
    values (new.organization_id, m.user_id, 'incident',
            'Incident ' || new.reference || ': ' || left(new.title, 120),
            case when new.cert_in_reportable
                 then 'Report to CERT-In by ' || to_char((new.detected_at + interval '6 hours') at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') || ' IST (6 hours from detection).'
                 else 'Logged as not reportable to CERT-In.' end
            || case when new.personal_data_involved
                    then ' Personal data involved: intimate the Data Protection Board and affected Data Principals without delay; detailed Board report due by '
                         || to_char((new.detected_at + interval '72 hours') at time zone 'Asia/Kolkata', 'DD Mon HH24:MI') || ' IST.'
                    else '' end,
            'incident', new.id);
  end loop;
  return null;
end;
$$;

drop trigger if exists trg_incidents_notify on public.incidents;
create trigger trg_incidents_notify after insert on public.incidents
  for each row execute function public.notify_new_incident();

-- Realtime for live registers.
do $$
begin
  alter publication supabase_realtime add table public.incidents;
exception when duplicate_object or undefined_object then null;
end $$;
do $$
begin
  alter publication supabase_realtime add table public.data_principal_requests;
exception when duplicate_object or undefined_object then null;
end $$;
