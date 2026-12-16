import type { CheckDecision } from './types';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unknownDecision(reason: string): CheckDecision {
  return { result: 'unknown', reason };
}

function topLevelErrorReason(payload: Record<string, unknown>): string | null {
  const err = payload.fetchError ?? payload.error;
  if (payload.fetchError != null && !err) return 'Data could not be fetched.';
  if (!err) return null;
  if (typeof err === 'string') return err;
  if (isRecord(err)) {
    const status = err.status != null ? `HTTP ${err.status}` : '';
    const msg = typeof err.message === 'string' && err.message.trim() ? err.message : 'API fetch error';
    return [status, msg].filter(Boolean).join(': ');
  }
  return 'Data could not be fetched.';
}

function sectionErrorReason(section: Record<string, unknown>, label: string): string | null {
  if (section.statusCode != null && Number(section.statusCode) >= 400) {
    return `${label} API returned HTTP ${section.statusCode}.`;
  }
  if (section.error) {
    return `${label} error: ${String(section.error)}`;
  }
  return null;
}

function readGitHubRulesetState(input: Record<string, unknown>): {
  readable: boolean;
  rules: Record<string, unknown>[];
  error: string | null;
} {
  const branchRules = input.branchRules;
  if (isRecord(branchRules)) {
    const err = sectionErrorReason(branchRules, 'Branch rulesets');
    if (err) return { readable: false, rules: [], error: err };
    if (Array.isArray(branchRules.rules)) {
      return {
        readable: true,
        rules: branchRules.rules.filter(isRecord),
        error: null,
      };
    }
    return { readable: false, rules: [], error: 'Branch rulesets payload is missing rules array.' };
  }

  const rulesets = input.rulesets;
  if (isRecord(rulesets)) {
    const err = sectionErrorReason(rulesets, 'Rulesets');
    if (err) return { readable: false, rules: [], error: err };
    if (Array.isArray(rulesets.rules)) {
      return {
        readable: true,
        rules: rulesets.rules.filter(isRecord),
        error: null,
      };
    }
  }

  return { readable: false, rules: [], error: 'Branch rulesets were not fetched.' };
}

function readGitHubClassicProtectionState(input: Record<string, unknown>): {
  readable: boolean;
  section: Record<string, unknown> | null;
  statusCode: number | null;
  error: string | null;
} {
  const protection = input.branchProtection;
  if (!isRecord(protection)) {
    return {
      readable: false,
      section: null,
      statusCode: null,
      error: 'Classic branch protection was not fetched.',
    };
  }
  const err = sectionErrorReason(protection, 'Branch protection');
  const statusCode = protection.statusCode != null ? Number(protection.statusCode) : null;
  if (err) {
    return { readable: false, section: null, statusCode, error: err };
  }
  return { readable: true, section: protection, statusCode, error: null };
}

// ---------------------------------------------------------------------------
// GitHub deterministic checks (plain code, no LLM, never default to pass)
// ---------------------------------------------------------------------------

/**
 * Rule gh-branch-protection (v2): Default branch must be protected by classic
 * branch protection OR at least one active GitHub repository ruleset rule.
 * If neither branch protection nor rulesets can be read, returns "unknown"
 * (never "fail" from a 404 alone).
 */
export function evaluateGitHubBranchProtection(input: unknown): CheckDecision {
  if (!isRecord(input)) return unknownDecision('GitHub payload is missing or invalid.');
  const topErr = topLevelErrorReason(input);
  if (topErr) return unknownDecision(`Unable to inspect branch protection (${topErr}).`);

  const branch = input.defaultBranch ?? input.branch;
  const branchReadable = isRecord(branch) && !sectionErrorReason(branch, 'Branch') && typeof branch.protected === 'boolean';
  const branchProtected = branchReadable ? (branch.protected as boolean) : null;

  const classic = readGitHubClassicProtectionState(input);
  const ruleset = readGitHubRulesetState(input);

  // Positive signals: check explicit classic protection and active rulesets before fallback protected boolean
  if (classic.readable && classic.section?.enabled !== false) {
    return { result: 'pass', reason: 'Classic branch protection policy is configured on default branch.' };
  }
  if (ruleset.readable && ruleset.rules.length > 0) {
    return {
      result: 'pass',
      reason: 'Default branch is protected by an active ruleset',
    };
  }
  if (branchProtected === true) {
    return { result: 'pass', reason: 'Default branch has branch protection enabled.' };
  }

  // If neither classic branch protection nor rulesets could be read, return unknown (never fail on 404 alone)
  if (!classic.readable && !ruleset.readable) {
    return unknownDecision(
      `Unable to confirm protection: neither classic branch protection (${classic.error}) nor rulesets (${ruleset.error}) could be read.`,
    );
  }

  // If classic protection returned 401/403 (token lacks read permission), do not fail from empty/partial info
  if (!classic.readable && (classic.statusCode === 401 || classic.statusCode === 403)) {
    return unknownDecision(
      `Classic branch protection could not be read (HTTP ${classic.statusCode}), and no active rulesets cover the default branch.`,
    );
  }

  // At least one protection source was explicitly read and confirmed no protection exists
  if (branchProtected === false && (classic.readable || ruleset.readable)) {
    return {
      result: 'fail',
      reason: 'Default branch has neither classic branch protection nor active repository rulesets.',
    };
  }

  if (classic.readable && classic.section?.enabled === false && (!ruleset.readable || ruleset.rules.length === 0)) {
    return {
      result: 'fail',
      reason: 'Default branch protection is explicitly disabled and no active rulesets cover it.',
    };
  }

  return unknownDecision('Default branch protection state is ambiguous.');
}

/**
 * Rule gh-pr-approvals (v2): Default branch must require at least 1 approving PR
 * review via classic branch protection OR a GitHub ruleset pull_request rule.
 * If neither branch protection nor rulesets can be read, returns "unknown"
 * (never "fail" from a 404 alone).
 */
export function evaluateGitHubPrApprovals(input: unknown): CheckDecision {
  if (!isRecord(input)) return unknownDecision('GitHub payload is missing or invalid.');
  const topErr = topLevelErrorReason(input);
  if (topErr) return unknownDecision(`Unable to inspect PR approval rules (${topErr}).`);

  const branch = input.defaultBranch ?? input.branch;
  const branchProtected = isRecord(branch) && typeof branch.protected === 'boolean' ? branch.protected : null;

  const classic = readGitHubClassicProtectionState(input);
  const ruleset = readGitHubRulesetState(input);

  // 1) Check rulesets pull_request rules first
  let rulesetHasPrRule = false;
  let rulesetMaxApprovals: number | null = null;
  let rulesetAmbiguous = false;

  if (ruleset.readable) {
    const prRules = ruleset.rules.filter((r) => r.type === 'pull_request');
    if (prRules.length > 0) {
      rulesetHasPrRule = true;
      for (const rule of prRules) {
        const params = rule.parameters;
        if (!isRecord(params) || typeof params.required_approving_review_count !== 'number' || !Number.isFinite(params.required_approving_review_count) || params.required_approving_review_count < 0) {
          rulesetAmbiguous = true;
          continue;
        }
        rulesetMaxApprovals = Math.max(rulesetMaxApprovals ?? 0, params.required_approving_review_count);
      }
      if (rulesetMaxApprovals !== null && rulesetMaxApprovals >= 1) {
        return {
          result: 'pass',
          reason: `GitHub ruleset requires ${rulesetMaxApprovals} approving pull request review(s) on the default branch.`,
        };
      }
    }
  }

  // 2) Check classic branch protection PR review rule
  let classicExplicitlyZeroOrNull = false;
  let classicAmbiguous = false;

  if (classic.readable && classic.section) {
    if (classic.section.required_pull_request_reviews === null) {
      classicExplicitlyZeroOrNull = true;
    } else if (!isRecord(classic.section.required_pull_request_reviews)) {
      classicAmbiguous = true;
    } else {
      const count = classic.section.required_pull_request_reviews.required_approving_review_count;
      if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
        classicAmbiguous = true;
      } else if (count >= 1) {
        return {
          result: 'pass',
          reason: `Default branch requires ${count} approving pull request review(s).`,
        };
      } else {
        classicExplicitlyZeroOrNull = true;
      }
    }
  }

  // 3) If neither source could be read, ALWAYS return unknown (never fail from a 404 alone)
  if (!classic.readable && !ruleset.readable) {
    return unknownDecision(
      `Unable to inspect PR approval rules: neither branch protection (${classic.error}) nor rulesets (${ruleset.error}) could be read.`,
    );
  }

  // 4) Ambiguous parameters inside a readable rule/protection policy -> unknown
  if (rulesetAmbiguous || classicAmbiguous) {
    return unknownDecision('Pull request review configuration is missing or has ambiguous required_approving_review_count.');
  }

  // 5) Permission denied on classic protection when rulesets didn't pass -> unknown
  if (!classic.readable && (classic.statusCode === 401 || classic.statusCode === 403)) {
    return unknownDecision(
      `Branch protection could not be read (HTTP ${classic.statusCode}) and no ruleset enforces >= 1 PR approval.`,
    );
  }

  // 6) Deterministic fail cases where readable policies confirm < 1 PR approval or no PR rule exists
  if (classicExplicitlyZeroOrNull && (!ruleset.readable || !rulesetHasPrRule || (rulesetMaxApprovals !== null && rulesetMaxApprovals < 1))) {
    return {
      result: 'fail',
      reason: 'Branch protection policy is readable and requires 0 approving pull request reviews (minimum 1 required).',
    };
  }

  if (ruleset.readable && rulesetHasPrRule && rulesetMaxApprovals !== null && rulesetMaxApprovals < 1) {
    return {
      result: 'fail',
      reason: `GitHub ruleset requires ${rulesetMaxApprovals} approving pull request review(s) (minimum 1 required).`,
    };
  }

  if (ruleset.readable && !rulesetHasPrRule) {
    return {
      result: 'fail',
      reason: 'No pull request approval rule found in repository rulesets or classic branch protection.',
    };
  }

  if (branchProtected === false && classic.readable) {
    return {
      result: 'fail',
      reason: 'Default branch has no classic protection and no pull request approval requirement.',
    };
  }

  return unknownDecision('Pull request approval policy could not be definitively determined.');
}

/**
 * Rule gh-org-2fa (v1): GitHub organization must enforce two-factor authentication for members.
 */
export function evaluateGitHubOrg2FA(input: unknown): CheckDecision {
  if (!isRecord(input)) return unknownDecision('GitHub payload is missing or invalid.');
  const topErr = topLevelErrorReason(input);
  if (topErr) return unknownDecision(`Unable to inspect organization 2FA policy (${topErr}).`);

  const org = input.organization ?? input.org;
  if (!isRecord(org)) {
    return unknownDecision('GitHub organization metadata was not fetched.');
  }
  const err = sectionErrorReason(org, 'Organization');
  if (err) return unknownDecision(err);

  if (typeof org.two_factor_requirement_enabled !== 'boolean') {
    return unknownDecision('Organization 2FA requirement is unreadable (often requires org-admin read scope).');
  }

  return org.two_factor_requirement_enabled
    ? { result: 'pass', reason: 'GitHub organization enforces two-factor authentication for all members.' }
    : { result: 'fail', reason: 'GitHub organization does not enforce two-factor authentication.' };
}
