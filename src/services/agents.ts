import { supabase } from '@/lib/supabase';

export type AgentType = 'evidence' | 'risk' | 'pentest';
export type AgentActionStatus = 'pending' | 'approved' | 'rejected' | 'applied' | 'failed';

export interface AgentRun {
  id: string;
  organization_id: string;
  agent_type: AgentType;
  status: 'running' | 'completed' | 'failed';
  trigger: string;
  input: any;
  summary: string | null;
  error: string | null;
  model: string | null;
  created_by: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface AgentAction {
  id: string;
  run_id: string;
  organization_id: string;
  action_type: string;
  target_table: string | null;
  target_id: string | null;
  title: string;
  rationale: string | null;
  confidence: number;
  payload: any;
  status: AgentActionStatus;
  decided_by: string | null;
  decided_at: string | null;
  applied_at: string | null;
  error: string | null;
  created_at: string;
}

export interface AgentRunResult {
  runId: string;
  summary: string;
  actionCount: number;
  source: 'edge' | 'local';
}

type AssessmentRow = {
  id: string;
  status: string;
  owner_id?: string | null;
  framework_controls?: any;
};

const STOP_WORDS = new Set([
  'the', 'and', 'for', 'with', 'from', 'that', 'this', 'are', 'was', 'were', 'has', 'have',
  'not', 'but', 'you', 'your', 'our', 'all', 'any', 'can', 'will', 'must', 'should', 'may',
  'control', 'controls', 'risk', 'risks', 'evidence', 'requirement', 'requirements', 'system',
  'information', 'organization', 'organisation', 'management', 'process', 'ensure', 'using',
]);

const tokenise = (value: unknown): string[] =>
  String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 2 && !STOP_WORDS.has(w));

const overlapScore = (query: string, target: string): number => {
  const q = new Set(tokenise(query));
  const t = new Set(tokenise(target));
  if (!q.size || !t.size) return 0;
  let shared = 0;
  q.forEach((token) => {
    if (t.has(token)) shared += 1;
  });
  return shared / Math.sqrt(q.size * t.size);
};

const controlOf = (assessment: AssessmentRow) => {
  const raw = assessment.framework_controls;
  const fc = Array.isArray(raw) ? raw[0] : raw;
  return {
    assessmentId: assessment.id,
    status: assessment.status,
    ownerId: assessment.owner_id ?? null,
    controlCode: fc?.control_id ?? 'Control',
    title: fc?.title ?? 'Untitled control',
    description: fc?.description ?? '',
    guidance: fc?.implementation_guidance ?? '',
    framework: fc?.frameworks?.name ?? 'Framework',
  };
};

const severityRank = (severity: string | null | undefined) =>
  ({ critical: 4, high: 3, medium: 2, low: 1, info: 0 } as any)[String(severity ?? '').toLowerCase()] ?? 2;

const severityFromScore = (score: number) =>
  score >= 17 ? 'critical' : score >= 10 ? 'high' : score >= 5 ? 'medium' : 'low';

const addDays = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
};

const inferRiskCategory = (text: string): string => {
  const t = text.toLowerCase();
  if (/(vulnerab|patch|malware|phish|access|password|mfa|encrypt|network|cloud|server|database|application|software|hardware|ddos|breach|hack)/.test(t)) return 'Technical';
  if (/(regulat|compliance|iso|soc|gdpr|dpdp|cert-in|rbi|audit|policy|legal|privacy|licen)/.test(t)) return 'Compliance';
  if (/(budget|cost|revenue|fraud|financial|cash|payment|invoice|tax)/.test(t)) return 'Financial';
  if (/(compet|market|reputation|brand|strategy|merger|acquisition|customer|partner)/.test(t)) return 'Strategic';
  if (/(process|staff|people|vendor|third.party|supplier|continuity|supply|operations|outsourc)/.test(t)) return 'Operational';
  return 'Other';
};

const inferRiskScores = (risk: any): { likelihood: number; impact: number } => {
  const text = `${risk.title ?? ''} ${risk.description ?? ''} ${risk.category ?? ''}`.toLowerCase();
  const base = severityRank(risk.severity);
  let likelihood = Math.max(2, Math.min(5, base));
  let impact = Math.max(2, Math.min(5, base));

  if (/(critical|severe|outage|ransomware|breach|data loss|regulatory|fine)/.test(text)) {
    likelihood = Math.max(likelihood, 4);
    impact = 5;
  } else if (/(likely|frequent|recurring|known|active|exploit)/.test(text)) {
    likelihood = Math.max(likelihood, 4);
  } else if (/(rare|unlikely|theoretical|low)/.test(text)) {
    likelihood = Math.min(likelihood, 2);
  }

  return { likelihood, impact };
};

const riskMitigation = (risk: any, category: string) =>
  [
    `Assign a named owner and review “${risk.title ?? 'this risk'}” with the control owner.`,
    category === 'Technical'
      ? 'Validate the technical root cause, apply the vendor patch or configuration hardening, and attach scan or test evidence.'
      : 'Document the treatment decision, define a dated remediation plan, and attach evidence of implementation.',
    'Track the residual score after treatment and schedule a follow-up review.',
  ].join(' ');

const evidenceReason = (linked: any[]): string | null => {
  if (!linked.length) return 'The control has no linked evidence.';
  const now = Date.now();
  if (linked.every((e) => e.expiry_date && new Date(e.expiry_date).getTime() < now)) {
    return 'Every linked evidence item is expired.';
  }
  if (linked.some((e) => String(e.status) === 'pending')) {
    return 'At least one linked evidence item is still pending review.';
  }
  if (linked.some((e) => e.expiry_date && new Date(e.expiry_date).getTime() < now + 30 * 86400000)) {
    return 'Linked evidence expires within 30 days.';
  }
  return null;
};

const matchControls = (text: string, assessments: AssessmentRow[], limit = 3) => {
  const scored = assessments
    .map((assessment) => {
      const control = controlOf(assessment);
      const haystack = [
        control.controlCode,
        control.title,
        control.description,
        control.guidance,
        control.framework,
      ].join(' ');
      const lexical = overlapScore(text, haystack);
      const codeHit = control.controlCode && text.toLowerCase().includes(control.controlCode.toLowerCase()) ? 0.25 : 0;
      const score = Math.min(0.99, lexical + codeHit);
      return { ...control, score };
    })
    .filter((row) => row.score >= 0.12)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
  return scored;
};

async function createRun(orgId: string, userId: string, agentType: AgentType, input: any) {
  const { data, error } = await supabase
    .from('agent_runs')
    .insert({
      organization_id: orgId,
      agent_type: agentType,
      status: 'running',
      trigger: 'manual',
      input: input ?? {},
      created_by: userId,
    })
    .select()
    .single();
  if (error) throw error;
  return data as AgentRun;
}

async function finishRun(runId: string, summary: string, status: 'completed' | 'failed' = 'completed', error?: string) {
  const { error: updateError } = await supabase
    .from('agent_runs')
    .update({
      status,
      summary: status === 'completed' ? summary : null,
      error: error ?? null,
      completed_at: new Date().toISOString(),
    })
    .eq('id', runId);
  if (updateError) console.warn('[AEGIS] Could not finish agent run:', updateError.message);
}

async function insertActions(runId: string, orgId: string, actions: Array<Partial<AgentAction>>) {
  if (!actions.length) return [];
  const { data, error } = await supabase
    .from('agent_actions')
    .insert(
      actions.map((action) => ({
        run_id: runId,
        organization_id: orgId,
        action_type: action.action_type,
        title: action.title ?? 'Agent proposal',
        rationale: action.rationale ?? null,
        confidence: action.confidence ?? 0.5,
        payload: action.payload ?? {},
        status: 'pending',
      })),
    )
    .select();
  if (error) throw error;
  return data ?? [];
}

export async function fetchAgentRuns(orgId: string, limit = 25): Promise<AgentRun[]> {
  const { data, error } = await supabase
    .from('agent_runs')
    .select('*')
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return (data ?? []) as AgentRun[];
}

export async function fetchAgentActions(orgId: string, status?: AgentActionStatus): Promise<AgentAction[]> {
  let query = supabase
    .from('agent_actions')
    .select('*')
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false })
    .limit(100);
  if (status) query = query.eq('status', status);
  const { data, error } = await query;
  if (error) throw error;
  return (data ?? []) as AgentAction[];
}

export async function approveAgentAction(actionId: string) {
  const { data, error } = await supabase.rpc('apply_agent_action', { p_action_id: actionId });
  if (error) throw error;
  return data;
}

export async function rejectAgentAction(actionId: string, reason?: string) {
  const { data, error } = await supabase.rpc('reject_agent_action', {
    p_action_id: actionId,
    p_reason: reason ?? null,
  });
  if (error) throw error;
  return data;
}

// ---------------------------------------------------------------------------
// Local fallback agents
// ---------------------------------------------------------------------------
// The edge function is the preferred path (it can call an LLM). These
// deterministic implementations keep the feature usable when the function has
// not been deployed yet. They write the same agent_runs / agent_actions rows, so
// the approval flow is identical.

async function loadAssessments(orgId: string) {
  const { data, error } = await supabase
    .from('compliance_assessments')
    .select('id,status,owner_id,framework_controls(control_id,title,description,implementation_guidance,framework_id,frameworks(name))')
    .eq('organization_id', orgId);
  if (error) throw error;
  return (data ?? []) as AssessmentRow[];
}

async function runEvidenceScanLocal(orgId: string, userId: string, input: any): Promise<AgentRunResult> {
  const run = await createRun(orgId, userId, 'evidence', input);
  try {
    const assessments = await loadAssessments(orgId);
    const evidenceIds = new Set<string>();
    const { data: evidenceRows, error: evidenceError } = await supabase
      .from('evidence')
      .select('id,title,status,expiry_date')
      .eq('organization_id', orgId);
    if (evidenceError) throw evidenceError;
    (evidenceRows ?? []).forEach((e: any) => evidenceIds.add(e.id));

    let links: any[] = [];
    if (evidenceIds.size) {
      const { data: linkRows, error: linkError } = await supabase
        .from('evidence_control_links')
        .select('evidence_id,control_assessment_id')
        .in('evidence_id', Array.from(evidenceIds));
      if (linkError) throw linkError;
      links = linkRows ?? [];
    }

    const evidenceById = new Map((evidenceRows ?? []).map((e: any) => [e.id, e]));
    const byAssessment = new Map<string, any[]>();
    links.forEach((link) => {
      const item = evidenceById.get(link.evidence_id);
      if (!item) return;
      const list = byAssessment.get(link.control_assessment_id) ?? [];
      list.push(item);
      byAssessment.set(link.control_assessment_id, list);
    });

    const targets = input?.assessment_ids?.length
      ? assessments.filter((a) => input.assessment_ids.includes(a.id))
      : assessments;

    const actions: Array<Partial<AgentAction>> = [];
    for (const assessment of targets) {
      if (String(assessment.status) === 'not_applicable') continue;
      const control = controlOf(assessment);
      const reason = evidenceReason(byAssessment.get(assessment.id) ?? []);
      if (!reason) continue;
      const implemented = String(assessment.status) === 'implemented';
      actions.push({
        action_type: 'create_task',
        title: `Collect evidence: ${control.controlCode} ${control.title}`,
        rationale: `${reason} AEGIS proposes an evidence request for the control owner.`,
        confidence: implemented ? 0.92 : 0.78,
        payload: {
          title: `Provide evidence — ${control.controlCode} ${control.title}`,
          description: `${reason}\n\nFramework: ${control.framework}\nControl: ${control.controlCode} — ${control.title}\n\nUpload the policy, screenshot, log, report or certificate that proves implementation.`,
          priority: implemented ? 'high' : 'medium',
          due_date: addDays(implemented ? 7 : 14),
          assigned_to: assessment.owner_id ?? userId,
          linked_control_id: assessment.id,
          source_agent: 'evidence',
        },
      });
      if (actions.length >= 25) break;
    }

    await insertActions(run.id, orgId, actions);
    const summary = actions.length
      ? `Found ${actions.length} control${actions.length === 1 ? '' : 's'} needing evidence and prepared evidence-request tasks.`
      : 'No evidence gaps found. Every applicable control has current, linked evidence.';
    await finishRun(run.id, summary);
    return { runId: run.id, summary, actionCount: actions.length, source: 'local' };
  } catch (error: any) {
    await finishRun(run.id, '', 'failed', error?.message ?? 'Agent failed');
    throw error;
  }
}

async function runRiskTriageLocal(orgId: string, userId: string, input: any): Promise<AgentRunResult> {
  const run = await createRun(orgId, userId, 'risk', input);
  try {
    let query = supabase
      .from('risks')
      .select('*')
      .eq('organization_id', orgId)
      .is('archived_at', null)
      .neq('status', 'closed')
      .order('inherent_score', { ascending: false });
    if (input?.risk_ids?.length) query = query.in('id', input.risk_ids);
    const { data: risks, error } = await query;
    if (error) throw error;

    const actions: Array<Partial<AgentAction>> = [];
    for (const risk of risks ?? []) {
      const category = inferRiskCategory(`${risk.title ?? ''} ${risk.description ?? ''}`);
      const { likelihood, impact } = inferRiskScores(risk);
      const missing = !risk.category || !risk.mitigation_plan || !risk.residual_score;
      if (!missing && category === risk.category) continue;
      actions.push({
        action_type: 'update_risk',
        title: `Triage risk: ${risk.title}`,
        rationale: `Suggested category “${category}” and ${likelihood}×${impact} score from the risk wording. Review before applying.`,
        confidence: 0.72,
        payload: {
          risk_id: risk.id,
          category,
          likelihood,
          impact,
          mitigation_plan: risk.mitigation_plan || riskMitigation(risk, category),
          source_agent: 'risk',
        },
      });
      if (actions.length >= 25) break;
    }

    await insertActions(run.id, orgId, actions);
    const summary = actions.length
      ? `Triaged ${actions.length} risk${actions.length === 1 ? '' : 's'} with suggested category, score and treatment plan.`
      : 'No risks needed triage. Categories, scores and treatment plans look complete.';
    await finishRun(run.id, summary);
    return { runId: run.id, summary, actionCount: actions.length, source: 'local' };
  } catch (error: any) {
    await finishRun(run.id, '', 'failed', error?.message ?? 'Agent failed');
    throw error;
  }
}

export async function mapPentestFindingsLocal(
  orgId: string,
  userId: string,
  findingIds: string[],
): Promise<AgentRunResult> {
  const run = await createRun(orgId, userId, 'pentest', { finding_ids: findingIds });
  try {
    const [{ data: findings, error: fErr }, assessments] = await Promise.all([
      supabase.from('pentest_findings').select('*').eq('organization_id', orgId).in('id', findingIds),
      loadAssessments(orgId),
    ]);
    if (fErr) throw fErr;

    const actions: Array<Partial<AgentAction>> = [];
    for (const finding of findings ?? []) {
      const text = `${finding.title ?? ''} ${finding.description ?? ''} ${finding.affected_asset ?? ''} ${finding.cve ?? ''}`;
      const matches = matchControls(text, assessments);
      const rank = severityRank(finding.severity);
      const likelihood = Math.max(2, Math.min(5, rank + 1));
      const impact = Math.max(2, Math.min(5, rank + 1));
      actions.push({
        action_type: 'triage_pentest_finding',
        title: `Triage pentest finding: ${finding.title}`,
        rationale: matches.length
          ? `Mapped to ${matches.length} control${matches.length === 1 ? '' : 's'} by matching the finding wording to control requirements. A risk and remediation task will be created on approval.`
          : 'No confident control match. Approval will still create a risk and remediation task for manual mapping.',
        confidence: matches.length ? Math.min(0.95, 0.45 + matches[0].score) : 0.4,
        payload: {
          finding_id: finding.id,
          control_assessment_ids: matches.map((m) => m.assessmentId),
          confidence: matches.length ? Math.min(0.95, 0.45 + matches[0].score) : 0.4,
          risk: {
            title: `Pentest: ${finding.title}`,
            description: [
              finding.description,
              finding.affected_asset ? `Affected asset: ${finding.affected_asset}` : '',
              finding.cve ? `CVE: ${finding.cve}` : '',
              finding.cvss != null ? `CVSS: ${finding.cvss}` : '',
            ].filter(Boolean).join('\n'),
            category: 'Technical',
            likelihood,
            impact,
            mitigation_plan: `Remediate “${finding.title}”, verify the fix with a retest, and attach the retest evidence.`,
            target_date: addDays(finding.severity === 'critical' ? 3 : finding.severity === 'high' ? 7 : 14),
          },
          task: {
            title: `Remediate: ${finding.title}`,
            description: `Fix the finding, attach evidence, and request a retest.${finding.affected_asset ? ` Asset: ${finding.affected_asset}.` : ''}`,
            priority: finding.severity === 'critical' ? 'critical' : finding.severity === 'high' ? 'high' : 'medium',
            due_date: addDays(finding.severity === 'critical' ? 3 : finding.severity === 'high' ? 7 : 14),
            assigned_to: userId,
            linked_control_id: matches[0]?.assessmentId ?? null,
          },
          source_agent: 'pentest',
        },
      });
    }

    await insertActions(run.id, orgId, actions);
    const summary = actions.length
      ? `Mapped ${actions.length} pentest finding${actions.length === 1 ? '' : 's'} to controls and prepared risk + task proposals.`
      : 'No findings were available to map.';
    await finishRun(run.id, summary);
    return { runId: run.id, summary, actionCount: actions.length, source: 'local' };
  } catch (error: any) {
    await finishRun(run.id, '', 'failed', error?.message ?? 'Agent failed');
    throw error;
  }
}

async function runEvidenceMatchLocal(
  orgId: string,
  userId: string,
  evidenceId: string,
): Promise<AgentRunResult> {
  const run = await createRun(orgId, userId, 'evidence', { evidence_id: evidenceId });
  try {
    const [{ data: evidence, error: eErr }, { data: extract }, assessments] = await Promise.all([
      supabase.from('evidence').select('*').eq('organization_id', orgId).eq('id', evidenceId).single(),
      supabase.from('evidence_extracts').select('content').eq('evidence_id', evidenceId).maybeSingle(),
      loadAssessments(orgId),
    ]);
    if (eErr) throw eErr;

    const text = [evidence?.title, evidence?.description, extract?.content].filter(Boolean).join(' ');
    const matches = matchControls(text, assessments);
    const actions: Array<Partial<AgentAction>> = matches.map((match) => ({
      action_type: 'link_evidence',
      title: `Link “${evidence?.title}” to ${match.controlCode} ${match.title}`,
      rationale: `The evidence text overlaps the control requirement. Confidence ${(match.score * 100).toFixed(0)}%.`,
      confidence: Math.min(0.95, 0.45 + match.score),
      payload: {
        evidence_id: evidenceId,
        control_assessment_id: match.assessmentId,
        source_agent: 'evidence-match',
      },
    }));

    await insertActions(run.id, orgId, actions);
    const summary = actions.length
      ? `Matched this evidence to ${actions.length} control${actions.length === 1 ? '' : 's'}.`
      : 'No confident control match found. Add a description or extract the document text and try again.';
    await finishRun(run.id, summary);
    return { runId: run.id, summary, actionCount: actions.length, source: 'local' };
  } catch (error: any) {
    await finishRun(run.id, '', 'failed', error?.message ?? 'Agent failed');
    throw error;
  }
}

export async function runAgent(
  orgId: string,
  userId: string,
  agentType: AgentType,
  input: any = {},
): Promise<AgentRunResult> {
  try {
    const { data, error } = await supabase.functions.invoke('agent-runner', {
      body: { agent_type: agentType, organization_id: orgId, input },
    });
    if (!error && data?.run_id) {
      return {
        runId: String(data.run_id),
        summary: String(data.summary ?? 'Agent completed.'),
        actionCount: Number(data.action_count ?? 0),
        source: 'edge',
      };
    }
    if (data?.error) throw new Error(String(data.error));
  } catch (error: any) {
    console.warn('[AEGIS] Agent edge function unavailable, using local fallback:', error?.message ?? error);
  }

  if (agentType === 'evidence') {
    if (input?.evidence_id) return runEvidenceMatchLocal(orgId, userId, input.evidence_id);
    return runEvidenceScanLocal(orgId, userId, input);
  }
  if (agentType === 'risk') return runRiskTriageLocal(orgId, userId, input);
  return mapPentestFindingsLocal(orgId, userId, input?.finding_ids ?? []);
}

export async function matchEvidence(orgId: string, userId: string, evidenceId: string) {
  return runAgent(orgId, userId, 'evidence', { evidence_id: evidenceId });
}

export async function saveEvidenceExtract(
  orgId: string,
  evidenceId: string,
  content: string,
  source = 'manual',
) {
  const { error } = await supabase.from('evidence_extracts').upsert(
    {
      organization_id: orgId,
      evidence_id: evidenceId,
      content,
      source,
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'evidence_id' },
  );
  if (error) throw error;
}

export async function fetchEvidenceExtract(evidenceId: string) {
  const { data, error } = await supabase
    .from('evidence_extracts')
    .select('*')
    .eq('evidence_id', evidenceId)
    .maybeSingle();
  if (error) throw error;
  return data;
}
