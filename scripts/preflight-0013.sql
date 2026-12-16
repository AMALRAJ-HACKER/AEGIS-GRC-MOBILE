-- preflight-0013.sql
-- Read-only preflight checks before applying 0013_compliance_check_engine.sql to production.
-- Run with: ./node_modules/.bin/supabase db query --remote=<prod-ref> --read-only --file scripts/preflight-0013.sql

-- 1) Evidence rows with NULL file_path (would block rollback SET NOT NULL; fine for 0013 forward migration)
select
  'evidence_null_file_path' as check_name,
  count(*) as count,
  case when count(*) = 0 then 'OK' else 'WARN: null file_path rows exist' end as status
from public.evidence
where file_path is null;

-- 2) Check if any 0013 columns already exist on public.evidence
select
  'evidence_existing_0013_columns' as check_name,
  coalesce(string_agg(column_name, ', ' order by column_name), 'none') as existing_columns
from information_schema.columns
where table_schema = 'public'
  and table_name = 'evidence'
  and column_name in ('source', 'account_repo_id', 'raw_payload', 'sha256_hash', 'captured_at');

-- 3) Check if controls_checks or check_results tables already exist
select
  'existing_0013_tables' as check_name,
  coalesce(string_agg(table_name, ', ' order by table_name), 'none') as existing_tables
from information_schema.tables
where table_schema = 'public'
  and table_name in ('controls_checks', 'check_results');

-- 4) Check existing RLS policies on public.evidence
select
  'evidence_rls_policies' as check_name,
  coalesce(string_agg(policyname, ', ' order by policyname), 'none') as policies
from pg_policies
where schemaname = 'public'
  and tablename = 'evidence';

-- 5) Check for duplicate (framework_id, control_id) rows in framework_controls
select
  'duplicate_framework_controls' as check_name,
  count(*) as duplicate_groups,
  case when count(*) = 0 then 'OK' else 'CONFLICT: duplicates found' end as status
from (
  select framework_id, control_id
  from public.framework_controls
  group by framework_id, control_id
  having count(*) > 1
) dup;

-- 6) Check SOC 2 framework existence and which target controls already exist vs will be inserted
select
  'soc2_framework_status' as check_name,
  count(*) as soc2_framework_count,
  case when count(*) = 1 then 'OK' else 'WARN: soc2 framework missing or duplicated' end as status
from public.frameworks
where slug = 'soc2';

with target_codes(code) as (
  values ('CC6.1'), ('CC6.2'), ('CC6.3'), ('CC6.6'), ('CC6.7'), ('CC7.1'), ('CC7.2'), ('CC8.1')
)
select
  t.code as soc2_control_id,
  case when fc.id is not null then 'already_exists' else 'will_seed' end as status
from target_codes t
left join public.frameworks f on f.slug = 'soc2'
left join public.framework_controls fc on fc.framework_id = f.id and fc.control_id = t.code
order by t.code;

-- 7) Check duplicate control_id across different frameworks (informational: 0013 resolves soc2 explicitly)
select
  fc.control_id,
  count(*) as occurrences,
  string_agg(f.slug, ', ' order by f.slug) as framework_slugs
from public.framework_controls fc
join public.frameworks f on f.id = fc.framework_id
where fc.control_id in ('CC6.1', 'CC6.2', 'CC6.3', 'CC6.6', 'CC6.7', 'CC7.1', 'CC7.2', 'CC8.1')
group by fc.control_id
having count(*) > 1;
