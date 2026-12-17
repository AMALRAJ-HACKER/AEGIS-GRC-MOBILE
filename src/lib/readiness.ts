// Readiness scoring shared by the framework list, dashboard and controls page.
//
// A control counts towards the score only when it is VERIFIED:
//   status is "implemented" AND it is backed by proof — at least one linked
//   evidence item that a reviewer has APPROVED and that has not expired, or
//   automated checks that are all passing. Evidence still waiting for review
//   makes the control "awaiting review", not verified. For controls checks only partly cover
//   (automationCoverage "partial", e.g. DPDP s.8(5)) passing checks are
//   supporting evidence, not proof: a linked document is still required.
// "Not applicable" controls are excluded from the denominator. A control
// marked implemented without proof is reported as "needs evidence", never
// as compliant: an auditor would not accept it either.

export interface EvidenceLite {
  status?: string | null;
  expiry_date?: string | null;
}

export type Readiness =
  | 'verified'
  | 'needs_evidence'
  | 'awaiting_review'
  | 'failing'
  | 'in_progress'
  | 'not_started'
  | 'not_applicable';

export interface ReadinessInput {
  status: string;
  automatedStatus?: 'passing' | 'failing' | 'partial' | null;
  /** 'partial' when automated checks can only support, not prove, the control. */
  automationCoverage?: 'full' | 'partial' | null;
  evidence: EvidenceLite[];
}

/** Evidence an auditor would accept today: not rejected, not marked expired, not past its expiry date. */
export function isEvidenceCurrent(e: EvidenceLite, today: Date = new Date()): boolean {
  if (e.status === 'rejected' || e.status === 'expired') return false;
  if (e.expiry_date) {
    const end = new Date(`${e.expiry_date.slice(0, 10)}T23:59:59`);
    if (!Number.isNaN(end.getTime()) && end < today) return false;
  }
  return true;
}

/** Current evidence that a reviewer has approved (automated evidence is approved when captured). */
export function isEvidenceAccepted(e: EvidenceLite, today: Date = new Date()): boolean {
  return e.status === 'approved' && isEvidenceCurrent(e, today);
}

export function controlReadiness(c: ReadinessInput, today: Date = new Date()): Readiness {
  if (c.status === 'not_applicable') return 'not_applicable';
  if (c.status === 'non_compliant' || c.automatedStatus === 'failing') return 'failing';
  if (c.status === 'implemented') {
    const automationProves = c.automatedStatus === 'passing' && c.automationCoverage !== 'partial';
    if (automationProves || c.evidence.some((e) => isEvidenceAccepted(e, today))) return 'verified';
    return c.evidence.some((e) => isEvidenceCurrent(e, today)) ? 'awaiting_review' : 'needs_evidence';
  }
  if (c.status === 'not_started') return 'not_started';
  return 'in_progress'; // in_progress, needs_review
}

export interface ReadinessSummary {
  total: number;
  applicable: number;
  verified: number;
  needsEvidence: number;
  awaitingReview: number;
  failing: number;
  inProgress: number;
  notStarted: number;
  notApplicable: number;
  /** verified / applicable, 0-100. */
  score: number;
}

export function summarizeReadiness(rows: ReadinessInput[], today: Date = new Date()): ReadinessSummary {
  const s: ReadinessSummary = {
    total: rows.length, applicable: 0, verified: 0, needsEvidence: 0, awaitingReview: 0, failing: 0,
    inProgress: 0, notStarted: 0, notApplicable: 0, score: 0,
  };
  for (const r of rows) {
    switch (controlReadiness(r, today)) {
      case 'verified': s.verified++; break;
      case 'needs_evidence': s.needsEvidence++; break;
      case 'awaiting_review': s.awaitingReview++; break;
      case 'failing': s.failing++; break;
      case 'in_progress': s.inProgress++; break;
      case 'not_started': s.notStarted++; break;
      case 'not_applicable': s.notApplicable++; break;
    }
  }
  s.applicable = s.total - s.notApplicable;
  s.score = s.applicable ? Math.round((s.verified / s.applicable) * 100) : 0;
  return s;
}

export const READINESS_LABEL: Record<Readiness, string> = {
  verified: 'Verified',
  needs_evidence: 'Needs evidence',
  awaiting_review: 'Awaiting review',
  failing: 'Failing',
  in_progress: 'In progress',
  not_started: 'Not started',
  not_applicable: 'Not applicable',
};

export const READINESS_TONE: Record<Readiness, 'success' | 'warning' | 'critical' | 'info' | 'neutral'> = {
  verified: 'success',
  needs_evidence: 'warning',
  awaiting_review: 'info',
  failing: 'critical',
  in_progress: 'info',
  not_started: 'neutral',
  not_applicable: 'neutral',
};

export const REVIEW_FREQUENCY_LABEL: Record<string, string> = {
  continuous: 'Continuously monitored',
  quarterly: 'Review quarterly',
  annual: 'Review annually',
  event: 'When it happens',
};
