import { supabase } from '@/lib/supabase';

export interface TwinControl {
  assessmentId: string;
  frameworkId: string;
  frameworkName: string;
  controlCode: string;
  title: string;
  status: string;
  ownerId: string | null;
}

export interface TwinEvidence {
  id: string;
  title: string;
  status: string;
  expiryDate: string | null;
  controlIds: string[];
}

export interface TwinRisk {
  id: string;
  title: string;
  severity: string;
  inherentScore: number;
  status: string;
}

export interface TwinTask {
  id: string;
  title: string;
  status: string;
  priority: string;
  dueDate: string | null;
}

export interface TwinFramework {
  id: string;
  name: string;
  activated: boolean;
  controlCount: number;
}

export interface TwinMetrics {
  complianceScore: number;
  auditReadiness: number;
  riskExposure: number;
  openRisks: number;
  criticalRisks: number;
  overdueTasks: number;
  evidenceCoverage: number;
  applicableControls: number;
  implementedControls: number;
}

export interface TwinSnapshot {
  controls: TwinControl[];
  evidence: TwinEvidence[];
  risks: TwinRisk[];
  tasks: TwinTask[];
  frameworks: TwinFramework[];
  baseline: TwinMetrics;
}

export interface TwinAssumptions {
  failedAssessmentIds: string[];
  expiredEvidenceIds: string[];
  adoptFrameworkId: string | null;
  newCriticalFindings: number;
}

export interface TwinBlastRadius {
  frameworks: string[];
  controls: string[];
  evidence: string[];
  addedControls: number;
}

export interface TwinResult {
  before: TwinMetrics;
  after: TwinMetrics;
  deltas: TwinMetrics;
  blastRadius: TwinBlastRadius;
  narrative: string[];
}

const CONTROL_SELECT =
  'id,status,owner_id,framework_controls(control_id,title,framework_id,frameworks(id,name))';

const frameworkOf = (raw: any) => {
  const fc = Array.isArray(raw) ? raw[0] : raw;
  return {
    frameworkId: fc?.framework_id ?? '',
    frameworkName: fc?.frameworks?.name ?? 'Framework',
    controlCode: fc?.control_id ?? 'Control',
    title: fc?.title ?? 'Untitled control',
  };
};

const isOpenTask = (task: TwinTask) => !['done', 'approved', 'closed'].includes(task.status);
const isOpenRisk = (risk: TwinRisk) => !['closed', 'accepted'].includes(risk.status);

const metrics = (
  controls: TwinControl[],
  evidence: TwinEvidence[],
  risks: TwinRisk[],
  tasks: TwinTask[],
): TwinMetrics => {
  const applicable = controls.filter((c) => c.status !== 'not_applicable');
  const implemented = applicable.filter((c) => c.status === 'implemented');
  const complianceScore = applicable.length
    ? Math.round((implemented.length / applicable.length) * 100)
    : 0;

  const evidenceControlIds = new Set(evidence.flatMap((e) => e.controlIds));
  const covered = applicable.filter((c) => evidenceControlIds.has(c.assessmentId)).length;
  const evidenceCoverage = applicable.length ? Math.round((covered / applicable.length) * 100) : 0;

  const openTasks = tasks.filter(isOpenTask);
  const overdueTasks = openTasks.filter(
    (t) => t.dueDate && new Date(t.dueDate).getTime() < Date.now(),
  ).length;
  const taskHealth = openTasks.length
    ? Math.max(0, Math.round(((openTasks.length - overdueTasks) / openTasks.length) * 100))
    : 100;

  const openRiskRows = risks.filter(isOpenRisk);
  const criticalRisks = openRiskRows.filter((r) => r.severity === 'critical').length;
  const riskExposure = openRiskRows.reduce((sum, r) => sum + (Number(r.inherentScore) || 0), 0);

  const auditReadiness = Math.max(
    0,
    Math.min(
      100,
      Math.round(complianceScore * 0.5 + evidenceCoverage * 0.3 + taskHealth * 0.2),
    ),
  );

  return {
    complianceScore,
    auditReadiness,
    riskExposure,
    openRisks: openRiskRows.length,
    criticalRisks,
    overdueTasks,
    evidenceCoverage,
    applicableControls: applicable.length,
    implementedControls: implemented.length,
  };
};

export async function fetchTwinSnapshot(orgId: string): Promise<TwinSnapshot> {
  const [{ data: assessmentRows, error: aErr }, { data: evidenceRows, error: eErr }, { data: riskRows, error: rErr }, { data: taskRows, error: tErr }, { data: frameworkRows, error: fErr }] = await Promise.all([
    supabase
      .from('compliance_assessments')
      .select(CONTROL_SELECT)
      .eq('organization_id', orgId),
    supabase
      .from('evidence')
      .select('id,title,status,expiry_date,links:evidence_control_links(control_assessment_id)')
      .eq('organization_id', orgId),
    supabase
      .from('risks')
      .select('id,title,severity,inherent_score,status')
      .eq('organization_id', orgId)
      .is('archived_at', null),
    supabase
      .from('tasks')
      .select('id,title,status,priority,due_date')
      .eq('organization_id', orgId),
    supabase
      .from('frameworks')
      .select('id,name,framework_controls(id)')
      .order('name'),
  ]);
  if (aErr) throw aErr;
  if (eErr) throw eErr;
  if (rErr) throw rErr;
  if (tErr) throw tErr;
  if (fErr) throw fErr;

  const controls: TwinControl[] = (assessmentRows ?? []).map((row: any) => ({
    assessmentId: row.id,
    status: row.status,
    ownerId: row.owner_id ?? null,
    ...frameworkOf(row.framework_controls),
  }));

  const evidence: TwinEvidence[] = (evidenceRows ?? []).map((row: any) => ({
    id: row.id,
    title: row.title,
    status: row.status,
    expiryDate: row.expiry_date ?? null,
    controlIds: (row.links ?? []).map((l: any) => l.control_assessment_id).filter(Boolean),
  }));

  const risks: TwinRisk[] = (riskRows ?? []).map((row: any) => ({
    id: row.id,
    title: row.title,
    severity: row.severity,
    inherentScore: row.inherent_score ?? 0,
    status: row.status ?? 'open',
  }));

  const tasks: TwinTask[] = (taskRows ?? []).map((row: any) => ({
    id: row.id,
    title: row.title,
    status: row.status ?? 'todo',
    priority: row.priority ?? 'medium',
    dueDate: row.due_date ?? null,
  }));

  const activatedFrameworkIds = new Set(controls.map((c) => c.frameworkId).filter(Boolean));
  const frameworks: TwinFramework[] = (frameworkRows ?? []).map((row: any) => ({
    id: row.id,
    name: row.name,
    activated: activatedFrameworkIds.has(row.id),
    controlCount: (row.framework_controls ?? []).length,
  }));

  return {
    controls,
    evidence,
    risks,
    tasks,
    frameworks,
    baseline: metrics(controls, evidence, risks, tasks),
  };
}

export function simulateTwin(snapshot: TwinSnapshot, assumptions: TwinAssumptions): TwinResult {
  const failed = new Set(assumptions.failedAssessmentIds);
  const expired = new Set(assumptions.expiredEvidenceIds);

  const afterControls = snapshot.controls.map((control) =>
    failed.has(control.assessmentId) ? { ...control, status: 'non_compliant' } : control,
  );

  const adoptedFramework = assumptions.adoptFrameworkId
    ? snapshot.frameworks.find((f) => f.id === assumptions.adoptFrameworkId)
    : null;
  const addedControls: TwinControl[] = adoptedFramework && !adoptedFramework.activated
    ? Array.from({ length: adoptedFramework.controlCount }).map((_, index) => ({
        assessmentId: `scenario-${adoptedFramework.id}-${index}`,
        frameworkId: adoptedFramework.id,
        frameworkName: adoptedFramework.name,
        controlCode: 'NEW',
        title: `New ${adoptedFramework.name} control ${index + 1}`,
        status: 'not_started',
        ownerId: null,
      }))
    : [];

  const scenarioControls = [...afterControls, ...addedControls];
  const scenarioEvidence = snapshot.evidence.filter((e) => !expired.has(e.id));

  const extraRiskExposure = Math.max(0, Number(assumptions.newCriticalFindings) || 0) * 20;
  const scenarioRisks = extraRiskExposure
    ? [
        ...snapshot.risks,
        ...Array.from({ length: Math.max(0, Number(assumptions.newCriticalFindings) || 0) }).map((_, index) => ({
          id: `scenario-risk-${index}`,
          title: `New critical pentest finding ${index + 1}`,
          severity: 'critical',
          inherentScore: 20,
          status: 'open',
        })),
      ]
    : snapshot.risks;

  const before = snapshot.baseline;
  const after = metrics(scenarioControls, scenarioEvidence, scenarioRisks, snapshot.tasks);

  const failedControls = snapshot.controls.filter((c) => failed.has(c.assessmentId));
  const expiredEvidence = snapshot.evidence.filter((e) => expired.has(e.id));
  const frameworkNames = new Set<string>();
  failedControls.forEach((c) => frameworkNames.add(c.frameworkName));
  if (adoptedFramework) frameworkNames.add(adoptedFramework.name);

  const blastRadius: TwinBlastRadius = {
    frameworks: Array.from(frameworkNames),
    controls: failedControls.map((c) => `${c.controlCode} ${c.title}`),
    evidence: expiredEvidence.map((e) => e.title),
    addedControls: addedControls.length,
  };

  const delta = (a: number, b: number) => a - b;
  const deltas: TwinMetrics = {
    complianceScore: delta(before.complianceScore, after.complianceScore),
    auditReadiness: delta(before.auditReadiness, after.auditReadiness),
    riskExposure: delta(before.riskExposure, after.riskExposure),
    openRisks: delta(before.openRisks, after.openRisks),
    criticalRisks: delta(before.criticalRisks, after.criticalRisks),
    overdueTasks: delta(before.overdueTasks, after.overdueTasks),
    evidenceCoverage: delta(before.evidenceCoverage, after.evidenceCoverage),
    applicableControls: delta(before.applicableControls, after.applicableControls),
    implementedControls: delta(before.implementedControls, after.implementedControls),
  };

  const narrative: string[] = [];
  if (deltas.complianceScore !== 0) {
    narrative.push(
      `Compliance moves from ${before.complianceScore}% to ${after.complianceScore}% (${deltas.complianceScore > 0 ? '+' : ''}${deltas.complianceScore} points).`,
    );
  } else {
    narrative.push(`Compliance stays at ${before.complianceScore}% under this scenario.`);
  }
  if (deltas.auditReadiness !== 0) {
    narrative.push(
      `Audit readiness moves from ${before.auditReadiness}% to ${after.auditReadiness}% (${deltas.auditReadiness > 0 ? '+' : ''}${deltas.auditReadiness} points).`,
    );
  }
  if (deltas.riskExposure !== 0) {
    narrative.push(
      `Risk exposure ${deltas.riskExposure > 0 ? 'increases' : 'decreases'} by ${Math.abs(deltas.riskExposure)} points.`,
    );
  }
  if (adoptedFramework && addedControls.length) {
    narrative.push(
      `Adopting ${adoptedFramework.name} adds ${addedControls.length} applicable controls, so the same implemented controls now cover a larger scope.`,
    );
  }
  if (expiredEvidence.length) {
    narrative.push(
      `${expiredEvidence.length} evidence item${expiredEvidence.length === 1 ? '' : 's'} expiring removes proof coverage from affected controls.`,
    );
  }
  if (failedControls.length) {
    narrative.push(
      `${failedControls.length} failed control${failedControls.length === 1 ? '' : 's'} should be treated as the first remediation priority.`,
    );
  }
  if (!failedControls.length && !expiredEvidence.length && !adoptedFramework && !extraRiskExposure) {
    narrative.push('No assumptions selected. Toggle a scenario to see its impact.');
  }

  return { before, after, deltas, blastRadius, narrative };
}

export async function saveScenario(
  orgId: string,
  userId: string,
  name: string,
  assumptions: TwinAssumptions,
  result: TwinResult,
) {
  const { data, error } = await supabase
    .from('simulation_scenarios')
    .insert({
      organization_id: orgId,
      name,
      assumptions,
      result,
      created_by: userId,
    })
    .select()
    .single();
  if (error) throw error;
  return data;
}
