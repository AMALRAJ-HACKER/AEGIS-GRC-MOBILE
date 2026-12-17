import type { PolicyState } from '@/services/policies';
import type { Tone } from './kit';

export const POLICY_APPROVER_ROLES = new Set(['super_admin', 'org_admin', 'grc_analyst', 'management']);

export function policyStateBadge(s: PolicyState): { label: string; tone: Tone } {
  switch (s.kind) {
    case 'not_started': return { label: 'Not started', tone: 'default' };
    case 'draft': return { label: s.approvedVersion ? `v${s.approvedVersion} · revising` : 'Draft', tone: 'info' };
    case 'changes_requested': return { label: 'Changes requested', tone: 'warning' };
    case 'awaiting_approval': return { label: 'Awaiting approval', tone: 'warning' };
    case 'approved': return s.reviewOverdue ? { label: `v${s.version} · review overdue`, tone: 'critical' } : { label: `Approved v${s.version}`, tone: 'success' };
  }
}

/** Who may approve or reject uploaded evidence (same as review_evidence in migration 0026). */
export const REVIEWER_ROLES = new Set(['super_admin', 'org_admin', 'grc_analyst', 'auditor']);

export function reviewDueState(nextDue: string | null, today = new Date()): 'none' | 'ok' | 'soon' | 'overdue' {
  if (!nextDue) return 'none';
  const due = new Date(`${nextDue.slice(0, 10)}T23:59:59`);
  const days = (due.getTime() - today.getTime()) / 86400_000;
  if (days < 0) return 'overdue';
  if (days <= 14) return 'soon';
  return 'ok';
}
