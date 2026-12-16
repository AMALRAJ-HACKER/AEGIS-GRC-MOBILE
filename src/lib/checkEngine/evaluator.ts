import { hashPayload } from './hash';
import { getCheckById, getChecksBySource } from './registry';
import type {
  CheckDecision,
  CheckResultRecord,
  CheckResultState,
  ControlCheckDefinition,
  EvidenceRecord,
  RunChecksInput,
  RunChecksOutput,
} from './types';

const VALID_STATES = new Set<CheckResultState>(['pass', 'fail', 'unknown']);

function generateUuid(): string {
  if (typeof globalThis.crypto?.randomUUID === 'function') {
    return globalThis.crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.floor(Math.random() * 16);
    const v = c === 'x' ? r : (r & 0x3) | 0x8;
    return v.toString(16);
  });
}

/**
 * Executes a single check safely. Any exception or non-conformant return value
 * is forced to 'unknown' — never 'pass'.
 */
export function evaluateSingleCheck(
  check: ControlCheckDefinition,
  rawPayload: unknown,
  now?: Date,
): CheckDecision {
  try {
    const decision = check.evaluate(rawPayload, now);
    if (!decision || !VALID_STATES.has(decision.result)) {
      return {
        result: 'unknown',
        reason: `Check "${check.id}" returned an invalid state and was coerced to unknown.`,
      };
    }
    return {
      result: decision.result,
      reason: String(decision.reason || ''),
    };
  } catch (error: any) {
    return {
      result: 'unknown',
      reason: `Check "${check.id}" threw an error (${error?.message ?? 'unknown error'}).`,
    };
  }
}

export function evaluateCheckById(
  checkId: string,
  rawPayload: unknown,
  now?: Date,
): CheckDecision & { ruleVersion: number; linkedControlIds: readonly string[] } {
  const check = getCheckById(checkId);
  if (!check) {
    return {
      result: 'unknown',
      reason: `Check "${checkId}" is not registered in controls_checks.`,
      ruleVersion: 0,
      linkedControlIds: [],
    };
  }
  const decision = evaluateSingleCheck(check, rawPayload, now);
  return {
    ...decision,
    ruleVersion: check.version,
    linkedControlIds: check.linkedControlIds,
  };
}

export function createAppendOnlyEvidenceRecord(params: {
  id?: string;
  organizationId: string;
  source: string;
  accountRepoId: string;
  rawPayload: unknown;
  capturedAt?: string;
}): EvidenceRecord {
  const capturedAt = params.capturedAt ?? new Date().toISOString();
  const payloadToStore = params.rawPayload === undefined ? null : params.rawPayload;
  return {
    id: params.id ?? generateUuid(),
    organization_id: params.organizationId,
    source: params.source,
    account_repo_id: params.accountRepoId,
    raw_payload: payloadToStore,
    sha256_hash: hashPayload(payloadToStore),
    captured_at: capturedAt,
  };
}

/**
 * Deterministic check runner:
 * 1. Creates an append-only EvidenceRecord with canonical SHA-256 hash.
 * 2. Evaluates every registered check for the source in plain code.
 * 3. Produces one immutable CheckResultRecord per (check, linked control).
 */
export function runChecks(input: RunChecksInput): RunChecksOutput {
  const now = input.now ?? new Date();
  const evaluatedAt = input.capturedAt ?? now.toISOString();

  const evidence = createAppendOnlyEvidenceRecord({
    id: input.evidenceId,
    organizationId: input.organizationId,
    source: input.source,
    accountRepoId: input.accountRepoId,
    rawPayload: input.rawPayload,
    capturedAt: evaluatedAt,
  });

  const checks = getChecksBySource(input.source);
  const results: CheckResultRecord[] = [];

  for (const check of checks) {
    const decision = evaluateSingleCheck(check, input.rawPayload, now);
    for (const controlCode of check.linkedControlIds) {
      results.push({
        organization_id: input.organizationId,
        check_id: check.id,
        result: decision.result,
        evidence_id: evidence.id,
        control_id: input.controlIdByCode?.[controlCode] ?? null,
        control_code: controlCode,
        rule_version: check.version,
        reason: decision.reason,
        evaluated_at: evaluatedAt,
        evaluated_by: input.evaluatedBy ?? null,
      });
    }
  }

  return { evidence, results };
}

/**
 * In-memory append-only evidence store used for deterministic verification and
 * runtime immutability guarantees. Updates and deletes always fail.
 */
export class AppendOnlyEvidenceStore {
  private readonly rows = new Map<string, EvidenceRecord>();

  insert(record: EvidenceRecord): EvidenceRecord {
    if (this.rows.has(record.id)) {
      throw new Error(`Append-only violation: evidence "${record.id}" already exists and cannot be overwritten.`);
    }
    const frozen = Object.freeze({ ...record });
    this.rows.set(record.id, frozen);
    return frozen;
  }

  update(_id: string, _patch: Partial<EvidenceRecord>): never {
    throw new Error('Append-only violation: evidence rows cannot be updated.');
  }

  delete(_id: string): never {
    throw new Error('Append-only violation: evidence rows cannot be deleted.');
  }

  get(id: string): EvidenceRecord | undefined {
    return this.rows.get(id);
  }

  list(): EvidenceRecord[] {
    return Array.from(this.rows.values());
  }
}
