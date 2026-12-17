// Auditor-ready readiness report for one framework.
//
// Pure functions: the service layer fetches data, this module builds the
// report model and renders it as printable HTML (save as PDF) and a control
// matrix CSV. Rules:
//  - Every applicable control appears, with its status, the evidence behind
//    it and the latest automated results — nothing is summarised away.
//  - Gaps are listed, not hidden: failing, needs-evidence, not started,
//    unowned, and evidence that expires soon.
//  - "Not applicable" always shows the recorded reason.
//  - The report is management's self-assessment, never an audit opinion.

import { READINESS_LABEL, REVIEW_FREQUENCY_LABEL, isEvidenceCurrent, type Readiness } from './readiness';
import { redactGitHubSecrets } from './checkEngine';
import { CERT_IN_HOURS, DPB_REPORT_HOURS, REQUEST_TYPES } from './regulatory';

const DAY = 86400_000;
export const EXPIRY_WARNING_DAYS = 30;

// ---------------------------------------------------------------------------
// Inputs
// ---------------------------------------------------------------------------

export interface ReportControlInput {
  assessmentId: string | null;
  controlId: string;
  controlCode: string;
  title: string;
  category: string;
  status: string;
  readiness: Readiness;
  ownerName: string | null;
  reviewFrequency: string | null;
  updatedAt: string | null;
  naReason: string | null;
  notes: string | null;
  evidenceGuidance: string | null;
  automationCoverage: 'full' | 'partial' | null;
  lastReviewedAt?: string | null;
  nextReviewDue?: string | null;
}

export interface ReportEvidenceInput {
  id: string;
  title: string;
  status: string | null;
  expiry_date: string | null;
  created_at: string | null;
  source: string | null;
  sha256_hash: string | null;
  captured_at: string | null;
  /** SHA-256 of an uploaded file (migration 0026). */
  file_sha256?: string | null;
  reviewed_at?: string | null;
  reviewer_name?: string | null;
  self_reviewed?: boolean | null;
}

export interface ReportCheckResultInput {
  check_id: string;
  control_code: string;
  control_id?: string | null;
  result: string;
  reason?: string | null;
  evaluated_at: string;
  rule_version?: number | null;
  check?: { title?: string | null; source?: string | null } | null;
  evidence?: { account_repo_id?: string | null; sha256_hash?: string | null } | null;
}

export interface ReportIncidentInput {
  detected_at: string;
  status: string;
  cert_in_reportable: boolean;
  cert_in_reported_at: string | null;
  personal_data_involved: boolean;
  dpb_intimated_at: string | null;
  dpb_report_submitted_at: string | null;
  principals_notified_at: string | null;
}

export interface ReportRequestInput {
  request_type: string;
  status: string;
  received_at: string;
  due_at: string;
  completed_at: string | null;
}

export interface AuditReportInput {
  organizationName: string;
  framework: { id: string; name: string; version?: string | null; slug?: string | null; supportLevel?: string | null };
  generatedBy: string;
  generatedAt?: Date;
  controls: readonly ReportControlInput[];
  /** Evidence linked to each assessment id. */
  evidenceByAssessment: ReadonlyMap<string, readonly ReportEvidenceInput[]>;
  checkResults: readonly ReportCheckResultInput[];
  scope?: { questions: readonly { key: string; question: string }[]; answers: Record<string, boolean>; answeredAt: string | null } | null;
  incidents?: readonly ReportIncidentInput[] | null;
  privacyRequests?: readonly ReportRequestInput[] | null;
}

// ---------------------------------------------------------------------------
// Model
// ---------------------------------------------------------------------------

export interface AuditEvidence {
  title: string; status: string; current: boolean; addedAt: string | null; expiry: string | null;
  expiringSoon: boolean; source: string; sha256: string | null;
  reviewedBy: string | null; reviewedAt: string | null; selfReviewed: boolean;
}

export interface AuditCheck {
  checkId: string; name: string; result: 'pass' | 'fail' | 'unknown'; evaluatedAt: string; target: string | null;
  ruleVersion: string; reason: string | null; sha256: string | null;
}

export interface AuditControl {
  code: string; title: string; category: string; status: string; readiness: Readiness; readinessLabel: string;
  owner: string | null; reviewFrequency: string | null; lastUpdated: string | null; naReason: string | null; notes: string | null;
  automationCoverage: 'full' | 'partial' | null; evidence: AuditEvidence[]; checks: AuditCheck[];
  lastReviewedAt: string | null; nextReviewDue: string | null; reviewOverdue: boolean;
}

export type ExceptionSeverity = 'high' | 'medium' | 'low';
export interface AuditException { code: string; title: string; severity: ExceptionSeverity; issue: string; owner: string | null }

export interface RegisterSummary {
  incidents: null | {
    total: number; open: number;
    certInReportable: number; certInOnTime: number; certInLate: number; certInOutstanding: number;
    personalDataBreaches: number; boardReportOnTime: number; boardReportLate: number; boardReportOutstanding: number;
    principalsOutstanding: number;
  };
  requests: null | {
    total: number; open: number; overdue: number; closed: number; closedOnTime: number;
    byType: { label: string; count: number }[];
  };
}

export interface AuditReport {
  meta: {
    organization: string; framework: string; version: string; slug: string; supportLevel: string;
    generatedAt: string; generatedBy: string;
  };
  summary: {
    total: number; applicable: number; verified: number; needsEvidence: number; awaitingReview: number; failing: number; inProgress: number;
    reviewsOverdue: number;
    notStarted: number; notApplicable: number; score: number; owned: number; evidenceItems: number; currentEvidence: number;
    expiringSoon: number; checksPassing: number; checksFailing: number; checksUnknown: number;
  };
  scope: { answeredAt: string | null; items: { question: string; answer: boolean }[] } | null;
  exceptions: AuditException[];
  controls: AuditControl[];
  registers: RegisterSummary | null;
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

const TOKEN_RE = /\b(bearer\s+[A-Za-z0-9._~+/=-]{8,}|(?:api[_-]?key|secret[_-]?access[_-]?key|client[_-]?secret|password|token)\s*[:=]\s*[^\s,;]+)/gi;
/** Report text never carries credentials, whatever was typed into notes. */
export function clean(v: unknown): string {
  if (v === null || v === undefined) return '';
  return redactGitHubSecrets(String(v)).replace(TOKEN_RE, '[REDACTED]').trim();
}

const naturalCode = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
const SEVERITY_RANK: Record<ExceptionSeverity, number> = { high: 0, medium: 1, low: 2 };

function resultState(v: string): 'pass' | 'fail' | 'unknown' {
  return v === 'pass' || v === 'fail' ? v : 'unknown';
}

export function buildAuditReport(input: AuditReportInput): AuditReport {
  const now = input.generatedAt ?? new Date();
  const soon = new Date(now.getTime() + EXPIRY_WARNING_DAYS * DAY);

  // Latest result per (control, check). Results arrive in any order.
  const latest = new Map<string, ReportCheckResultInput>();
  for (const r of input.checkResults) {
    const key = `${r.control_code}|${r.check_id}`;
    const prev = latest.get(key);
    if (!prev || new Date(r.evaluated_at) > new Date(prev.evaluated_at)) latest.set(key, r);
  }
  const checksByCode = new Map<string, ReportCheckResultInput[]>();
  latest.forEach((r) => {
    const list = checksByCode.get(r.control_code) ?? [];
    list.push(r);
    checksByCode.set(r.control_code, list);
  });

  const controls: AuditControl[] = [...input.controls]
    .sort((a, b) => naturalCode(a.controlCode, b.controlCode))
    .map((c) => {
      const ev = (c.assessmentId ? input.evidenceByAssessment.get(c.assessmentId) : undefined) ?? [];
      const evidence: AuditEvidence[] = ev.map((e) => {
        const current = isEvidenceCurrent({ status: e.status, expiry_date: e.expiry_date }, now);
        const end = e.expiry_date ? new Date(`${e.expiry_date.slice(0, 10)}T23:59:59`) : null;
        return {
          title: clean(e.title) || 'Untitled', status: e.status ?? 'pending', current,
          addedAt: e.captured_at ?? e.created_at, expiry: e.expiry_date,
          expiringSoon: !!(current && end && end <= soon),
          source: e.source === 'policy' ? 'Approved policy' : e.source === 'manual' || !e.source ? 'Uploaded' : 'Automated',
          sha256: e.sha256_hash ?? e.file_sha256 ?? null,
          reviewedBy: e.source === 'manual' || e.source === 'policy' || !e.source ? (e.reviewer_name ? clean(e.reviewer_name) : null) : 'Automated capture',
          reviewedAt: e.reviewed_at ?? null,
          selfReviewed: !!e.self_reviewed,
        };
      }).sort((a, b) => Number(b.current) - Number(a.current) || String(b.addedAt).localeCompare(String(a.addedAt)));

      const checks: AuditCheck[] = (checksByCode.get(c.controlCode) ?? [])
        .map((r) => ({
          checkId: r.check_id, name: clean(r.check?.title) || r.check_id, result: resultState(r.result), evaluatedAt: r.evaluated_at,
          target: r.evidence?.account_repo_id ? clean(r.evidence.account_repo_id) : null,
          ruleVersion: `v${Number(r.rule_version ?? 1)}`, reason: r.reason ? clean(r.reason) : null,
          sha256: r.evidence?.sha256_hash ?? null,
        }))
        .sort((a, b) => a.name.localeCompare(b.name));

      return {
        code: clean(c.controlCode), title: clean(c.title), category: clean(c.category) || 'General', status: c.status,
        readiness: c.readiness, readinessLabel: READINESS_LABEL[c.readiness],
        owner: c.ownerName ? clean(c.ownerName) : null,
        reviewFrequency: c.reviewFrequency ? REVIEW_FREQUENCY_LABEL[c.reviewFrequency] ?? c.reviewFrequency : null,
        lastUpdated: c.updatedAt, naReason: c.naReason ? clean(c.naReason) : null, notes: c.notes ? clean(c.notes) : null,
        automationCoverage: c.automationCoverage, evidence, checks,
        lastReviewedAt: c.lastReviewedAt ?? null,
        nextReviewDue: c.nextReviewDue ?? null,
        reviewOverdue: !!(c.nextReviewDue && c.readiness !== 'not_applicable' && new Date(`${c.nextReviewDue.slice(0, 10)}T23:59:59+05:30`) < now),
      };
    });

  const applicable = controls.filter((c) => c.readiness !== 'not_applicable');
  const count = (r: Readiness) => controls.filter((c) => c.readiness === r).length;
  const verified = count('verified');
  const allChecks = controls.flatMap((c) => c.checks);

  // Exceptions, most serious first.
  const exceptions: AuditException[] = [];
  for (const c of applicable) {
    const failed = c.checks.filter((k) => k.result === 'fail');
    if (c.readiness === 'failing') {
      exceptions.push({
        code: c.code, title: c.title, severity: 'high', owner: c.owner,
        issue: failed.length
          ? `Automated check${failed.length > 1 ? 's' : ''} failing: ${failed.map((k) => k.name + (k.target ? ` (${k.target})` : '')).join('; ')}`
          : 'Marked non-compliant.',
      });
    } else if (c.readiness === 'needs_evidence') {
      exceptions.push({ code: c.code, title: c.title, severity: 'high', owner: c.owner,
        issue: c.evidence.length ? 'Marked implemented, but all linked evidence is rejected or expired.' : 'Marked implemented, but no evidence is linked.' });
    } else if (c.readiness === 'awaiting_review') {
      exceptions.push({ code: c.code, title: c.title, severity: 'medium', owner: c.owner,
        issue: 'Evidence is linked but has not been approved by a reviewer.' });
    } else if (c.readiness === 'not_started' || c.readiness === 'in_progress') {
      exceptions.push({ code: c.code, title: c.title, severity: 'medium', owner: c.owner,
        issue: c.readiness === 'not_started' ? 'Not started.' : 'Implementation in progress.' });
    }
    if (c.reviewOverdue) {
      exceptions.push({ code: c.code, title: c.title, severity: 'medium', owner: c.owner,
        issue: `Periodic review overdue since ${c.nextReviewDue}.` });
    }
    if (!c.owner) {
      exceptions.push({ code: c.code, title: c.title, severity: 'low', owner: null, issue: 'No owner assigned.' });
    }
    const expiring = c.evidence.filter((e) => e.expiringSoon);
    if (expiring.length && c.readiness === 'verified') {
      exceptions.push({ code: c.code, title: c.title, severity: 'low', owner: c.owner,
        issue: `Evidence expires within ${EXPIRY_WARNING_DAYS} days: ${expiring.map((e) => `${e.title} (${e.expiry})`).join('; ')}` });
    }
  }
  exceptions.sort((a, b) => SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] || naturalCode(a.code, b.code));

  const scope = input.scope && input.scope.questions.length
    ? {
      answeredAt: input.scope.answeredAt,
      items: input.scope.questions.map((q) => ({ question: clean(q.question), answer: input.scope!.answers[q.key] !== false })),
    }
    : null;

  return {
    meta: {
      organization: clean(input.organizationName) || 'Workspace',
      framework: clean(input.framework.name),
      version: clean(input.framework.version) || '—',
      slug: clean(input.framework.slug) || '',
      supportLevel: input.framework.supportLevel === 'core' ? 'Fully supported' : 'Preview',
      generatedAt: now.toISOString(),
      generatedBy: clean(input.generatedBy) || 'Unknown user',
    },
    summary: {
      total: controls.length,
      applicable: applicable.length,
      verified,
      needsEvidence: count('needs_evidence'),
      awaitingReview: count('awaiting_review'),
      reviewsOverdue: controls.filter((c) => c.reviewOverdue).length,
      failing: count('failing'),
      inProgress: count('in_progress'),
      notStarted: count('not_started'),
      notApplicable: count('not_applicable'),
      score: applicable.length ? Math.round((verified / applicable.length) * 100) : 0,
      owned: applicable.filter((c) => c.owner).length,
      evidenceItems: controls.reduce((n, c) => n + c.evidence.length, 0),
      currentEvidence: controls.reduce((n, c) => n + c.evidence.filter((e) => e.current).length, 0),
      expiringSoon: controls.reduce((n, c) => n + c.evidence.filter((e) => e.expiringSoon).length, 0),
      checksPassing: allChecks.filter((k) => k.result === 'pass').length,
      checksFailing: allChecks.filter((k) => k.result === 'fail').length,
      checksUnknown: allChecks.filter((k) => k.result === 'unknown').length,
    },
    scope,
    exceptions,
    controls,
    registers: summarizeRegisters(input.incidents, input.privacyRequests, now),
  };
}

export function summarizeRegisters(
  incidents: readonly ReportIncidentInput[] | null | undefined,
  requests: readonly ReportRequestInput[] | null | undefined,
  now: Date,
): RegisterSummary | null {
  if (!incidents && !requests) return null;
  const by = (d: string | null, start: string, hours: number) => !!d && new Date(d).getTime() <= new Date(start).getTime() + hours * 3600_000;

  let inc: RegisterSummary['incidents'] = null;
  if (incidents) {
    const rep = incidents.filter((i) => i.cert_in_reportable);
    const pdb = incidents.filter((i) => i.personal_data_involved);
    inc = {
      total: incidents.length,
      open: incidents.filter((i) => i.status !== 'closed').length,
      certInReportable: rep.length,
      certInOnTime: rep.filter((i) => by(i.cert_in_reported_at, i.detected_at, CERT_IN_HOURS)).length,
      certInLate: rep.filter((i) => i.cert_in_reported_at && !by(i.cert_in_reported_at, i.detected_at, CERT_IN_HOURS)).length,
      certInOutstanding: rep.filter((i) => !i.cert_in_reported_at).length,
      personalDataBreaches: pdb.length,
      boardReportOnTime: pdb.filter((i) => by(i.dpb_report_submitted_at, i.detected_at, DPB_REPORT_HOURS)).length,
      boardReportLate: pdb.filter((i) => i.dpb_report_submitted_at && !by(i.dpb_report_submitted_at, i.detected_at, DPB_REPORT_HOURS)).length,
      boardReportOutstanding: pdb.filter((i) => !i.dpb_report_submitted_at).length,
      principalsOutstanding: pdb.filter((i) => !i.principals_notified_at).length,
    };
  }

  let req: RegisterSummary['requests'] = null;
  if (requests) {
    const closedList = requests.filter((r) => r.status === 'completed' || r.status === 'rejected');
    req = {
      total: requests.length,
      open: requests.length - closedList.length,
      overdue: requests.filter((r) => r.status !== 'completed' && r.status !== 'rejected' && new Date(r.due_at) < now).length,
      closed: closedList.length,
      closedOnTime: closedList.filter((r) => r.completed_at && new Date(r.completed_at) <= new Date(r.due_at)).length,
      byType: REQUEST_TYPES.map((t) => ({ label: t.label, count: requests.filter((r) => r.request_type === t.value).length })).filter((t) => t.count > 0),
    };
  }
  return { incidents: inc, requests: req };
}

// ---------------------------------------------------------------------------
// Render
// ---------------------------------------------------------------------------

function esc(v: unknown): string {
  return clean(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/** Dates in IST, as Indian auditors and regulators expect. */
export function reportDate(v: string | null | undefined, withTime = false): string {
  if (!v) return '—';
  const d = new Date(v.length === 10 ? `${v}T00:00:00+05:30` : v);
  if (Number.isNaN(d.getTime())) return '—';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit', hour12: false } : {}),
  }).format(d) + (withTime ? ' IST' : '');
}

const READINESS_CLASS: Record<Readiness, string> = {
  verified: 'ok', needs_evidence: 'warn', awaiting_review: 'info', failing: 'bad', in_progress: 'info', not_started: 'muted', not_applicable: 'muted',
};
const STATUS_TEXT: Record<string, string> = {
  implemented: 'Implemented', in_progress: 'In progress', not_started: 'Not started', needs_review: 'Needs review',
  non_compliant: 'Non-compliant', not_applicable: 'Not applicable',
};
const pct = (n: number, d: number) => (d ? `${Math.round((n / d) * 100)}%` : '—');

export function buildAuditReportHtml(r: AuditReport, fingerprint: string): string {
  const s = r.summary;
  const tile = (label: string, value: string | number, cls = '') => `<div class="tile ${cls}"><div class="v">${esc(value)}</div><div class="l">${esc(label)}</div></div>`;

  const scopeHtml = r.scope
    ? `<table><thead><tr><th>Scoping question</th><th style="width:70px">Answer</th></tr></thead><tbody>${r.scope.items
      .map((i) => `<tr><td>${esc(i.question)}</td><td>${i.answer ? 'Yes' : '<b>No</b>'}</td></tr>`).join('')}</tbody></table>
      <p class="small">Answered ${esc(reportDate(r.scope.answeredAt, true))}. Controls that only apply to a “No” answer are marked Not applicable, with the reason recorded below.</p>`
    : '<p class="small">No scoping questions were answered for this framework; every control is treated as applicable unless marked otherwise with a reason.</p>';

  const naRows = r.controls.filter((c) => c.readiness === 'not_applicable');
  const naHtml = naRows.length
    ? `<table><thead><tr><th style="width:110px">Control</th><th>Title</th><th>Reason recorded</th></tr></thead><tbody>${naRows
      .map((c) => `<tr><td class="mono">${esc(c.code)}</td><td>${esc(c.title)}</td><td>${esc(c.naReason) || '<span class="bad-t">No reason recorded</span>'}</td></tr>`).join('')}</tbody></table>`
    : '<p class="small">No controls are excluded.</p>';

  const excHtml = r.exceptions.length
    ? `<table><thead><tr><th style="width:70px">Severity</th><th style="width:110px">Control</th><th>Issue</th><th style="width:120px">Owner</th></tr></thead><tbody>${r.exceptions
      .map((e) => `<tr><td><span class="pill ${e.severity === 'high' ? 'bad' : e.severity === 'medium' ? 'warn' : 'muted'}">${e.severity}</span></td><td class="mono">${esc(e.code)}</td><td><b>${esc(e.title)}</b><br>${esc(e.issue)}</td><td>${esc(e.owner) || '—'}</td></tr>`).join('')}</tbody></table>`
    : '<p>No open exceptions: every applicable control is verified, owned and has current evidence.</p>';

  const controlHtml = r.controls.map((c) => {
    const ev = c.evidence.length
      ? `<ul>${c.evidence.map((e) => `<li class="${e.current ? '' : 'stale'}">${esc(e.title)} <span class="small">· ${esc(e.source)} ${esc(reportDate(e.addedAt))} · ${esc(e.status)}${e.expiry ? ` · expires ${esc(reportDate(e.expiry))}` : ''}${e.current ? '' : ' · <b>not current</b>'}${e.reviewedBy && e.reviewedBy !== 'Automated capture' ? ` · reviewed by ${esc(e.reviewedBy)}${e.reviewedAt ? ` ${esc(reportDate(e.reviewedAt))}` : ''}${e.selfReviewed ? ' (self-reviewed)' : ''}` : ''}${e.sha256 ? ` · <span class="mono">sha256 ${esc(e.sha256.slice(0, 16))}…</span>` : ''}</span></li>`).join('')}</ul>`
      : '<p class="small">No evidence linked.</p>';
    const ck = c.checks.length
      ? `<ul>${c.checks.map((k) => `<li><span class="pill ${k.result === 'pass' ? 'ok' : k.result === 'fail' ? 'bad' : 'muted'}">${k.result}</span> ${esc(k.name)}${k.target ? ` <span class="small">(${esc(k.target)})</span>` : ''} <span class="small">· ${esc(reportDate(k.evaluatedAt, true))} · rule ${esc(k.ruleVersion)}${k.result === 'fail' && k.reason ? ` · ${esc(k.reason)}` : ''}</span></li>`).join('')}</ul>${c.automationCoverage === 'partial' ? '<p class="small">These checks support part of this control; they are not treated as proof on their own.</p>' : ''}`
      : '';
    return `<div class="ctl">
  <div class="ctl-h"><span class="mono">${esc(c.code)}</span> <b>${esc(c.title)}</b><span class="pill ${READINESS_CLASS[c.readiness]}">${esc(c.readinessLabel)}</span></div>
  <div class="small">${esc(c.category)} · Status: ${esc(STATUS_TEXT[c.status] ?? c.status)} · Owner: ${esc(c.owner) || '<span class="bad-t">unassigned</span>'}${c.reviewFrequency ? ` · ${esc(c.reviewFrequency)}` : ''} · Last updated ${esc(reportDate(c.lastUpdated))}${c.readiness !== 'not_applicable' ? ` · Last reviewed ${esc(reportDate(c.lastReviewedAt))}${c.nextReviewDue ? ` · next review ${c.reviewOverdue ? '<span class="bad-t">' : ''}${esc(reportDate(c.nextReviewDue))}${c.reviewOverdue ? ' (overdue)</span>' : ''}` : ''}` : ''}</div>
  ${c.readiness === 'not_applicable' ? `<p><b>Not applicable:</b> ${esc(c.naReason) || 'no reason recorded'}</p>` : `${c.notes ? `<p class="notes">${esc(c.notes)}</p>` : ''}<div class="sub">Evidence</div>${ev}${ck ? `<div class="sub">Automated checks (latest result)</div>${ck}` : ''}`}
</div>`;
  }).join('');

  let regHtml = '';
  if (r.registers) {
    const i = r.registers.incidents;
    const q = r.registers.requests;
    regHtml = `<h2>4. Regulatory registers</h2>`;
    if (i) {
      regHtml += `<h3>Incident register</h3><table><tbody>
<tr><td>Incidents recorded</td><td>${i.total} (${i.open} open)</td></tr>
<tr><td>Reportable to CERT-In</td><td>${i.certInReportable}: ${i.certInOnTime} within ${CERT_IN_HOURS} hours, ${i.certInLate} late, ${i.certInOutstanding} not yet reported</td></tr>
<tr><td>Personal data breaches (DPDP)</td><td>${i.personalDataBreaches}: Board report ${i.boardReportOnTime} within ${DPB_REPORT_HOURS} hours, ${i.boardReportLate} late, ${i.boardReportOutstanding} outstanding; ${i.principalsOutstanding} with Data Principal notice outstanding</td></tr>
</tbody></table>`;
    }
    if (q) {
      regHtml += `<h3>Data Principal requests</h3><table><tbody>
<tr><td>Requests recorded</td><td>${q.total} (${q.open} open, ${q.overdue} overdue)</td></tr>
<tr><td>Closed on time</td><td>${q.closedOnTime} of ${q.closed} (${pct(q.closedOnTime, q.closed)})</td></tr>
${q.byType.length ? `<tr><td>By type</td><td>${q.byType.map((t) => `${esc(t.label)}: ${t.count}`).join(' · ')}</td></tr>` : ''}
</tbody></table>`;
    }
  }

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<title>${esc(r.meta.framework)} readiness report — ${esc(r.meta.organization)}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  @page { size: A4; margin: 16mm 14mm; }
  * { box-sizing: border-box; }
  body { font: 11px/1.5 -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #0f172a; margin: 0 auto; max-width: 960px; padding: 24px; }
  h1 { font-size: 22px; margin: 0 0 4px; } h2 { font-size: 15px; margin: 26px 0 8px; border-bottom: 2px solid #0f172a; padding-bottom: 4px; break-after: avoid; }
  h3 { font-size: 12px; margin: 14px 0 6px; }
  .small { font-size: 10px; color: #475569; } .mono { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 10px; }
  table { width: 100%; border-collapse: collapse; margin: 6px 0; } th, td { text-align: left; vertical-align: top; padding: 5px 6px; border-bottom: 1px solid #e2e8f0; }
  th { font-size: 10px; text-transform: uppercase; letter-spacing: .03em; color: #475569; background: #f8fafc; }
  tr, .ctl { break-inside: avoid; }
  .tiles { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin: 10px 0; }
  .tile { border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; } .tile .v { font-size: 18px; font-weight: 700; } .tile .l { font-size: 10px; color: #475569; }
  .tile.ok .v { color: #047857; } .tile.bad .v { color: #b91c1c; } .tile.warn .v { color: #b45309; }
  .pill { display: inline-block; border-radius: 99px; padding: 0 7px; font-size: 9px; font-weight: 700; text-transform: uppercase; letter-spacing: .03em; margin-left: 6px; border: 1px solid; }
  .pill.ok { color: #047857; border-color: #a7f3d0; background: #ecfdf5; } .pill.bad { color: #b91c1c; border-color: #fecaca; background: #fef2f2; }
  .pill.warn { color: #b45309; border-color: #fde68a; background: #fffbeb; } .pill.info { color: #1d4ed8; border-color: #bfdbfe; background: #eff6ff; }
  .pill.muted { color: #475569; border-color: #e2e8f0; background: #f8fafc; }
  .bad-t { color: #b91c1c; font-weight: 600; }
  .ctl { border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; margin: 8px 0; }
  .ctl-h { font-size: 12px; margin-bottom: 2px; } .ctl ul { margin: 2px 0 4px; padding-left: 18px; } .ctl li.stale { color: #94a3b8; }
  .sub { font-size: 10px; font-weight: 700; text-transform: uppercase; color: #475569; margin-top: 6px; }
  .notes { white-space: pre-wrap; background: #f8fafc; border-radius: 4px; padding: 6px; margin: 6px 0; }
  .note { border-left: 3px solid #0f172a; background: #f8fafc; padding: 8px 10px; margin: 10px 0; }
  .toolbar { position: sticky; top: 0; background: #fff; padding: 8px 0; border-bottom: 1px solid #e2e8f0; margin-bottom: 16px; display: flex; gap: 8px; align-items: center; }
  .toolbar button { font: inherit; padding: 6px 12px; border-radius: 6px; border: 1px solid #0f172a; background: #0f172a; color: #fff; cursor: pointer; }
  @media print { .toolbar { display: none; } body { padding: 0; } }
</style></head>
<body>
<div class="toolbar"><button onclick="window.print()">Save as PDF / Print</button><span class="small">Use “Save as PDF” as the destination.</span></div>

<p class="small">${esc(r.meta.organization)} · Compliance readiness report</p>
<h1>${esc(r.meta.framework)}</h1>
<p class="small">Version ${esc(r.meta.version)} · Generated ${esc(reportDate(r.meta.generatedAt, true))} by ${esc(r.meta.generatedBy)}</p>

<div class="note">This report is ${esc(r.meta.organization)}’s self-assessment, produced from live data in AEGIS GRC. It is not an audit opinion or a certification. A control counts as <b>Verified</b> only when it is marked implemented <i>and</i> backed by current evidence approved by a reviewer, or by passing automated checks.</div>

<h2>1. Summary</h2>
<div class="tiles">
  ${tile('Readiness (verified ÷ applicable)', `${s.score}%`, s.score >= 80 ? 'ok' : s.score >= 50 ? 'warn' : 'bad')}
  ${tile('Verified controls', `${s.verified} / ${s.applicable}`, 'ok')}
  ${tile('Failing', s.failing, s.failing ? 'bad' : '')}
  ${tile('Implemented, needs evidence', s.needsEvidence, s.needsEvidence ? 'warn' : '')}
  ${tile('Evidence awaiting review', s.awaitingReview, s.awaitingReview ? 'warn' : '')}
  ${tile('In progress', s.inProgress)}
  ${tile('Not started', s.notStarted)}
  ${tile('Not applicable (with reason)', s.notApplicable)}
  ${tile('Controls with an owner', pct(s.owned, s.applicable))}
  ${tile('Periodic reviews overdue', s.reviewsOverdue, s.reviewsOverdue ? 'bad' : '')}
  ${tile('Evidence items, current', `${s.currentEvidence} / ${s.evidenceItems}`)}
</div>
<table><tbody>
<tr><td>Controls in framework</td><td>${s.total}</td></tr>
<tr><td>Evidence items linked</td><td>${s.evidenceItems} (${s.currentEvidence} current; ${s.expiringSoon} expire within ${EXPIRY_WARNING_DAYS} days)</td></tr>
<tr><td>Automated checks (latest results)</td><td>${s.checksPassing} passing · ${s.checksFailing} failing · ${s.checksUnknown} could not be determined</td></tr>
<tr><td>Framework support in AEGIS</td><td>${esc(r.meta.supportLevel)}</td></tr>
</tbody></table>

<h2>2. Scope</h2>
${scopeHtml}
<h3>Controls excluded as not applicable</h3>
${naHtml}

<h2>3. Exceptions and open items (${r.exceptions.length})</h2>
${excHtml}

${regHtml}

<h2>${r.registers ? '5' : '4'}. Control detail</h2>
${controlHtml}

<h2>Report integrity</h2>
<p>Fingerprint (SHA-256 of the report data): <span class="mono">${esc(fingerprint)}</span></p>
<p class="small">The same fingerprint is recorded in the AEGIS audit log when the report is generated, so a copy can be checked against the original. Evidence files carry their own SHA-256 where recorded; automated evidence is stored append-only.</p>
</body></html>`;
}

function csvCell(v: unknown): string {
  const s = clean(v);
  // Neutralise spreadsheet formulas in user-entered text.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return /[",\r\n]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}

export function buildAuditReportCsv(r: AuditReport): string {
  const header = [
    'control', 'title', 'category', 'status', 'readiness', 'owner', 'review', 'last_updated', 'not_applicable_reason',
    'current_evidence', 'evidence', 'automated_checks', 'last_reviewed', 'next_review_due', 'notes',
  ];
  const rows = r.controls.map((c) => [
    c.code, c.title, c.category, STATUS_TEXT[c.status] ?? c.status, c.readinessLabel, c.owner ?? '', c.reviewFrequency ?? '',
    c.lastUpdated ? c.lastUpdated.slice(0, 10) : '', c.naReason ?? '',
    c.evidence.filter((e) => e.current).length,
    c.evidence.map((e) => `${e.title} [${e.status}${e.expiry ? `, expires ${e.expiry}` : ''}${e.sha256 ? `, sha256 ${e.sha256}` : ''}${e.reviewedBy ? `, reviewed by ${e.reviewedBy}` : ''}]`).join(' | '),
    c.checks.map((k) => `${k.name}: ${k.result} (${k.evaluatedAt.slice(0, 10)})`).join(' | '),
    c.lastReviewedAt ? c.lastReviewedAt.slice(0, 10) : '', c.nextReviewDue ?? '',
    c.notes ?? '',
  ]);
  return [
    [`${r.meta.framework} readiness — ${r.meta.organization}`, `generated ${r.meta.generatedAt}`].map(csvCell).join(','),
    header.join(','),
    ...rows.map((row) => row.map(csvCell).join(',')),
  ].join('\r\n');
}
