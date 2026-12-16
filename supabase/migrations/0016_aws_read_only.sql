-- One stable, generated ExternalId per organization. Only the authenticated
-- Edge Function uses this table. There are no AWS credential columns.
create table if not exists public.aws_connections (
  organization_id uuid primary key references public.organizations(id) on delete cascade,
  external_id uuid not null unique default gen_random_uuid(),
  role_arn text check (role_arn ~ '^arn:aws:iam::[0-9]{12}:role/([A-Za-z0-9+=,.@_-]+/)*[A-Za-z0-9+=,.@_-]{1,64}$')
);
alter table public.aws_connections enable row level security;
revoke all on public.aws_connections from public, anon, authenticated;
grant select, insert, update, delete on public.aws_connections to service_role;

alter table public.evidence add column if not exists aws_scan_id uuid;
alter table public.evidence add column if not exists aws_check_ids text[];
create index if not exists evidence_aws_scan_idx on public.evidence(organization_id, aws_scan_id)
  where aws_scan_id is not null;

-- Retain historical snapshot evidence and version 1 results. No more client
-- inserts or updates that can masquerade as AWS service evidence or results.
-- Also block old server builds that still accept a pasted payload.
alter table public.evidence drop constraint if exists evidence_no_new_aws_snapshots;
alter table public.evidence add constraint evidence_no_new_aws_snapshots
  check (source <> 'aws_snapshot') not valid;
drop policy if exists aws_evidence_server_only on public.evidence;
create policy aws_evidence_server_only on public.evidence as restrictive
  for insert to anon, authenticated with check (
    source not in ('aws_live','aws_snapshot') and aws_scan_id is null and aws_check_ids is null
  );
drop policy if exists aws_results_server_only on public.check_results;
create policy aws_results_server_only on public.check_results as restrictive
  for insert to anon, authenticated with check (check_id not like 'aws-%'
    and not exists (select 1 from public.evidence e where e.id = evidence_id and e.source in ('aws_live','aws_snapshot')));

update public.controls_checks
set source = 'aws_live', version = 2, updated_at = now(),
    title = case id when 'aws-s3-public-access-block' then 'S3 account and bucket public access blocks enabled'
      when 'aws-sg-ssh-open' then 'No public SSH in any enabled region' else title end
where id in ('aws-root-mfa','aws-iam-users-mfa','aws-access-keys-age-90d','aws-s3-public-access-block',
             'aws-ebs-s3-encryption','aws-cloudtrail-enabled','aws-sg-ssh-open') and version <= 2;

-- Write immutable per-response rows, a hashed index, results and activity as
-- one transaction. The index is the existing check_results.evidence_id FK.
create or replace function public.record_aws_audit(
  p_org uuid, p_actor uuid, p_role text, p_external uuid, p_scan uuid,
  p_captures jsonb, p_decisions jsonb
) returns void language plpgsql security invoker set search_path = public, pg_temp as $$
declare
  captured timestamptz := now();
  account text := split_part(p_role, ':', 5);
  decision jsonb;
  definition public.controls_checks;
  code text;
begin
  perform 1 from public.aws_connections
    where organization_id = p_org and role_arn = p_role and external_id = p_external for share;
  if not found or not exists (
    select 1 from public.organization_memberships where user_id = p_actor and organization_id = p_org
      and status = 'active' and role in ('super_admin','org_admin')
  ) then raise exception 'AWS connection or authorization changed'; end if;

  insert into public.evidence (id, organization_id, owner_id, source, account_repo_id, type, mime_type,
    title, status, raw_payload, sha256_hash, captured_at, aws_scan_id, aws_check_ids)
  select c.id, p_org, p_actor, 'aws_live', account, 'json', 'application/json',
         c.title, case when c.raw_payload ? 'fetchError' then 'pending'::evidence_status else 'approved'::evidence_status end,
         c.raw_payload, c.sha256_hash, c.captured_at, p_scan, c.checks
  from jsonb_to_recordset(p_captures) as c(id uuid, title text, raw_payload jsonb,
    sha256_hash text, captured_at timestamptz, checks text[]);

  if (select count(distinct d->>'id') from jsonb_array_elements(p_decisions) d) <> 7 then
    raise exception 'Incomplete AWS decisions';
  end if;
  for decision in select * from jsonb_array_elements(p_decisions) loop
    select * into strict definition from public.controls_checks
      where id = decision->>'id' and source = 'aws_live' and version = 2 and is_active;
    foreach code in array definition.linked_control_ids loop
      insert into public.check_results (organization_id, check_id, result, evidence_id, control_id,
        control_code, rule_version, reason, evaluated_at, evaluated_by)
      values (p_org, definition.id, decision->>'result', p_scan,
        (select fc.id from public.framework_controls fc join public.frameworks f on f.id = fc.framework_id
          where f.slug = 'soc2' and fc.control_id = code limit 1),
        code, definition.version, decision->>'reason', captured, p_actor);
    end loop;
  end loop;
  insert into public.activity_logs (organization_id, actor_id, action, resource_type, resource_id, metadata)
  values (p_org, p_actor, 'compliance_check_run', 'evidence', p_scan,
          jsonb_build_object('source', 'aws_live', 'responses', jsonb_array_length(p_captures) - 1));
end;
$$;
revoke all on function public.record_aws_audit(uuid,uuid,text,uuid,uuid,jsonb,jsonb) from public, anon, authenticated;
grant execute on function public.record_aws_audit(uuid,uuid,text,uuid,uuid,jsonb,jsonb) to service_role;

-- The connection's admin check depends on active memberships. Limit the old
-- self-insert exception to onboarding the creator of their own organization.
-- Invited members still use accept_invitation and admins retain their policy.
drop policy if exists memberships_self_insert on public.organization_memberships;
create policy memberships_self_insert on public.organization_memberships for insert
  with check (user_id = auth.uid() and role = 'org_admin' and status = 'active' and exists (
    select 1 from public.organizations o where o.id = organization_id and o.created_by = auth.uid()
  ));
