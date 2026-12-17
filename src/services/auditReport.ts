// Fetches everything the framework readiness report needs, fingerprints the
// result and delivers it as printable HTML (save as PDF) or a CSV matrix.

import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import { supabase } from '@/lib/supabase';
import { sha256Hex } from '@/lib/checkEngine/hash';
import { logActivity } from '@/lib/format';
import {
  buildAuditReport, buildAuditReportCsv, buildAuditReportHtml, type AuditReport, type ReportCheckResultInput,
  type ReportEvidenceInput,
} from '@/lib/auditReport';
import { fetchControls, fetchFrameworkScope, isSchemaBehind } from '@/services/api';

const INDIA_SLUGS = new Set(['dpdp-act', 'cert-in']);


async function fetchEvidenceDetail(orgId: string): Promise<Map<string, ReportEvidenceInput[]>> {
  const base = 'id, title, status, expiry_date, created_at, source, sha256_hash, captured_at, organization_id';
  const withReview = `${base}, file_sha256, reviewed_at, self_reviewed, reviewer:profiles!evidence_reviewed_by_fkey(full_name)`;
  const query = (cols: string) => supabase
    .from('evidence_control_links')
    .select(`control_assessment_id, evidence:evidence!inner(${cols})`)
    .eq('evidence.organization_id', orgId);
  let { data, error } = await query(withReview);
  // Review columns arrive with migration 0026.
  if (error && (isSchemaBehind(error) || error.code === 'PGRST200')) ({ data, error } = await query(base));
  if (error) throw error;
  const map = new Map<string, ReportEvidenceInput[]>();
  (data ?? []).forEach((l: any) => {
    if (!l.control_assessment_id || !l.evidence) return;
    const list = map.get(l.control_assessment_id) ?? [];
    if (!list.some((e) => e.id === l.evidence.id)) {
      list.push({ ...l.evidence, reviewer_name: l.evidence.reviewer?.full_name ?? null });
    }
    map.set(l.control_assessment_id, list);
  });
  return map;
}

async function fetchCheckResults(orgId: string, codes: string[]): Promise<ReportCheckResultInput[]> {
  if (!codes.length) return [];
  const since = new Date(Date.now() - 400 * 86400_000).toISOString();
  const out: ReportCheckResultInput[] = [];
  // Chunk the code list to keep URLs short.
  for (let i = 0; i < codes.length; i += 60) {
    const { data, error } = await supabase
      .from('check_results')
      .select('check_id, control_code, control_id, result, reason, evaluated_at, rule_version, check:controls_checks(title, source), evidence:evidence(account_repo_id, sha256_hash)')
      .eq('organization_id', orgId)
      .in('control_code', codes.slice(i, i + 60))
      .gte('evaluated_at', since)
      .order('evaluated_at', { ascending: false })
      .limit(3000);
    if (error) throw error;
    out.push(...((data ?? []) as unknown as ReportCheckResultInput[]));
  }
  return out;
}

/** Register tables may not exist yet (migration 0025); the report still works without them. */
async function fetchRegisters(orgId: string) {
  const since = new Date(Date.now() - 365 * 86400_000).toISOString();
  const [inc, req] = await Promise.all([
    supabase.from('incidents')
      .select('detected_at, status, cert_in_reportable, cert_in_reported_at, personal_data_involved, dpb_intimated_at, dpb_report_submitted_at, principals_notified_at')
      .eq('organization_id', orgId).gte('detected_at', since),
    supabase.from('data_principal_requests')
      .select('request_type, status, received_at, due_at, completed_at')
      .eq('organization_id', orgId).gte('received_at', since),
  ]);
  return { incidents: inc.error ? null : inc.data ?? [], privacyRequests: req.error ? null : req.data ?? [] };
}

export async function generateAuditReport(params: {
  orgId: string; orgName: string; frameworkId: string; generatedBy: string;
}): Promise<{ report: AuditReport; fingerprint: string }> {
  const { framework, controls } = await fetchControls(params.orgId, params.frameworkId);
  const india = INDIA_SLUGS.has(framework.slug);
  const [evidenceByAssessment, checkResults, scope, registers] = await Promise.all([
    fetchEvidenceDetail(params.orgId),
    fetchCheckResults(params.orgId, controls.map((c) => c.controlCode)),
    fetchFrameworkScope(params.orgId, params.frameworkId).catch(() => null),
    india ? fetchRegisters(params.orgId) : Promise.resolve(null),
  ]);

  const report = buildAuditReport({
    organizationName: params.orgName,
    framework: {
      id: framework.id, name: framework.name, version: framework.version, slug: framework.slug,
      supportLevel: framework.support_level ?? null,
    },
    generatedBy: params.generatedBy,
    controls,
    evidenceByAssessment,
    checkResults,
    scope,
    incidents: registers?.incidents ?? null,
    privacyRequests: registers?.privacyRequests ?? null,
  });
  const fingerprint = sha256Hex(JSON.stringify(report));
  return { report, fingerprint };
}

function slugify(name: string) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'framework';
}

/** Builds the report and opens the share sheet with a PDF or CSV. */
export async function shareAuditReport(params: {
  orgId: string; orgName: string; frameworkId: string; generatedBy: string; format: 'pdf' | 'csv';
}): Promise<{ report: AuditReport; fingerprint: string }> {
  const out = await generateAuditReport(params);
  const date = out.report.meta.generatedAt.slice(0, 10);
  const base = `aegis-${slugify(out.report.meta.framework)}-readiness-${date}`;
  if (params.format === 'csv') {
    const uri = `${FileSystem.cacheDirectory}${base}.csv`;
    await FileSystem.writeAsStringAsync(uri, '\ufeff' + buildAuditReportCsv(out.report), { encoding: FileSystem.EncodingType.UTF8 });
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: `${out.report.meta.framework} control matrix` });
  } else {
    const { uri } = await Print.printToFileAsync({ html: buildAuditReportHtml(out.report, out.fingerprint) });
    if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `${out.report.meta.framework} readiness report` });
  }
  await logActivity(params.orgId, 'audit_report_generated', 'framework', params.frameworkId, {
    framework: out.report.meta.framework,
    format: params.format,
    fingerprint_sha256: out.fingerprint,
    readiness_percent: out.report.summary.score,
    verified: out.report.summary.verified,
    applicable: out.report.summary.applicable,
    exceptions: out.report.exceptions.length,
    client: 'mobile',
  });
  return out;
}
