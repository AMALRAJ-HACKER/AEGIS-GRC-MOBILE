// India regulatory clocks and report drafts for the incident and
// data-principal-request registers (migration 0025).
//
// CERT-In Directions 2022, Direction (ii): report Annexure I incidents within
// 6 hours of noticing them.
// DPDP Act s.8(6) + DPDP Rules 2025, Rule 7: intimate the Data Protection
// Board and each affected Data Principal without delay; send the Board a
// detailed report within 72 hours of becoming aware.
// All clocks start at the time the incident was detected.

export const CERT_IN_HOURS = 6;
export const DPB_REPORT_HOURS = 72;
const HOUR = 3600_000;

/** CERT-In Annexure I incident types (Directions of 28 April 2022). */
export const INCIDENT_CATEGORIES: { value: string; label: string; annexure: boolean }[] = [
  { value: 'targeted_scanning', label: 'Targeted scanning or probing of critical networks/systems', annexure: true },
  { value: 'critical_compromise', label: 'Compromise of critical systems or information', annexure: true },
  { value: 'unauthorised_access', label: 'Unauthorised access to IT systems or data', annexure: true },
  { value: 'website_defacement', label: 'Website defacement or intrusion (malicious code, links)', annexure: true },
  { value: 'malicious_code', label: 'Malicious code: virus, worm, trojan, bots, spyware, ransomware, cryptominers', annexure: true },
  { value: 'server_attack', label: 'Attack on servers (database, mail, DNS) or network devices (routers)', annexure: true },
  { value: 'identity_theft_phishing', label: 'Identity theft, spoofing or phishing', annexure: true },
  { value: 'dos_ddos', label: 'Denial of Service (DoS) / Distributed DoS (DDoS)', annexure: true },
  { value: 'critical_infrastructure', label: 'Attack on critical infrastructure, SCADA, OT systems or wireless networks', annexure: true },
  { value: 'application_attack', label: 'Attack on applications such as e-Governance or e-Commerce', annexure: true },
  { value: 'data_breach', label: 'Data breach', annexure: true },
  { value: 'data_leak', label: 'Data leak', annexure: true },
  { value: 'iot_attack', label: 'Attack on IoT devices and associated systems', annexure: true },
  { value: 'payment_systems', label: 'Attack or incident affecting digital payment systems', annexure: true },
  { value: 'malicious_mobile_app', label: 'Attack through malicious mobile apps', annexure: true },
  { value: 'fake_mobile_app', label: 'Fake mobile apps', annexure: true },
  { value: 'social_media_access', label: 'Unauthorised access to social media accounts', annexure: true },
  { value: 'cloud_attack', label: 'Malicious activity affecting cloud systems, servers, software or applications', annexure: true },
  { value: 'emerging_tech', label: 'Malicious activity affecting Big Data, blockchain, virtual assets, robotics, 3D printing or drones', annexure: true },
  { value: 'ai_ml_attack', label: 'Malicious activity affecting AI / ML systems', annexure: true },
  { value: 'other', label: 'Other (not an Annexure I type)', annexure: false },
];

export const categoryLabel = (v: string) => INCIDENT_CATEGORIES.find((c) => c.value === v)?.label ?? v;
export const isAnnexureCategory = (v: string) => INCIDENT_CATEGORIES.find((c) => c.value === v)?.annexure ?? false;

export const REQUEST_TYPES: { value: string; label: string; section: string; control: string }[] = [
  { value: 'access', label: 'Access to information', section: 's.11', control: 'DPDP-S11' },
  { value: 'correction', label: 'Correction / completion / update', section: 's.12', control: 'DPDP-S12' },
  { value: 'erasure', label: 'Erasure', section: 's.12', control: 'DPDP-S12' },
  { value: 'grievance', label: 'Grievance', section: 's.13', control: 'DPDP-S13' },
  { value: 'nomination', label: 'Nomination', section: 's.14', control: 'DPDP-S14' },
  { value: 'consent_withdrawal', label: 'Withdrawal of consent', section: 's.6(4)', control: 'DPDP-S6(4)' },
];
export const requestTypeLabel = (v: string) => REQUEST_TYPES.find((t) => t.value === v)?.label ?? v;

export const REQUEST_CHANNELS = ['email', 'web_form', 'in_app', 'phone', 'post', 'consent_manager', 'other'] as const;
export const channelLabel = (c: string) =>
  ({ email: 'Email', web_form: 'Web form', in_app: 'In app', phone: 'Phone', post: 'Post', consent_manager: 'Consent Manager', other: 'Other' } as Record<string, string>)[c] ?? c;

// ---------------------------------------------------------------------------
// Clocks
// ---------------------------------------------------------------------------

export type ObligationState =
  | { kind: 'not_required' }
  | { kind: 'done'; at: Date; onTime: boolean; dueAt: Date | null }
  | { kind: 'due'; dueAt: Date; msLeft: number }
  | { kind: 'overdue'; dueAt: Date; msLate: number }
  | { kind: 'asap' }; // "without delay": no fixed deadline, still outstanding

const toDate = (v: string | Date | null | undefined): Date | null => {
  if (!v) return null;
  const d = v instanceof Date ? v : new Date(v);
  return Number.isNaN(d.getTime()) ? null : d;
};

export function deadlineState(
  required: boolean, startedAt: string | Date, hours: number | null, doneAt: string | Date | null | undefined, now = new Date(),
): ObligationState {
  if (!required) return { kind: 'not_required' };
  const start = toDate(startedAt);
  const done = toDate(doneAt);
  const dueAt = start && hours != null ? new Date(start.getTime() + hours * HOUR) : null;
  if (done) return { kind: 'done', at: done, dueAt, onTime: !dueAt || done <= dueAt };
  if (!dueAt) return { kind: 'asap' };
  const left = dueAt.getTime() - now.getTime();
  return left >= 0 ? { kind: 'due', dueAt, msLeft: left } : { kind: 'overdue', dueAt, msLate: -left };
}

export interface IncidentLike {
  detected_at: string;
  cert_in_reportable: boolean;
  cert_in_reported_at?: string | null;
  personal_data_involved: boolean;
  dpb_intimated_at?: string | null;
  dpb_report_submitted_at?: string | null;
  principals_notified_at?: string | null;
  status?: string;
}

export function incidentObligations(i: IncidentLike, now = new Date()) {
  return {
    certIn: deadlineState(i.cert_in_reportable, i.detected_at, CERT_IN_HOURS, i.cert_in_reported_at, now),
    dpbIntimation: deadlineState(i.personal_data_involved, i.detected_at, null, i.dpb_intimated_at, now),
    dpbReport: deadlineState(i.personal_data_involved, i.detected_at, DPB_REPORT_HOURS, i.dpb_report_submitted_at, now),
    principals: deadlineState(i.personal_data_involved, i.detected_at, null, i.principals_notified_at, now),
  };
}

/** The most urgent open obligation, for list views. */
export function nextIncidentDeadline(i: IncidentLike, now = new Date()): { label: string; state: ObligationState } | null {
  const o = incidentObligations(i, now);
  const open = ([
    ['CERT-In report', o.certIn],
    ['Board report', o.dpbReport],
  ] as const).filter(([, s]) => s.kind === 'due' || s.kind === 'overdue');
  open.sort(([, a], [, b]) => (a as any).dueAt.getTime() - (b as any).dueAt.getTime());
  if (open.length) return { label: open[0][0], state: open[0][1] };
  if (o.dpbIntimation.kind === 'asap') return { label: 'Board intimation', state: o.dpbIntimation };
  if (o.principals.kind === 'asap') return { label: 'Notify Data Principals', state: o.principals };
  return null;
}

export function requestState(r: { received_at: string; due_at: string; status: string; completed_at?: string | null }, now = new Date()): ObligationState {
  const due = toDate(r.due_at)!;
  if (r.status === 'completed' || r.status === 'rejected') {
    const at = toDate(r.completed_at) ?? now;
    return { kind: 'done', at, dueAt: due, onTime: at <= due };
  }
  const left = due.getTime() - now.getTime();
  return left >= 0 ? { kind: 'due', dueAt: due, msLeft: left } : { kind: 'overdue', dueAt: due, msLate: -left };
}

/** "5h 12m", "2d 4h", "40m". */
export function formatDuration(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60000));
  const d = Math.floor(m / 1440);
  const h = Math.floor((m % 1440) / 60);
  const min = m % 60;
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${min}m`;
  return `${min}m`;
}

export function stateText(s: ObligationState): string {
  switch (s.kind) {
    case 'not_required': return 'Not required';
    case 'done': return s.onTime ? 'Done on time' : 'Done late';
    case 'due': return `${formatDuration(s.msLeft)} left`;
    case 'overdue': return `${formatDuration(s.msLate)} overdue`;
    case 'asap': return 'Due without delay';
  }
}

export function stateTone(s: ObligationState): 'success' | 'warning' | 'critical' | 'neutral' | 'info' {
  switch (s.kind) {
    case 'not_required': return 'neutral';
    case 'done': return s.onTime ? 'success' : 'warning';
    case 'due': return s.msLeft < 2 * HOUR ? 'critical' : 'warning';
    case 'overdue': return 'critical';
    case 'asap': return 'warning';
  }
}

// ---------------------------------------------------------------------------
// Report drafts (plain text — paste into the CERT-In form / email, or save
// as evidence). Times are shown in IST, as Indian regulators expect.
// ---------------------------------------------------------------------------

export function fmtIST(v: string | Date | null | undefined): string {
  const d = toDate(v);
  if (!d) return 'Not recorded';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(d) + ' IST';
}

export interface ReportOrg { name: string; contactName?: string | null; contactEmail?: string | null; contactPhone?: string | null }

export interface IncidentForReport extends IncidentLike {
  reference: string;
  title: string;
  description?: string | null;
  category: string;
  severity: string;
  occurred_at?: string | null;
  systems_affected?: string | null;
  principals_affected?: number | null;
  data_categories?: string | null;
  containment_actions?: string | null;
  root_cause?: string | null;
  lessons_learned?: string | null;
}

const line = (label: string, value: string | number | null | undefined) =>
  `${label}: ${value === null || value === undefined || value === '' ? 'Not yet known' : value}`;

export function certInReport(i: IncidentForReport, org: ReportOrg): string {
  return [
    'CYBER SECURITY INCIDENT REPORT — CERT-In',
    `(Directions under section 70B(6) of the IT Act, 2000 — report within ${CERT_IN_HOURS} hours of noticing)`,
    '',
    '1. Reporting organisation',
    line('Organisation', org.name),
    line('Point of Contact', org.contactName),
    line('Email', org.contactEmail),
    line('Phone', org.contactPhone),
    '',
    '2. Incident',
    line('Internal reference', i.reference),
    line('Title', i.title),
    line('Incident type (Annexure I)', categoryLabel(i.category)),
    line('Severity', i.severity),
    line('Date/time of occurrence', i.occurred_at ? fmtIST(i.occurred_at) : null),
    line('Date/time detected', fmtIST(i.detected_at)),
    line('Reporting deadline', fmtIST(new Date(new Date(i.detected_at).getTime() + CERT_IN_HOURS * HOUR))),
    line('Systems / locations affected', i.systems_affected),
    line('Personal data involved', i.personal_data_involved ? `Yes${i.principals_affected != null ? ` (~${i.principals_affected} Data Principals)` : ''}` : 'No'),
    '',
    '3. Description',
    i.description?.trim() || 'Not yet known',
    '',
    '4. Actions taken so far',
    i.containment_actions?.trim() || 'Not yet recorded',
    '',
    'Submit to CERT-In by email (incident@cert-in.org.in) or through the incident reporting form on cert-in.org.in.',
    'Confirm current reporting channels on cert-in.org.in before sending.',
  ].join('\n');
}

export function boardIntimation(i: IncidentForReport, org: ReportOrg): string {
  return [
    'INTIMATION OF PERSONAL DATA BREACH — DATA PROTECTION BOARD OF INDIA',
    '(Digital Personal Data Protection Act, 2023, s.8(6); DPDP Rules, 2025, Rule 7 — initial intimation, without delay)',
    '',
    line('Data Fiduciary', org.name),
    line('Contact', [org.contactName, org.contactEmail, org.contactPhone].filter(Boolean).join(', ')),
    line('Internal reference', i.reference),
    '',
    'Nature of the breach',
    `${categoryLabel(i.category)} — ${i.title}`,
    i.description?.trim() || '',
    '',
    line('Extent (Data Principals affected)', i.principals_affected),
    line('Categories of personal data', i.data_categories),
    line('Timing — occurred', i.occurred_at ? fmtIST(i.occurred_at) : null),
    line('Timing — became aware', fmtIST(i.detected_at)),
    line('Location / systems', i.systems_affected),
    '',
    'Likely impact',
    'To be assessed and set out in the detailed report due within 72 hours.',
  ].join('\n');
}

export function boardDetailedReport(i: IncidentForReport, org: ReportOrg): string {
  return [
    'DETAILED REPORT ON PERSONAL DATA BREACH — DATA PROTECTION BOARD OF INDIA',
    `(DPDP Rules, 2025, Rule 7 — within ${DPB_REPORT_HOURS} hours of becoming aware)`,
    '',
    line('Data Fiduciary', org.name),
    line('Internal reference', i.reference),
    line('Became aware', fmtIST(i.detected_at)),
    line('Report deadline', fmtIST(new Date(new Date(i.detected_at).getTime() + DPB_REPORT_HOURS * HOUR))),
    line('Initial intimation sent', i.dpb_intimated_at ? fmtIST(i.dpb_intimated_at) : null),
    '',
    '1. Updated description of the breach',
    `${categoryLabel(i.category)} — ${i.title}`,
    i.description?.trim() || 'Not yet known',
    line('Data Principals affected', i.principals_affected),
    line('Categories of personal data', i.data_categories),
    line('Systems / locations', i.systems_affected),
    '',
    '2. Facts, circumstances and reasons that led to the breach',
    i.root_cause?.trim() || 'Investigation ongoing',
    '',
    '3. Measures taken to mitigate the risk',
    i.containment_actions?.trim() || 'Not yet recorded',
    '',
    '4. Remedial measures to prevent recurrence',
    i.lessons_learned?.trim() || 'Not yet recorded',
    '',
    '5. Intimations to affected Data Principals',
    i.principals_notified_at ? `Sent ${fmtIST(i.principals_notified_at)}.` : 'Not yet sent.',
    '',
    '6. Findings on the person who caused the breach',
    'Include findings from the investigation, if any.',
  ].join('\n');
}

export function principalNotice(i: IncidentForReport, org: ReportOrg): string {
  return [
    `Subject: Important — a security incident affecting your personal data (${org.name})`,
    '',
    'Dear customer,',
    '',
    `We are writing to tell you about a security incident at ${org.name} that affected your personal data.`,
    '',
    'What happened',
    `${i.description?.trim() || i.title}. We became aware of it on ${fmtIST(i.detected_at)}.`,
    '',
    'What information was involved',
    i.data_categories?.trim() || '[List the categories of your personal data that were affected]',
    '',
    'What this may mean for you',
    '[Describe the consequences relevant to the person]',
    '',
    'What we have done',
    i.containment_actions?.trim() || '[Describe the measures taken to contain the incident and reduce risk]',
    '',
    'What you can do',
    '[Safety measures the person can take, e.g. change your password, watch for suspicious messages, never share OTPs]',
    '',
    'Contact us',
    [org.contactName, org.contactEmail, org.contactPhone].filter(Boolean).join(' · ') || '[Name and contact details of the person who can answer questions]',
    '',
    '(Notice under the DPDP Act, 2023, s.8(6) and DPDP Rules, 2025, Rule 7.)',
  ].join('\n');
}

export interface RequestForLetter {
  reference: string;
  request_type: string;
  principal_name: string;
  received_at: string;
  status: string;
  outcome?: string | null;
}

/** Reply to the Data Principal, with the right to escalate to the Board. */
export function requestResponseLetter(r: RequestForLetter, org: ReportOrg): string {
  const type = REQUEST_TYPES.find((t) => t.value === r.request_type);
  const refused = r.status === 'rejected';
  return [
    `Subject: Your ${type?.label.toLowerCase() ?? 'request'} request — ${r.reference}`,
    '',
    `Dear ${r.principal_name},`,
    '',
    `We received your request on ${fmtIST(r.received_at)} under the Digital Personal Data Protection Act, 2023 (${type?.section ?? ''}).`,
    '',
    refused ? 'We are unable to act on your request, for the following reason:' : 'Here is what we have done:',
    r.outcome?.trim() || '[Describe what was done, or why the request could not be met]',
    '',
    'If you are not satisfied with this response, you can reply to this message and we will review it.',
    'You may also complain to the Data Protection Board of India once you have used our grievance process.',
    '',
    'Regards,',
    [org.contactName, org.name].filter(Boolean).join(', '),
    [org.contactEmail, org.contactPhone].filter(Boolean).join(' · '),
  ].join('\n');
}
