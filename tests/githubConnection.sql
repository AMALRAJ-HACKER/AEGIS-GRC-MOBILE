-- Run against the disposable local database after the scheduled scan migration.
begin;
\ir ../supabase/migrations/0017_github_connections.sql
\ir ../supabase/migrations/0017_github_connections.sql
do $$
declare
  actor uuid := gen_random_uuid();
  org uuid;
  other_org uuid;
  attempt uuid;
  target uuid;
  repos jsonb := '[{"id":42,"name":"sample"}]';
begin
  assert not has_table_privilege('authenticated','github_connections','insert');
  assert not has_table_privilege('authenticated','github_link_requests','select');
  assert not has_table_privilege('authenticated','scan_schedules','update');
  assert not has_function_privilege('authenticated','finish_github_link(uuid,bigint,text,text,jsonb)','execute');
  assert not has_function_privilege('anon','disconnect_github(uuid)','execute');

  insert into auth.users(id) values(actor);
  insert into profiles(id,email) values(actor,'github@example.invalid');
  insert into organizations(name,slug) values('Local test','local-github') returning id into org;
  insert into organizations(name,slug) values('Other test','other-github') returning id into other_org;
  insert into organization_memberships(organization_id,user_id,role)
    values(org,actor,'org_admin'),(other_org,actor,'org_admin');
  insert into scan_schedules(organization_id,installation_id,owner,repo,enabled)
    values(org,333,'owner','sample',false);
  insert into github_link_requests(organization_id,requested_by,installation_id,expires_at)
    values(org,actor,123,now()-interval '1 minute') returning id into attempt;
  begin
    perform finish_github_link(attempt,12,'owner','User',repos);
    raise exception 'Expired request accepted';
  exception when raise_exception then
    if sqlerrm <> 'Authorization expired' then raise; end if;
  end;
  update github_link_requests set expires_at=now()+interval '10 minutes' where id=attempt;
  update organization_memberships set role='staff' where organization_id=org;
  begin
    perform finish_github_link(attempt,12,'owner','User',repos);
    raise exception 'Revoked admin accepted';
  exception when raise_exception then
    if sqlerrm <> 'Authorization expired' then raise; end if;
  end;
  update organization_memberships set role='org_admin' where organization_id=org;
  perform finish_github_link(attempt,12,'owner','User',repos);
  assert not exists(select from github_link_requests where id=attempt);
  assert exists(select from github_connections where organization_id=org and installation_id=123);
  select id into strict target from scan_schedules where organization_id=org and repository_id=42
    and installation_id=123 and connection_id is not null and not enabled;
  update scan_schedules set enabled=true where id=target;
  insert into github_link_requests(organization_id,requested_by,installation_id,expires_at)
    values(org,actor,123,now()+interval '10 minutes') returning id into attempt;
  perform finish_github_link(attempt,12,'owner','User',repos);
  assert exists(select from scan_schedules where id=target and enabled);
  insert into github_link_requests(organization_id,requested_by,installation_id,expires_at)
    values(other_org,actor,123,now()+interval '10 minutes') returning id into attempt;
  begin
    perform finish_github_link(attempt,12,'owner','User',repos);
    raise exception 'Installation linked twice';
  exception when unique_violation then null;
  end;
  assert not exists(select from github_connections where organization_id=other_org);
  insert into github_link_requests(organization_id,requested_by,installation_id,expires_at)
    values(org,actor,123,now()+interval '10 minutes') returning id into attempt;
  perform disconnect_github(org);
  assert not exists(select from github_connections where organization_id=org);
  assert not exists(select from github_link_requests where id=attempt);
  assert not exists(select from scan_schedules where id=target);
end $$;
rollback;
