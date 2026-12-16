-- 0013_rollback.sql
-- IMPORTANT: Export automated evidence and check_results first before running this rollback.
-- This script deletes automated evidence rows (where source IS DISTINCT FROM 'manual')
-- and drops the check_results and controls_checks tables.
--
-- Safely reverses supabase/migrations/0013_compliance_check_engine.sql:
--   1. Removes check_results & controls_checks from supabase_realtime (if present).
--   2. Drops check_results and controls_checks tables.
--   3. Drops the append-only trigger & function on evidence.
--   4. Deletes automated evidence rows (where source is distinct from 'manual').
--   5. Drops the 0013 split RLS policies on evidence (see note below to re-create
--      the evidence RLS policy from the latest migration that touches evidence, not 0002).
--   6. Restores evidence.file_path NOT NULL ONLY if no automated / null-path rows exist.
--   7. Drops the automated-evidence constraint, indexes, and new columns.

begin;

-- 1) Remove tables from supabase_realtime publication if present
do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'check_results'
  ) then
    alter publication supabase_realtime drop table public.check_results;
  end if;
exception when undefined_object or undefined_table then null;
end $$;

do $$
begin
  if exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'controls_checks'
  ) then
    alter publication supabase_realtime drop table public.controls_checks;
  end if;
exception when undefined_object or undefined_table then null;
end $$;

-- 2) Drop check_results (must precede deleting automated evidence due to ON DELETE RESTRICT)
--    and controls_checks
drop policy if exists "check_results_select_member" on public.check_results;
drop policy if exists "check_results_insert_member" on public.check_results;
drop table if exists public.check_results;

drop policy if exists "controls_checks_read_all" on public.controls_checks;
drop policy if exists "controls_checks_admin_write" on public.controls_checks;
drop table if exists public.controls_checks;

-- 3) Drop append-only trigger and function on evidence
drop trigger if exists trg_evidence_append_only on public.evidence;
drop function if exists public.prevent_automated_evidence_mutation();

-- 4) Delete automated evidence rows before dropping new evidence columns
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'evidence' and column_name = 'source'
  ) then
    delete from public.evidence where source is distinct from 'manual';
  end if;
end $$;

-- 5) Drop the 0013 split policies on evidence.
-- NOTE: Re-create the policy on public.evidence exactly as it stands in the latest
-- migration (or live pg_policies snapshot taken pre-0013) that touches evidence,
-- rather than assuming 0002_rls.sql.
drop policy if exists "evidence_select_member" on public.evidence;
drop policy if exists "evidence_insert_member" on public.evidence;
drop policy if exists "evidence_update_manual_member" on public.evidence;
drop policy if exists "evidence_delete_manual_member" on public.evidence;

-- 6) Restore file_path NOT NULL only if no automated or null-path rows exist
do $$
declare
  v_has_automated boolean := false;
  v_has_null_path boolean := false;
begin
  select exists (
    select 1 from public.evidence where file_path is null
  ) into v_has_null_path;

  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'evidence' and column_name = 'source'
  ) then
    execute $q$
      select exists (
        select 1 from public.evidence
        where source is distinct from 'manual'
           or raw_payload is not null
           or sha256_hash is not null
      )
    $q$ into v_has_automated;
  end if;

  if not v_has_null_path and not v_has_automated then
    alter table public.evidence alter column file_path set not null;
  else
    raise notice 'Skipping SET NOT NULL on evidence.file_path because automated or null-file_path rows exist.';
  end if;
end $$;

-- 7) Drop automated evidence constraint, indexes, and columns
alter table public.evidence drop constraint if exists evidence_automated_fields_chk;
drop index if exists public.evidence_org_source_captured_idx;
drop index if exists public.evidence_sha256_idx;

alter table public.evidence drop column if exists captured_at;
alter table public.evidence drop column if exists sha256_hash;
alter table public.evidence drop column if exists raw_payload;
alter table public.evidence drop column if exists account_repo_id;
alter table public.evidence drop column if exists source;

commit;
