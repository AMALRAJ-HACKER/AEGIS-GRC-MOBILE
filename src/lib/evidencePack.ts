import {
  CONTROLS_CHECKS,
  redactGitHubSecrets,
  type CheckResultState,
  type ControlCheckDefinition,
} from './checkEngine';

export interface EvidencePackControlInput {
  controlId: string;
  controlCode: string;
  title: string;
  category?: string;
  status?: string;
}

export interface EvidencePackCheckResultInput {
  id?: string;
  check_id: string;
  result: CheckResultState | string;
  evidence_id: string;
  control_id?: string | null;
  control_code: string;
  rule_version: number;
  reason?: string;
  evaluated_at: string;
  check?: {
    id?: string;
    title?: string;
    source?: string;
    version?: number;
  } | null;
  evidence?: {
    id?: string;
    source?: string;
    account_repo_id?: string | null;
    sha256_hash?: string | null;
    captured_at?: string | null;
  } | null;
}

export interface EvidencePackAutomatedRow {
  controlId: string;
  controlTitle: string;
  checkId: string;
  checkName: string;
  result: CheckResultState;
  ruleVersion: string;
  capturedTime: string;
  source: string;
  target: string;
  sha256Hash: string;
  evidenceId: string;
}

export interface EvidencePackManualControl {
  controlId: string;
  controlTitle: string;
  category: string;
  manualStatus: string;
  note: string;
}

export interface FrameworkEvidencePack {
  organizationName: string;
  frameworkId: string;
  frameworkName: string;
  frameworkVersion: string;
  exportedAt: string;
  totalControls: number;
  automatedControlCount: number;
  manualOnlyControlCount: number;
  summary: {
    pass: number;
    fail: number;
    unknown: number;
  };
  automatedRows: EvidencePackAutomatedRow[];
  notCheckedAutomatically: EvidencePackManualControl[];
}

const TOKEN_SECRET_PAIR_RE = /\b(bearer\s+[A-Za-z0-9._~+/=-]{8,}|(?:api[_-]?key|secret[_-]?access[_-]?key|client[_-]?secret|password|token)\s*[:=]\s*[^\s,;]+)/gi;

function sanitizeExportText(value: unknown, fallback = ''): string {
  const raw = value === null || value === undefined ? fallback : String(value);
  return redactGitHubSecrets(raw).replace(TOKEN_SECRET_PAIR_RE, '[REDACTED]').trim();
}

function normalizeCheckState(value: unknown): CheckResultState {
  if (value === 'pass' || value === 'fail' || value === 'unknown') {
    return value;
  }
  return 'unknown';
}

function escapeHtml(value: unknown): string {
  return sanitizeExportText(value)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function csvCell(value: unknown): string {
  const s = sanitizeExportText(value);
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Builds an honest, auditor-ready evidence pack for one framework:
 * - Maps every automated check to its latest result (or "unknown" if never scanned).
 * - Places controls without any automated check in "Not checked automatically".
 * - Never treats "unknown" as "pass" and never outputs tokens or secrets.
 */
export function buildFrameworkEvidencePack(params: {
  organizationName: string;
  framework: { id: string; name: string; version?: string | null };
  controls: readonly EvidencePackControlInput[];
  checksRegistry?: readonly ControlCheckDefinition[];
  checkResults: readonly EvidencePackCheckResultInput[];
  exportedAt?: string;
}): FrameworkEvidencePack {
  const checks = params.checksRegistry?.length ? params.checksRegistry : CONTROLS_CHECKS;
  const exportedAt = params.exportedAt ?? new Date().toISOString();

  // Sort results newest-first so first match per (controlCode, check_id) is latest.
  const sortedResults = [...params.checkResults].sort((a, b) => {
    const ta = new Date(a.evidence?.captured_at ?? a.evaluated_at ?? 0).getTime();
    const tb = new Date(b.evidence?.captured_at ?? b.evaluated_at ?? 0).getTime();
    return tb - ta;
  });

  const automatedRows: EvidencePackAutomatedRow[] = [];
  const notCheckedAutomatically: EvidencePackManualControl[] = [];
  let automatedControlCount = 0;

  for (const control of params.controls) {
    const matchingChecks = checks.filter((chk) =>
      chk.linkedControlIds.includes(control.controlCode),
    );

    if (matchingChecks.length === 0) {
      notCheckedAutomatically.push({
        controlId: sanitizeExportText(control.controlCode),
        controlTitle: sanitizeExportText(control.title),
        category: sanitizeExportText(control.category || 'General'),
        manualStatus: sanitizeExportText(control.status || 'not_started'),
        note: 'No automated check registered; requires manual evidence review.',
      });
      continue;
    }

    automatedControlCount += 1;

    for (const chk of matchingChecks) {
      const latest = sortedResults.find((r) => {
        if (r.check_id !== chk.id) return false;
        if (r.control_id && r.control_id === control.controlId) return true;
        return r.control_code === control.controlCode;
      });

      if (latest) {
        const captured = latest.evidence?.captured_at ?? latest.evaluated_at ?? '';
        const source = latest.evidence?.source ?? latest.check?.source ?? chk.source;
        const target = latest.evidence?.account_repo_id ?? '—';
        const hash = latest.evidence?.sha256_hash ?? '—';
        const evidenceId = latest.evidence?.id ?? latest.evidence_id ?? '—';
        automatedRows.push({
          controlId: sanitizeExportText(control.controlCode),
          controlTitle: sanitizeExportText(control.title),
          checkId: sanitizeExportText(chk.id),
          checkName: sanitizeExportText(latest.check?.title ?? chk.title),
          result: normalizeCheckState(latest.result),
          ruleVersion: `v${Number(latest.rule_version ?? chk.version ?? 1)}`,
          capturedTime: captured ? sanitizeExportText(captured) : 'Not recorded',
          source: sanitizeExportText(source || chk.source),
          target: sanitizeExportText(target || '—'),
          sha256Hash: sanitizeExportText(hash || '—'),
          evidenceId: sanitizeExportText(evidenceId || '—'),
        });
      } else {
        automatedRows.push({
          controlId: sanitizeExportText(control.controlCode),
          controlTitle: sanitizeExportText(control.title),
          checkId: sanitizeExportText(chk.id),
          checkName: sanitizeExportText(chk.title),
          result: 'unknown',
          ruleVersion: `v${chk.version}`,
          capturedTime: 'Not scanned yet',
          source: sanitizeExportText(chk.source),
          target: '—',
          sha256Hash: '—',
          evidenceId: '—',
        });
      }
    }
  }

  return {
    organizationName: sanitizeExportText(params.organizationName || 'Workspace'),
    frameworkId: sanitizeExportText(params.framework.id),
    frameworkName: sanitizeExportText(params.framework.name),
    frameworkVersion: sanitizeExportText(params.framework.version || '1.0'),
    exportedAt: sanitizeExportText(exportedAt),
    totalControls: params.controls.length,
    automatedControlCount,
    manualOnlyControlCount: notCheckedAutomatically.length,
    summary: {
      pass: automatedRows.filter((r) => r.result === 'pass').length,
      fail: automatedRows.filter((r) => r.result === 'fail').length,
      unknown: automatedRows.filter((r) => r.result === 'unknown').length,
    },
    automatedRows,
    notCheckedAutomatically,
  };
}

export function buildEvidencePackCsv(pack: FrameworkEvidencePack): string {
  const headers = [
    'section',
    'control_id',
    'control_title',
    'check_name',
    'result',
    'rule_version',
    'captured_time',
    'source',
    'target',
    'sha256_hash',
    'evidence_id',
  ];

  const lines: string[] = [
    [
      'AEGIS GRC Evidence Pack',
      pack.organizationName,
      `${pack.frameworkName} v${pack.frameworkVersion}`,
      `Exported ${pack.exportedAt}`,
    ]
      .map(csvCell)
      .join(','),
    headers.join(','),
  ];

  for (const row of pack.automatedRows) {
    lines.push(
      [
        'automated_check',
        row.controlId,
        row.controlTitle,
        row.checkName,
        row.result,
        row.ruleVersion,
        row.capturedTime,
        row.source,
        row.target,
        row.sha256Hash,
        row.evidenceId,
      ]
        .map(csvCell)
        .join(','),
    );
  }

  for (const manual of pack.notCheckedAutomatically) {
    lines.push(
      [
        'Not checked automatically',
        manual.controlId,
        manual.controlTitle,
        'Not checked automatically',
        manual.manualStatus,
        'manual',
        '—',
        'manual',
        manual.category,
        '—',
        '—',
      ]
        .map(csvCell)
        .join(','),
    );
  }

  return lines.join('\n');
}

function resultBadgeHtml(result: CheckResultState): string {
  if (result === 'pass') {
    return '<span class="badge pass">PASS</span>';
  }
  if (result === 'fail') {
    return '<span class="badge fail">FAIL</span>';
  }
  return '<span class="badge unknown">UNKNOWN</span>';
}

export function buildEvidencePackHtml(pack: FrameworkEvidencePack): string {
  const automatedTableRows = pack.automatedRows.length
    ? pack.automatedRows
        .map(
          (row) => `<tr>
            <td class="mono">${escapeHtml(row.controlId)}</td>
            <td>${escapeHtml(row.controlTitle)}</td>
            <td>${escapeHtml(row.checkName)}</td>
            <td>${resultBadgeHtml(row.result)}</td>
            <td class="mono">${escapeHtml(row.ruleVersion)}</td>
            <td class="mono">${escapeHtml(row.capturedTime)}</td>
            <td class="mono">${escapeHtml(row.source)}</td>
            <td class="mono">${escapeHtml(row.target)}</td>
            <td class="mono hash">${escapeHtml(row.sha256Hash)}</td>
            <td class="mono">${escapeHtml(row.evidenceId)}</td>
          </tr>`,
        )
        .join('')
    : '<tr><td colspan="10" class="muted">No automated checks are mapped to controls in this framework. See "Not checked automatically" below.</td></tr>';

  const manualTableRows = pack.notCheckedAutomatically.length
    ? pack.notCheckedAutomatically
        .map(
          (m) => `<tr>
            <td class="mono">${escapeHtml(m.controlId)}</td>
            <td>${escapeHtml(m.controlTitle)}</td>
            <td>${escapeHtml(m.category)}</td>
            <td class="mono">${escapeHtml(m.manualStatus)}</td>
            <td>${escapeHtml(m.note)}</td>
          </tr>`,
        )
        .join('')
    : '<tr><td colspan="5" class="muted">All controls in this framework have at least one automated check mapped.</td></tr>';

  return `<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>AEGIS GRC Evidence Pack — ${escapeHtml(pack.frameworkName)}</title>
  <style>
    @page { margin: 16mm 12mm; size: landscape; }
    * { box-sizing: border-box; }
    body { font-family: -apple-system, "Segoe UI", Roboto, sans-serif; color: #111827; background: #FFFFFF; margin: 0; font-size: 11px; line-height: 1.45; }
    h1 { font-size: 20px; color: #0F2D52; margin: 0 0 4px 0; }
    h2 { font-size: 14px; color: #0F2D52; margin: 18px 0 8px 0; border-bottom: 1.5px solid #0F2D52; padding-bottom: 4px; }
    .meta { color: #5B6678; font-size: 11px; margin-bottom: 14px; }
    .summary { display: flex; gap: 10px; margin-bottom: 16px; flex-wrap: wrap; }
    .kpi { border: 1px solid #E4E2DC; background: #F6F5F1; border-radius: 6px; padding: 8px 12px; min-width: 120px; }
    .kpi-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.6px; color: #5B6678; }
    .kpi-val { font-size: 16px; font-weight: 700; color: #0F2D52; margin-top: 2px; }
    table { width: 100%; border-collapse: collapse; margin-top: 6px; table-layout: fixed; }
    th, td { border-bottom: 1px solid #E4E2DC; padding: 6px 5px; text-align: left; vertical-align: top; word-wrap: break-word; overflow-wrap: anywhere; }
    th { background: #F6F5F1; color: #0F2D52; font-size: 10px; text-transform: uppercase; letter-spacing: 0.4px; }
    .mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; }
    .hash { font-size: 9px; }
    .muted { color: #5B6678; font-style: italic; }
    .badge { display: inline-block; padding: 2px 6px; border-radius: 4px; font-weight: 700; font-size: 9.5px; letter-spacing: 0.4px; }
    .badge.pass { background: #ECFDF5; color: #0F7B55; border: 1px solid #A7F3D0; }
    .badge.fail { background: #FEF2F2; color: #C4322B; border: 1px solid #FECACA; }
    .badge.unknown { background: #FFFBEB; color: #854D0A; border: 1px solid #FDE68A; }
    .page-break { page-break-before: always; break-before: page; }
    .verify-box { border: 1px solid #E4E2DC; background: #F6F5F1; border-radius: 6px; padding: 12px 14px; margin-top: 10px; }
    pre { background: #FFFFFF; border: 1px solid #E4E2DC; border-radius: 4px; padding: 10px; font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 10px; white-space: pre-wrap; margin: 8px 0; }
    ol li { margin-bottom: 6px; }
    .footer { margin-top: 18px; font-size: 10px; color: #5B6678; border-top: 1px solid #E4E2DC; padding-top: 8px; }
  </style>
</head>
<body>
  <h1>AEGIS GRC — Evidence Pack</h1>
  <div class="meta">
    Organization: <strong>${escapeHtml(pack.organizationName)}</strong> ·
    Framework: <strong>${escapeHtml(pack.frameworkName)} v${escapeHtml(pack.frameworkVersion)}</strong> ·
    Exported: <span class="mono">${escapeHtml(pack.exportedAt)}</span>
  </div>

  <div class="summary">
    <div class="kpi"><div class="kpi-label">Total Controls</div><div class="kpi-val">${pack.totalControls}</div></div>
    <div class="kpi"><div class="kpi-label">Auto-Checked Controls</div><div class="kpi-val">${pack.automatedControlCount} / ${pack.totalControls}</div></div>
    <div class="kpi"><div class="kpi-label">Not Checked Auto</div><div class="kpi-val">${pack.manualOnlyControlCount}</div></div>
    <div class="kpi"><div class="kpi-label">Check Pass</div><div class="kpi-val">${pack.summary.pass}</div></div>
    <div class="kpi"><div class="kpi-label">Check Fail</div><div class="kpi-val">${pack.summary.fail}</div></div>
    <div class="kpi"><div class="kpi-label">Check Unknown</div><div class="kpi-val">${pack.summary.unknown}</div></div>
  </div>

  <h2>Automated Compliance Check Evidence</h2>
  <p class="meta">Deterministic code-evaluated checks only. Results marked <strong>UNKNOWN</strong> indicate unfetchable or ambiguous evidence and are never treated as pass. No credentials or tokens are stored or included.</p>
  <table>
    <thead>
      <tr>
        <th style="width:6%">Control ID</th>
        <th style="width:12%">Control Title</th>
        <th style="width:13%">Check Name</th>
        <th style="width:7%">Result</th>
        <th style="width:6%">Rule Ver</th>
        <th style="width:11%">Captured Time</th>
        <th style="width:7%">Source</th>
        <th style="width:10%">Target</th>
        <th style="width:16%">SHA-256 Hash</th>
        <th style="width:12%">Evidence ID</th>
      </tr>
    </thead>
    <tbody>${automatedTableRows}</tbody>
  </table>

  <h2>Not checked automatically</h2>
  <p class="meta">Honest coverage disclosure: the ${pack.manualOnlyControlCount} control(s) below have no automated check in the AEGIS check registry and require human/document evidence review.</p>
  <table>
    <thead>
      <tr>
        <th style="width:10%">Control ID</th>
        <th style="width:26%">Control Title</th>
        <th style="width:16%">Category</th>
        <th style="width:14%">Manual Status</th>
        <th style="width:34%">Coverage Note</th>
      </tr>
    </thead>
    <tbody>${manualTableRows}</tbody>
  </table>

  <div class="page-break">
    <h1>How an Auditor Can Verify a Hash</h1>
    <div class="meta">Independent integrity verification for immutable AEGIS evidence records</div>

    <div class="verify-box">
      <p>Every automated evidence record in AEGIS GRC is stored as an <strong>append-only</strong> row in the <code>evidence</code> table (enforced by the PostgreSQL trigger <code>trg_evidence_append_only</code>, which blocks any <code>UPDATE</code> or <code>DELETE</code>). The <code>sha256_hash</code> printed in this pack is the SHA-256 digest of the canonicalized <code>raw_payload</code> JSON stored on that exact <code>evidence_id</code>.</p>

      <ol>
        <li><strong>Obtain the raw evidence payload</strong> for a given <code>evidence_id</code> via the AEGIS Evidence viewer (<em>View raw evidence</em>) or read-only database export (<code>SELECT id, sha256_hash, raw_payload, captured_at FROM evidence WHERE id = '&lt;evidence_id&gt;';</code>). Save <code>raw_payload</code> to <code>payload.json</code>.</li>
        <li><strong>Canonicalize JSON deterministically:</strong> AEGIS sorts every object's keys alphabetically (recursively), omits <code>undefined</code> properties, preserves array order, and serializes with compact UTF-8 JSON (no whitespace).</li>
        <li><strong>Compute SHA-256 independently</strong> using standard tools and confirm the hex digest matches the <code>sha256_hash</code> column in this evidence pack word-for-word:</li>
      </ol>

      <pre># Option 1: jq + sha256sum (Linux) or shasum -a 256 (macOS)
jq -S -c . payload.json | tr -d '\\n' | sha256sum

# Option 2: Node.js (exact recursive canonicalizer)
node -e '
const fs = require("fs"), crypto = require("crypto");
const norm = (v) => Array.isArray(v) ? v.map(norm) : v && typeof v === "object"
  ? Object.fromEntries(Object.keys(v).sort().filter(k => v[k] !== undefined).map(k => [k, norm(v[k])])) : v;
const raw = JSON.parse(fs.readFileSync("payload.json", "utf8"));
console.log(crypto.createHash("sha256").update(JSON.stringify(norm(raw))).digest("hex"));
'

# Option 3: OpenSSL on canonical string
printf '%s' '&lt;canonical-json&gt;' | openssl dgst -sha256</pre>

      <p><strong>What a match proves:</strong> Because SHA-256 is collision-resistant and the database rejects post-capture edits on automated evidence, a matching digest proves the <code>raw_payload</code> inspected during audit is bit-for-bit identical to the API response captured at <code>captured_time</code>.</p>
    </div>

    <div class="footer">
      Generated by AEGIS GRC · Deterministic Compliance Check Engine · Zero secrets or credentials are included in this evidence pack.
    </div>
  </div>
</body>
</html>`;
}
