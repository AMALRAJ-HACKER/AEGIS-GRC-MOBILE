-- Disposable local PostgreSQL with Supabase roles and auth stubs only.
begin;
\ir ../supabase/migrations/0016_aws_read_only.sql
\ir ../supabase/migrations/0016_aws_read_only.sql
do $$
declare
  actor uuid := gen_random_uuid();
  org uuid;
  other_org uuid;
  ext uuid;
  other_ext uuid;
  arn text := 'arn:aws:iam::222222222222:role/TestAudit';
  scan uuid := gen_random_uuid();
  observations jsonb;
  decisions jsonb;
begin
  assert not has_table_privilege('authenticated','public.aws_connections','select');
  assert not has_table_privilege('authenticated','public.aws_connections','insert');
  assert not has_function_privilege('authenticated','public.record_aws_audit(uuid,uuid,text,uuid,uuid,jsonb,jsonb)','execute');
  insert into auth.users (id) values (actor);
  insert into profiles (id,email) values (actor,'admin@example.invalid');
  insert into organizations (name,slug,created_by) values ('Sandbox','local-aws',actor) returning id into org;
  insert into organizations (name,slug) values ('Other','other-aws') returning id into other_org;
  insert into organization_memberships (organization_id,user_id,role) values (org,actor,'org_admin');
  insert into aws_connections (organization_id,role_arn) values (org,arn) returning external_id into ext;
  insert into aws_connections (organization_id) values (other_org) returning external_id into other_ext;
  assert ext <> other_ext;
  select jsonb_agg(jsonb_build_object('id',id,'result','unknown','reason','Missing data'))
    into decisions from controls_checks where source = 'aws_live';
  observations := jsonb_build_array(
    jsonb_build_object('id',scan,'title','AWS account checks','raw_payload','{}'::jsonb,'captured_at',now(),
      'sha256_hash',repeat('a',64),'checks',array['aws-root-mfa']),
    jsonb_build_object('id',gen_random_uuid(),'title','GetAccountSummary','raw_payload','{"fetchError":"Denied"}'::jsonb,
      'captured_at',now(),'sha256_hash',repeat('b',64),'checks',array['aws-root-mfa']));
  begin
    perform record_aws_audit(org,actor,arn,other_ext,scan,observations,decisions);
    raise exception 'Wrong ExternalId accepted';
  exception when raise_exception then
    if sqlerrm <> 'AWS connection or authorization changed' then raise; end if;
  end;
  begin
    perform record_aws_audit(org,actor,arn,ext,scan,observations,'[]'::jsonb);
    raise exception 'Incomplete scan accepted';
  exception when raise_exception then
    if sqlerrm <> 'Incomplete AWS decisions' then raise; end if;
  end;
  assert not exists(select from evidence where aws_scan_id = scan);
  begin
    insert into evidence (organization_id, title, source, account_repo_id, sha256_hash, raw_payload)
      values (org, 'Legacy', 'aws_snapshot', 'test', repeat('a',64), '{}');
    raise exception 'Legacy snapshot accepted';
  exception when check_violation then
    if sqlerrm not like '%evidence_no_new_aws_snapshots%' then raise; end if;
  end;
  perform record_aws_audit(org,actor,arn,ext,scan,observations,decisions);
  assert (select count(*) from evidence where aws_scan_id = scan) = 2;
  assert (select count(*) from check_results where evidence_id = scan and result = 'unknown' and rule_version = 2) = 11;
  assert exists(select from evidence where aws_scan_id = scan and status = 'pending');
  assert exists(select from activity_logs where resource_id = scan and action = 'compliance_check_run');
  -- Regression notification coverage previously exercised by pasted AWS scans.
  insert into check_results (organization_id,check_id,control_code,rule_version,evidence_id,result,evaluated_at)
    values (org,'aws-root-mfa','CC6.1',2,scan,'pass',now()+interval '1 minute');
  insert into check_results (organization_id,check_id,control_code,rule_version,evidence_id,result,evaluated_at)
    values (org,'aws-root-mfa','CC6.1',2,scan,'fail',now()+interval '2 minutes');
  assert exists(select from notifications where user_id=actor and type='check_regressed');
end;
$$;
-- Verify onboarding still works for the creator with real row-level policies.
create or replace function auth.uid() returns uuid language sql as
  $$select current_setting('test.actor')::uuid$$;
grant usage on schema auth to authenticated;
grant select on organizations, organization_memberships to authenticated;
grant insert on organization_memberships, evidence to authenticated;
do $$
declare
  owner_id uuid := gen_random_uuid();
  own_org uuid;
begin
  insert into auth.users(id) values(owner_id);
  insert into profiles(id,email) values(owner_id,'creator@example.invalid');
  insert into organizations(name,slug,created_by) values('Onboarding','new-aws',owner_id) returning id into own_org;
  perform set_config('test.actor',owner_id::text,true);
  perform set_config('test.own_org',own_org::text,true);
  perform set_config('test.foreign_org',(select id::text from organizations where slug='other-aws'),true);
end;
$$;
set local role authenticated;
do $$
declare
  own_org uuid := current_setting('test.own_org')::uuid;
begin
  insert into organization_memberships(organization_id,user_id,role) values (own_org,auth.uid(),'org_admin');
  begin
    insert into organization_memberships(organization_id,user_id,role)
      values (current_setting('test.foreign_org')::uuid,auth.uid(),'org_admin');
    raise exception 'Unrelated organization accepted a self-assignment';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into evidence(organization_id, title, source, account_repo_id, sha256_hash, raw_payload)
      values (own_org,'Untrusted','aws_live','test',repeat('a',64),'{}');
    raise exception 'Client AWS evidence accepted';
  exception when insufficient_privilege then null;
  end;
end;
$$;
reset role;
rollback;
