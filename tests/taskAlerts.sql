-- Run in a disposable local database with migrations through 0013.
begin;
do $$
declare
  member uuid := gen_random_uuid();
  org uuid;
  task uuid;
  marker text := '[DEMO ' || chr(8212) || ' AI service unavailable]';
begin
  insert into auth.users (id) values (member);
  insert into profiles (id, email) values (member, 'member@example.invalid');
  insert into organizations (name, slug) values ('Local', 'test-alerts') returning id into org;
  insert into organization_memberships (user_id, organization_id) values (member, org);
  insert into tasks (organization_id, owner_id, title, description, due_date)
    values (org, member, marker || ' Review', 'Details ' || marker, current_date - 5)
    returning id into task;
  insert into notifications (organization_id, user_id, type, resource_type, resource_id, title, created_at, is_read)
    values (org, member, 'task_overdue', 'task', task, 'First', now() - interval '3 days', false),
           (org, member, 'task_overdue', 'task', task, 'Latest ' || marker, now() - interval '2 days', true),
           (org, member, 'task_assigned', 'task', task, 'Assigned', now(), false);
end;
$$;

\ir ../supabase/migrations/0015_tasks_and_overdue_notifications.sql
\ir ../supabase/migrations/0015_tasks_and_overdue_notifications.sql

do $$
declare
  t tasks;
  n notifications;
  new_count int;
begin
  select * into strict t from tasks where title = 'Review' and description = 'Details';
  select * into strict n from notifications where resource_id = t.id and type = 'task_overdue';
  assert n.title = 'Latest' and not n.is_read and n.occurrence_count = 2;
  assert exists(select from notifications where resource_id = t.id and type = 'task_assigned');
  update notifications set is_read = true where id = n.id;
  new_count := run_daily_notification_jobs();
  assert new_count = 0;
  perform run_daily_notification_jobs();
  assert exists(select from notifications where id = n.id and is_read and occurrence_count = 3 and created_at = n.created_at);
  insert into tasks (organization_id, owner_id, title, due_date)
    values (t.organization_id, t.owner_id, 'Other', current_date - 1);
  new_count := run_daily_notification_jobs();
  assert new_count = 1;
  assert (select count(*) from notifications where user_id = t.owner_id and type = 'task_overdue') = 2;
  update profiles set notification_prefs = '{"task_due_soon":false}' where id = t.owner_id;
  insert into tasks (organization_id, owner_id, title, due_date)
    values (t.organization_id, t.owner_id, 'Muted', current_date - 1);
  new_count := run_daily_notification_jobs();
  assert new_count = 0;
  begin
    insert into evidence (organization_id, title, source, account_repo_id, sha256_hash, raw_payload)
      values (t.organization_id, 'Preview', 'aws_snapshot', 'test', repeat('a',64), '{"_aegisSample":true}');
    raise exception 'Sample evidence was accepted';
  exception when check_violation then
    if sqlerrm not like '%evidence_no_aws_sample%' then raise; end if;
  end;
end;
$$;
rollback;
