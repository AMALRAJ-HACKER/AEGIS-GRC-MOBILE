-- Preserve the task and its links, removing only the old unavailability marker.
do $$
declare
  marker constant text := '\[DEMO[[:space:]]*[—–-][[:space:]]*AI service unavailable\]';
begin
  update public.tasks
  set title = coalesce(nullif(btrim(regexp_replace(title, marker, '', 'gi')), ''), 'Untitled task'),
      description = nullif(btrim(regexp_replace(description, marker, '', 'gi')), '')
  where title ~* marker or description ~* marker;

  update public.notifications
  set title = btrim(regexp_replace(title, marker, '', 'gi')),
      body = btrim(regexp_replace(body, marker, '', 'gi'))
  where resource_type = 'task' and (title ~* marker or body ~* marker);
end;
$$;

alter table public.tasks drop constraint if exists tasks_no_ai_unavailable_marker;
alter table public.tasks add constraint tasks_no_ai_unavailable_marker check (
  title !~* '\[DEMO[[:space:]]*[—–-][[:space:]]*AI service unavailable\]'
  and description !~* '\[DEMO[[:space:]]*[—–-][[:space:]]*AI service unavailable\]'
);

alter table public.notifications
  add column if not exists occurrence_count integer not null default 1,
  add column if not exists last_overdue_date date;

-- Keep the newest message, retaining any unread state and previous counts.
with ranked as (
  select id, row_number() over (g order by created_at desc nulls last, id desc) as position,
         sum(occurrence_count) over g as occurrences,
         bool_and(coalesce(is_read, false)) over g as all_read,
         max(coalesce(last_overdue_date, created_at::date)) over g as last_seen
  from public.notifications
  where type = 'task_overdue' and resource_id is not null and organization_id is not null
  window g as (partition by organization_id, user_id, resource_id)
), merged as (
  update public.notifications n
  set occurrence_count = r.occurrences, is_read = r.all_read, last_overdue_date = r.last_seen
  from ranked r where r.id = n.id and r.position = 1
)
delete from public.notifications n using ranked r where r.id = n.id and r.position > 1;

create unique index if not exists notifications_one_overdue_per_task
  on public.notifications (organization_id, user_id, resource_id)
  where type = 'task_overdue';

-- Preserve membership, preferences and normal alert throttling from 0010.
-- On later days refresh the count silently, leaving created_at and is_read alone.
create or replace function public.notify_user(
  p_user_id uuid,
  p_organization_id uuid,
  p_type text,
  p_title text,
  p_body text default null,
  p_resource_type text default null,
  p_resource_id uuid default null,
  p_pref_key text default null,
  p_dedupe_hours int default null
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_pref boolean;
begin
  if p_user_id is null or p_organization_id is null then
    return null;
  end if;

  if not exists (
    select 1 from organization_memberships
    where organization_id = p_organization_id
      and user_id = p_user_id
      and status = 'active'
  ) then
    return null;
  end if;

  if p_pref_key is not null then
    select coalesce((notification_prefs ->> p_pref_key)::boolean, true)
      into v_pref
      from profiles where id = p_user_id;
    if v_pref is false then
      return null;
    end if;
  end if;

  if p_type <> 'task_overdue' and p_dedupe_hours is not null and exists (
    select 1 from notifications n
    where n.user_id = p_user_id
      and n.type = p_type
      and n.resource_id is not distinct from p_resource_id
      and n.created_at > now() - make_interval(hours => p_dedupe_hours)
  ) then
    return null;
  end if;

  insert into notifications as n
    (user_id, organization_id, type, title, body, resource_type, resource_id, last_overdue_date)
  values (p_user_id, p_organization_id, p_type, p_title, p_body, p_resource_type, p_resource_id,
          case when p_type = 'task_overdue' then current_date end)
  on conflict (organization_id, user_id, resource_id) where type = 'task_overdue'
  do update set occurrence_count = n.occurrence_count + 1, last_overdue_date = current_date,
                title = excluded.title, body = excluded.body
  where n.last_overdue_date is null or n.last_overdue_date < current_date
  returning case when n.occurrence_count = 1 then n.id end into v_id;

  return v_id;
end;
$$;

revoke execute on function public.notify_user(uuid, uuid, text, text, text, text, uuid, text, int) from anon, public;

-- Also reject preview submissions from old clients and direct evidence inserts.
-- Leave any previously captured, append-only evidence intact.
alter table public.evidence drop constraint if exists evidence_no_aws_sample;
alter table public.evidence add constraint evidence_no_aws_sample check (
  source <> 'aws_snapshot' or not (
    raw_payload ? '_aegisSample'
    or raw_payload @> '{"accountId":"sample-account"}'
    or raw_payload @> '{"accountId":"123456789012","iam":{"accessKeys":[{"accessKeyId":"AKIAEXAMPLE001"}]}}'
  )
) not valid;
