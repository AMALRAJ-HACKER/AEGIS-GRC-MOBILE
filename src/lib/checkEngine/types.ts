export type CheckResultState = 'pass' | 'fail' | 'unknown';

export type CheckSource = 'github' | 'aws_live' | 'aws_snapshot' | (string & {});

export interface CheckFetchError {
  status?: number;
  code?: string;
  message: string;
}

export interface CheckDecision {
  result: CheckResultState;
  reason: string;
}

export interface ControlCheckDefinition {
  id: string;
  version: number;
  source: CheckSource;
  title: string;
  description: string;
  linkedControlIds: readonly string[];
  evaluate: (input: unknown, now?: Date) => CheckDecision;
}

export interface EvidenceRecord {
  id: string;
  organization_id: string;
  source: CheckSource;
  account_repo_id: string;
  raw_payload: unknown;
  sha256_hash: string;
  captured_at: string;
}

export interface CheckResultRecord {
  id?: string;
  organization_id: string;
  check_id: string;
  result: CheckResultState;
  evidence_id: string;
  control_id: string | null;
  control_code: string;
  rule_version: number;
  reason: string;
  evaluated_at: string;
  evaluated_by: string | null;
}

export interface RunChecksInput {
  organizationId: string;
  source: CheckSource;
  accountRepoId: string;
  rawPayload: unknown;
  evidenceId?: string;
  capturedAt?: string;
  now?: Date;
  evaluatedBy?: string | null;
  controlIdByCode?: Record<string, string>;
}

export interface RunChecksOutput {
  evidence: EvidenceRecord;
  results: CheckResultRecord[];
}
