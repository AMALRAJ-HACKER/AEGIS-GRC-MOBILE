import { supabase } from '@/lib/supabase';
import {
  CONTROLS_CHECKS,
  type CheckResultRecord,
  type CheckResultState,
  type ControlCheckDefinition,
} from '@/lib/checkEngine';

export interface StoredCheckResult extends CheckResultRecord {
  id: string;
  created_at: string;
  check?: {
    id: string;
    title: string;
    description: string | null;
    source: string;
    version: number;
    linked_control_ids: string[];
  } | null;
  evidence?: {
    id: string;
    title: string;
    source: string;
    account_repo_id: string | null;
    raw_payload: unknown;
    sha256_hash: string | null;
    captured_at: string | null;
  } | null;
}

export async function fetchControlsChecksRegistry(): Promise<ControlCheckDefinition[]> {
  try {
    const { data, error } = await supabase
      .from('controls_checks')
      .select('id, version, source, title, description, linked_control_ids, is_active')
      .eq('is_active', true)
      .order('id');
    if (error || !data?.length) return [...CONTROLS_CHECKS];
    const localMap = new Map(CONTROLS_CHECKS.map((c) => [c.id, c]));
    return data.map((row: any) => {
      const local = localMap.get(row.id);
      return {
        id: row.id,
        version: Number(row.version ?? local?.version ?? 1),
        source: row.source ?? local?.source ?? 'unknown',
        title: row.title ?? local?.title ?? row.id,
        description: row.description ?? local?.description ?? '',
        linkedControlIds: Array.isArray(row.linked_control_ids)
          ? row.linked_control_ids
          : [...(local?.linkedControlIds ?? [])],
        evaluate: local ? local.evaluate : () => ({ result: 'unknown' as CheckResultState, reason: 'No local evaluator registered.' }),
      };
    });
  } catch {
    return [...CONTROLS_CHECKS];
  }
}

export async function fetchCheckResultsForOrg(
  orgId: string,
  controlCode?: string,
): Promise<StoredCheckResult[]> {
  let query = supabase
    .from('check_results')
    .select(
      '*, check:controls_checks(id, title, description, source, version, linked_control_ids), evidence:evidence(id, title, source, account_repo_id, raw_payload, sha256_hash, captured_at)',
    )
    .eq('organization_id', orgId)
    .order('evaluated_at', { ascending: false })
    .limit(100);

  if (controlCode) {
    query = query.eq('control_code', controlCode);
  }

  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as StoredCheckResult[];
}

export async function fetchEvidenceChecks(orgId: string, evidenceId: string, checkIds?: string[]) {
  let query = supabase
    .from('check_results')
    .select('id, check_id, control_code, result, reason, evaluated_at, check:controls_checks(title, source)')
    .eq('organization_id', orgId)
    .eq('evidence_id', evidenceId)
    .order('check_id')
    .order('control_code');
  if (checkIds?.length) query = query.in('check_id', checkIds);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []).map((row) => ({
    ...row,
    check: Array.isArray(row.check) ? row.check[0] ?? null : row.check,
  }));
}

export async function triggerScheduledScan(orgId: string, scheduleId: string): Promise<{
  processed: number;
  summaries: Array<{
    schedule_id: string;
    target: string;
    status: CheckResultState;
    counts: { pass: number; fail: number; unknown: number };
  }>;
}> {
  const { data, error } = await supabase.functions.invoke('run-scheduled-scans', {
    body: { organization_id: orgId, schedule_id: scheduleId },
  });
  if (error || data?.processed !== 1 || data.summaries?.[0]?.schedule_id !== scheduleId) {
    throw new Error('The selected GitHub repository could not be scanned.');
  }
  return data;
}
