import type { CheckResultState } from './types';

export interface CheckRunSnapshot {
  id?: string;
  check_id: string;
  control_id?: string | null;
  control_code: string;
  result: CheckResultState | string;
  reason?: string;
  evaluated_at: string;
  evidence_id?: string;
  account_repo_id?: string | null;
}

export interface FailedSinceYesterdayAlert {
  check_id: string;
  control_code: string;
  control_id: string | null;
  previous_result: 'pass';
  current_result: 'fail';
  previous_evaluated_at: string;
  current_evaluated_at: string;
  evidence_id: string | null;
  title: string;
  reason: string;
}

const SECRET_FIELD_RE = /(?:token|secret|private[_-]?key|password|pat|credential|auth)/i;

/**
 * Guard verifying a GitHub App schedule payload contains only non-secret
 * metadata (`installationId`, `owner`, `repo`, `githubOrg`) and never a PAT or key.
 */
export function assertNoSecretsInScheduleInput(input: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(input)) {
    if (SECRET_FIELD_RE.test(k) && v !== undefined && v !== null && String(v).trim() !== '') {
      throw new Error(`Schedules must not contain secret field "${k}". Use GitHub App installation_id only.`);
    }
    if (typeof v === 'string' && /(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+|BEGIN (?:RSA )?PRIVATE KEY)/i.test(v)) {
      throw new Error('Schedules must never contain GitHub tokens or private keys.');
    }
  }
}

/**
 * Pure deterministic regression detector ("failed since yesterday"):
 * Compares each newly recorded check result against the immediately preceding
 * scan for the same (check_id, control_code) within `lookbackHours`.
 * Only an explicit previous `'pass'` followed by a current `'fail'` triggers
 * a regression (`'unknown'` is never treated as `'pass'`).
 */
export function detectFailedSinceYesterday(
  previousResults: readonly CheckRunSnapshot[],
  currentResults: readonly CheckRunSnapshot[],
  lookbackHours = 48,
): FailedSinceYesterdayAlert[] {
  const maxAgeMs = lookbackHours * 60 * 60 * 1000;
  const alerts: FailedSinceYesterdayAlert[] = [];

  for (const current of currentResults) {
    if (current.result !== 'fail') continue;

    const currentMs = new Date(current.evaluated_at).getTime();
    if (!Number.isFinite(currentMs)) continue;

    // Find the most recent prior run for the exact same check + control
    const candidates = previousResults
      .filter((prev) => {
        if (prev.check_id !== current.check_id || prev.control_code !== current.control_code) {
          return false;
        }
        if (current.id && prev.id && current.id === prev.id) {
          return false;
        }
        const prevMs = new Date(prev.evaluated_at).getTime();
        return Number.isFinite(prevMs) && prevMs < currentMs;
      })
      .sort((a, b) => new Date(b.evaluated_at).getTime() - new Date(a.evaluated_at).getTime());

    const latestPrev = candidates[0];
    if (!latestPrev) continue;

    const prevMs = new Date(latestPrev.evaluated_at).getTime();
    if (currentMs - prevMs > maxAgeMs) continue;

    // Crucial invariant: "unknown" is NEVER a pass.
    if (latestPrev.result !== 'pass') continue;

    alerts.push({
      check_id: current.check_id,
      control_code: current.control_code,
      control_id: current.control_id ?? latestPrev.control_id ?? null,
      previous_result: 'pass',
      current_result: 'fail',
      previous_evaluated_at: latestPrev.evaluated_at,
      current_evaluated_at: current.evaluated_at,
      evidence_id: current.evidence_id ?? null,
      title: `Failed since yesterday: ${current.control_code} (${current.check_id})`,
      reason: current.reason || 'Compliance check regressed from pass to fail.',
    });
  }

  return alerts;
}
