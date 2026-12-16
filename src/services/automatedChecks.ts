import { FunctionsHttpError } from '@supabase/supabase-js';
import { supabase } from '@/lib/supabase';

/**
 * Automated checks (domain + GitHub security) for the mobile app.
 * Scans run on the easy-checks Edge Function, which evaluates and saves them;
 * this file never writes evidence or results itself. Same backend as the web app.
 */

export type AutoSource = 'domain' | 'github_security';
export type CheckResult = 'pass' | 'fail' | 'unknown';

export interface CheckMeta {
  id: string;
  title: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  source: AutoSource;
}

export interface Outcome {
  checkId: string;
  title: string;
  severity: CheckMeta['severity'];
  result: CheckResult;
  reason: string;
}

export interface Scan {
  id: string;
  source: AutoSource;
  target: string;
  capturedAt: string;
  sha256: string | null;
  outcomes: Outcome[];
}

export interface CheckTarget {
  id: string;
  source: AutoSource;
  target: string;
  enabled: boolean;
  last_run_at: string | null;
  last_status: 'pass' | 'fail' | 'unknown' | 'error' | null;
  last_error: string | null;
}

export const RUN_ROLES = ['super_admin', 'org_admin', 'grc_analyst', 'it_security'];
const OPEN_TASK_STATUSES = ['todo', 'in_progress', 'blocked', 'pending_review'];
const SEVERITY_RANK = { critical: 0, high: 1, medium: 2, low: 3 } as const;
const RESULT_RANK = { fail: 0, unknown: 1, pass: 2 } as const;

export const automationKey = (checkId: string, target: string) => `check:${checkId}:${target}`;

export function normalizeTarget(source: AutoSource, input: string): string | null {
  const value = input.trim().toLowerCase();
  if (source === 'domain') {
    const host = value.replace(/^[a-z]+:\/\//, '').split(/[/?#]/)[0].replace(/:\d+$/, '').replace(/\.$/, '');
    return /^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/.test(host) && !/^\d+(\.\d+){3}$/.test(host) ? host : null;
  }
  const m = input.trim().replace(/\.git$/, '').replace(/\/$/, '').match(/(?:github\.com[/:])?([A-Za-z0-9_.-]{1,100})\/([A-Za-z0-9_.-]{1,100})$/);
  return m ? `${m[1]}/${m[2]}` : null;
}

export async function fetchCheckMeta(): Promise<Record<string, CheckMeta>> {
  const { data, error } = await supabase
    .from('controls_checks')
    .select('id, title, severity, source')
    .in('source', ['domain', 'github_security'])
    .eq('is_active', true);
  if (error) throw error;
  return Object.fromEntries((data ?? []).map((c: any) => [c.id, { ...c, severity: c.severity ?? 'medium' }]));
}

function toOutcomes(rows: { check_id: string; result: CheckResult; reason: string | null }[], meta: Record<string, CheckMeta>): Outcome[] {
  const seen = new Map<string, Outcome>();
  for (const r of rows) {
    if (seen.has(r.check_id)) continue;
    const m = meta[r.check_id];
    seen.set(r.check_id, { checkId: r.check_id, title: m?.title ?? r.check_id, severity: m?.severity ?? 'medium', result: r.result, reason: r.reason ?? '' });
  }
  return [...seen.values()].sort((a, b) => RESULT_RANK[a.result] - RESULT_RANK[b.result] || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]);
}

export function score(outcomes: Outcome[]) {
  const pass = outcomes.filter((o) => o.result === 'pass').length;
  const fail = outcomes.filter((o) => o.result === 'fail').length;
  return { pass, fail, unknown: outcomes.length - pass - fail, pct: pass + fail ? Math.round((pass / (pass + fail)) * 100) : null };
}

/** Runs a scan on the server. The optional GitHub token is used for this request only and never stored. */
export async function runScan(organizationId: string, source: AutoSource, input: string, meta: Record<string, CheckMeta>, token?: string): Promise<Scan> {
  const target = normalizeTarget(source, input);
  if (!target) throw new Error(source === 'domain' ? 'Enter a domain such as example.com.' : 'Enter a repository as owner/repo.');
  const { data, error } = await supabase.functions.invoke('easy-checks', {
    body: { action: 'scan', organization_id: organizationId, source, target, token: token?.trim() || undefined },
  });
  if (error) {
    if (error instanceof FunctionsHttpError) {
      const body = await error.context?.json?.().catch(() => null);
      if (error.context?.status === 404 && !body?.error) throw new Error('Scanning is not set up yet: the easy-checks function is not deployed.');
      throw new Error(body?.error ?? `Scan failed (HTTP ${error.context?.status}).`);
    }
    throw new Error('Could not reach the scanning service. Check your connection.');
  }
  const ev = data?.evidence;
  return {
    id: ev.id,
    source,
    target: ev.account_repo_id ?? target,
    capturedAt: ev.captured_at,
    sha256: ev.sha256_hash ?? null,
    outcomes: toOutcomes(data.outcomes ?? [], meta),
  };
}

export async function fetchRecentScans(organizationId: string, meta: Record<string, CheckMeta>, limit = 10): Promise<Scan[]> {
  const { data, error } = await supabase
    .from('evidence')
    .select('id, source, account_repo_id, sha256_hash, captured_at, check_results(check_id, result, reason)')
    .eq('organization_id', organizationId)
    .in('source', ['domain', 'github_security'])
    .order('captured_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []).map((row: any) => ({
    id: row.id,
    source: row.source,
    target: row.account_repo_id ?? '—',
    capturedAt: row.captured_at,
    sha256: row.sha256_hash,
    outcomes: toOutcomes(row.check_results ?? [], meta),
  }));
}

export async function fetchTargets(organizationId: string): Promise<CheckTarget[]> {
  const { data, error } = await supabase
    .from('check_targets')
    .select('id, source, target, enabled, last_run_at, last_status, last_error')
    .eq('organization_id', organizationId)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return (data ?? []) as CheckTarget[];
}

export async function addTarget(organizationId: string, userId: string, source: AutoSource, target: string) {
  const { error } = await supabase.from('check_targets').insert({ organization_id: organizationId, source, target, enabled: true, created_by: userId });
  if (error && error.code !== '23505') throw error;
}

export async function setTargetEnabled(id: string, enabled: boolean) {
  const { error } = await supabase.from('check_targets').update({ enabled, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) throw error;
}

export async function removeTarget(id: string) {
  const { error } = await supabase.from('check_targets').delete().eq('id', id);
  if (error) throw error;
}

export async function fetchOpenTasks(organizationId: string, keys: string[]): Promise<Record<string, string>> {
  if (!keys.length) return {};
  const { data, error } = await supabase
    .from('tasks')
    .select('id, automation_key')
    .eq('organization_id', organizationId)
    .in('automation_key', keys)
    .in('status', OPEN_TASK_STATUSES);
  if (error) return {};
  return Object.fromEntries((data ?? []).map((t: any) => [t.automation_key, t.id]));
}
