-- 0013_compliance_check_engine.sql
-- Deterministic compliance check engine schema:
--   * Extends `evidence` for append-only automated API evidence
--     (raw_payload JSONB, captured_at timestamp, source, account_repo_id, sha256_hash).
--   * Creates `controls_checks` registry (id, version, linked_control_ids).
--   * Creates `check_results` (result pass|fail|unknown, evidence_id, control_id, rule_version, evaluated_at).
--   * Enforces append-only immutability for automated evidence (no UPDATE or DELETE).
--   * Seeds SOC 2 controls referenced by the 10 deterministic checks.
-- Safe to re-run.

-- ---------------------------------------------------------------------------
-- 1) Evidence: automated raw API payload + append-only immutability
-- ---------------------------------------------------------------------------
alter table evidence alter column file_path drop not null;

alter table evidence add column if not exists source text not null default 'manual';
alter table evidence add column if not exists account_repo_id text;
alter table evidence add column if not exists raw_payload jsonb;
alter table evidence add column if not exists sha256_hash text;
alter table evidence add column if not exists captured_at timestamptz not null default now();

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'evidence_automated_fields_chk') then
    alter table evidence
      add constraint evidence_automated_fields_chk
      check (
        source = 'manual'
        or (
          raw_payload is not null
          and account_repo_id is not null
          and sha256_hash ~ '^[0-9a-f]{64}$'
        )
      );
  end if;
end $$;

create index if not exists evidence_org_source_captured_idx
  on evidence (organization_id, source, captured_at desc);
create index if not exists evidence_sha256_idx
  on evidence (sha256_hash)
  where sha256_hash is not null;

-- Trigger: automated evidence rows are strictly append-only (never updated or deleted)
create or replace function public.prevent_automated_evidence_mutation()
returns trigger
language plpgsql
as $$
begin
  if old.source is distinct from 'manual'
     or old.raw_payload is not null
     or old.sha256_hash is not null then
    raise exception 'Evidence is append-only: automated evidence rows cannot be updated or deleted.';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_evidence_append_only on evidence;
create trigger trg_evidence_append_only
  before update or delete on evidence
  for each row execute function public.prevent_automated_evidence_mutation();

-- Replace broad `for all` policy with explicit policies so automated evidence is INSERT + SELECT only
drop policy if exists "evidence_member" on evidence;
drop policy if exists "evidence_select_member" on evidence;
drop policy if exists "evidence_insert_member" on evidence;
drop policy if exists "evidence_update_manual_member" on evidence;
drop policy if exists "evidence_delete_manual_member" on evidence;

create policy "evidence_select_member" on evidence
  for select using (is_org_member(organization_id));

create policy "evidence_insert_member" on evidence
  for insert with check (is_org_member(organization_id));

create policy "evidence_update_manual_member" on evidence
  for update
  using (is_org_member(organization_id) and source = 'manual' and raw_payload is null and sha256_hash is null)
  with check (is_org_member(organization_id) and source = 'manual' and raw_payload is null and sha256_hash is null);

create policy "evidence_delete_manual_member" on evidence
  for delete
  using (is_org_member(organization_id) and source = 'manual' and raw_payload is null and sha256_hash is null);

-- ---------------------------------------------------------------------------
-- 2) controls_checks registry
-- ---------------------------------------------------------------------------
create table if not exists controls_checks (
  id text primary key,
  version int not null default 1 check (version >= 1),
  source text not null,
  title text not null,
  description text,
  linked_control_ids text[] not null default '{}',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table controls_checks enable row level security;

drop policy if exists "controls_checks_read_all" on controls_checks;
create policy "controls_checks_read_all" on controls_checks
  for select using (true);

drop policy if exists "controls_checks_admin_write" on controls_checks;
create policy "controls_checks_admin_write" on controls_checks
  for all
  using (exists (select 1 from organization_memberships where user_id = auth.uid() and role = 'super_admin'))
  with check (exists (select 1 from organization_memberships where user_id = auth.uid() and role = 'super_admin'));

-- ---------------------------------------------------------------------------
-- 3) check_results (immutable evaluation log per check + control + evidence)
-- ---------------------------------------------------------------------------
create table if not exists check_results (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  check_id text not null references controls_checks(id),
  result text not null check (result in ('pass', 'fail', 'unknown')),
  evidence_id uuid not null references evidence(id) on delete restrict,
  control_id uuid references framework_controls(id) on delete set null,
  control_code text not null,
  rule_version int not null check (rule_version >= 1),
  reason text,
  evaluated_at timestamptz not null default now(),
  evaluated_by uuid references profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists check_results_org_control_idx
  on check_results (organization_id, control_code, evaluated_at desc);
create index if not exists check_results_org_check_idx
  on check_results (organization_id, check_id, evaluated_at desc);
create index if not exists check_results_evidence_idx
  on check_results (evidence_id);

alter table check_results enable row level security;

drop policy if exists "check_results_select_member" on check_results;
create policy "check_results_select_member" on check_results
  for select using (is_org_member(organization_id));

drop policy if exists "check_results_insert_member" on check_results;
create policy "check_results_insert_member" on check_results
  for insert with check (is_org_member(organization_id));

-- ---------------------------------------------------------------------------
-- 4) Seed SOC 2 controls + controls_checks registry
-- ---------------------------------------------------------------------------
insert into framework_controls (framework_id, control_id, title, description, category, implementation_guidance)
select f.id, c.control_id, c.title, c.description, c.category, c.guidance
from frameworks f,
(values
  ('CC6.1','Logical access security','Restrict logical access to systems and data','Access Control','Enforce MFA on cloud accounts, IAM users, and source control.'),
  ('CC6.2','User registration and access provisioning','Authorize and verify user access before granting credentials','Access Control','Require 2FA/MFA for all organization accounts and users.'),
  ('CC6.3','Access removal and credential rotation','Modify or revoke access and rotate credentials regularly','Access Control','Rotate active IAM access keys at least every 90 days.'),
  ('CC6.6','Security against external threats','Restrict network and storage boundaries against unauthorized external access','Network & Storage','Enable S3 Public Access Block and block public SSH (0.0.0.0/0:22).'),
  ('CC6.7','Data transmission and encryption at rest','Protect stored and transmitted data using encryption','Data Protection','Enable default EBS and S3 encryption and restrict public bucket access.'),
  ('CC7.1','Configuration and vulnerability management','Detect and prevent unauthorized configuration changes','Infrastructure','Restrict public ingress rules and monitor security configurations.'),
  ('CC7.2','System monitoring','Monitor systems for anomalies and security events','Monitoring','Enable multi-region CloudTrail logging across the AWS account.'),
  ('CC8.1','Change management','Authorise, test and track changes before production merge','Change','Require branch protection and at least 1 PR approval on default branch.')
) as c(control_id, title, description, category, guidance)
where f.slug = 'soc2'
on conflict (framework_id, control_id) do nothing;

insert into controls_checks (id, version, source, title, description, linked_control_ids)
values
  ('gh-branch-protection', 1, 'github', 'Default branch protection enabled', 'Verifies the repository default branch enforces branch protection rules.', array['CC8.1']),
  ('gh-pr-approvals', 1, 'github', 'Pull request approval required (>= 1)', 'Verifies at least one approving review is required before merging to the default branch.', array['CC8.1']),
  ('gh-org-2fa', 1, 'github', 'GitHub organization 2FA enforced', 'Verifies two-factor authentication is mandatory for all organization members.', array['CC6.1','CC6.2']),
  ('aws-root-mfa', 1, 'aws_snapshot', 'AWS root account MFA enabled', 'Verifies the AWS root account has MFA enabled in IAM account summary.', array['CC6.1']),
  ('aws-iam-users-mfa', 1, 'aws_snapshot', 'IAM console users have MFA enabled', 'Verifies every IAM user with console access has an active MFA device.', array['CC6.1','CC6.2']),
  ('aws-s3-public-access-block', 1, 'aws_snapshot', 'S3 Public Access Block enabled on all buckets', 'Verifies BlockPublicAcls, IgnorePublicAcls, BlockPublicPolicy, and RestrictPublicBuckets are true.', array['CC6.6','CC6.7']),
  ('aws-cloudtrail-enabled', 1, 'aws_snapshot', 'Multi-region CloudTrail actively logging', 'Verifies at least one multi-region CloudTrail trail is actively recording events.', array['CC7.2']),
  ('aws-ebs-s3-encryption', 1, 'aws_snapshot', 'Default EBS and S3 encryption enabled', 'Verifies default EBS volume encryption and S3 bucket default encryption are enabled.', array['CC6.7']),
  ('aws-access-keys-age-90d', 1, 'aws_snapshot', 'Active IAM access keys rotated within 90 days', 'Verifies no active IAM access key is older than 90 days.', array['CC6.1','CC6.3']),
  ('aws-sg-ssh-open', 1, 'aws_snapshot', 'No EC2 security group opens SSH (22) to 0.0.0.0/0', 'Verifies security groups do not expose TCP port 22 to the public internet.', array['CC6.6','CC7.1'])
on conflict (id) do update set
  version = excluded.version,
  source = excluded.source,
  title = excluded.title,
  description = excluded.description,
  linked_control_ids = excluded.linked_control_ids,
  updated_at = now();

-- ---------------------------------------------------------------------------
-- 5) Realtime publication
-- ---------------------------------------------------------------------------
do $$
begin
  alter publication supabase_realtime add table controls_checks;
exception when duplicate_object then null;
end $$;

do $$
begin
  alter publication supabase_realtime add table check_results;
exception when duplicate_object then null;
end $$;
