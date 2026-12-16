import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { cleanTaskText, groupOverdue, requireAIAnswer } from '../src/lib/taskMessages';
import './awsAudit.test';
import './githubConnection.test';
import { checkMetadata, describeCheck, hasFetchError, isAutomatedEvidence } from '../src/lib/checkEngine/presentation';

import {
  AppendOnlyEvidenceStore,
  assertNoSecretsInScheduleInput,
  CONTROLS_CHECKS,
  canonicalStringify,
  detectFailedSinceYesterday,
  evaluateCheckById,
  evaluateSingleCheck,
  fetchGitHubCheckPayload,
  getCheckById,
  getChecksBySource,
  getChecksForControl,
  hashPayload,
  redactGitHubSecrets,
  runChecks,
  stripSensitiveFields,
  type ControlCheckDefinition,
} from '../src/lib/checkEngine';
import {
  extractBearerToken,
  resolveAssistantTenantContext,
  type AssistantAuthClient,
} from '../src/lib/aiAssistantAuth';
import { requiresOrgAdminMfaChallenge } from '../src/lib/mfaPolicy';
import {
  buildEvidencePackCsv,
  buildEvidencePackHtml,
  buildFrameworkEvidencePack,
} from '../src/lib/evidencePack';

const NOW = new Date('2026-12-11T12:00:00.000Z');
// ---------------------------------------------------------------------------
// 1. Registry & SQL alignment tests
// ---------------------------------------------------------------------------

test('controls_checks registry has 10 versioned checks with linked controls', () => {
  assert.equal(CONTROLS_CHECKS.length, 10);
  const ids = new Set<string>();
  for (const chk of CONTROLS_CHECKS) {
    assert.ok(chk.id.length > 0);
    assert.ok(!ids.has(chk.id), `Duplicate check id: ${chk.id}`);
    ids.add(chk.id);
    assert.ok(Number.isInteger(chk.version) && chk.version >= 1);
    assert.ok(chk.linkedControlIds.length >= 1);
  }
  assert.equal(getChecksBySource('github').length, 3);
  assert.equal(getChecksBySource('aws_live').length, 7);
  assert.ok(getChecksForControl('CC6.1').length >= 3);
  assert.equal(getCheckById('gh-branch-protection')?.version, 1);
});

test('SQL migration 0013 defines evidence, controls_checks, check_results, and append-only trigger', () => {
  const sqlPath = path.resolve(__dirname, '../../..', 'supabase/migrations/0013_compliance_check_engine.sql');
  const sql = fs.readFileSync(sqlPath, 'utf8');
  assert.match(sql, /create table if not exists controls_checks/i);
  assert.match(sql, /create table if not exists check_results/i);
  assert.match(sql, /prevent_automated_evidence_mutation/i);
  assert.match(sql, /before update or delete on evidence/i);
  for (const chk of CONTROLS_CHECKS) {
    assert.ok(sql.includes(`'${chk.id}'`), `Migration missing check ${chk.id}`);
  }
});

// ---------------------------------------------------------------------------
// 2. Canonical SHA-256 hashing tests
// ---------------------------------------------------------------------------

test('hashPayload produces deterministic SHA-256 regardless of object key ordering', () => {
  const a = { b: 2, a: 1, nested: { z: true, y: [3, 2, 1] } };
  const b = { nested: { y: [3, 2, 1], z: true }, a: 1, b: 2 };
  const hashA = hashPayload(a);
  const hashB = hashPayload(b);

  assert.equal(hashA, hashB);
  assert.match(hashA, /^[0-9a-f]{64}$/);
  const expected = createHash('sha256').update(canonicalStringify(a)).digest('hex');
  assert.equal(hashA, expected);
});

// ---------------------------------------------------------------------------
// 3. Per-check tests for EVERY result state: pass, fail, unknown
// ---------------------------------------------------------------------------

const PASS_CASES: Record<string, unknown> = {
  'gh-branch-protection': {
    defaultBranch: { statusCode: 200, protected: true },
    branchProtection: { statusCode: 200, enabled: true, required_pull_request_reviews: { required_approving_review_count: 1 } },
    branchRules: { statusCode: 200, rules: [] },
  },
  'gh-pr-approvals': {
    defaultBranch: { statusCode: 200, protected: true },
    branchProtection: { statusCode: 200, enabled: true, required_pull_request_reviews: { required_approving_review_count: 1 } },
    branchRules: { statusCode: 200, rules: [] },
  },
  'gh-org-2fa': { organization: { statusCode: 200, two_factor_requirement_enabled: true } },
};

const FAIL_CASES: Record<string, unknown> = {
  'gh-branch-protection': {
    defaultBranch: { statusCode: 200, protected: false },
    branchProtection: { statusCode: 404, error: 'Branch not protected' },
    branchRules: { statusCode: 200, rules: [] },
  },
  'gh-pr-approvals': {
    defaultBranch: { statusCode: 200, protected: true },
    branchProtection: { statusCode: 200, enabled: true, required_pull_request_reviews: { required_approving_review_count: 0 } },
    branchRules: { statusCode: 200, rules: [] },
  },
  'gh-org-2fa': { organization: { statusCode: 200, two_factor_requirement_enabled: false } },
};

const UNKNOWN_CASES: Record<string, unknown[]> = {
  'gh-branch-protection': [
    null,
    { fetchError: { status: 401, message: 'Bad credentials' } },
    // Neither classic branch protection nor rulesets readable (404/403 alone MUST return unknown)
    {
      defaultBranch: { statusCode: 200, protected: false },
      branchProtection: { statusCode: 404, error: 'Branch not protected' },
      branchRules: { statusCode: 404, error: 'Not Found' },
    },
    {
      defaultBranch: { statusCode: 200, protected: false },
      branchProtection: { statusCode: 403, error: 'Forbidden' },
      branchRules: { statusCode: 200, rules: [] },
    },
  ],
  'gh-pr-approvals': [
    null,
    // Neither classic branch protection nor rulesets readable (404 alone MUST return unknown)
    {
      defaultBranch: { statusCode: 200, protected: false },
      branchProtection: { statusCode: 404, error: 'Branch not protected' },
      branchRules: { statusCode: 404, error: 'Not Found' },
    },
    {
      defaultBranch: { statusCode: 200, protected: true },
      branchProtection: { statusCode: 403, error: 'Admin scope required' },
      branchRules: { statusCode: 403, error: 'Forbidden' },
    },
    {
      defaultBranch: { statusCode: 200, protected: true },
      branchProtection: { statusCode: 200, required_pull_request_reviews: {} },
    },
  ],
  'gh-org-2fa': [
    null,
    { organization: { statusCode: 403, error: 'Must be an org admin' } },
    { organization: { two_factor_requirement_enabled: null } },
  ],
};

for (const chk of getChecksBySource('github')) {
  test(`check "${chk.id}" evaluates pass, fail, and unknown deterministically`, () => {
    const passRes = evaluateCheckById(chk.id, PASS_CASES[chk.id], NOW);
    assert.equal(passRes.result, 'pass', `Expected pass for ${chk.id}, got ${passRes.result}: ${passRes.reason}`);
    assert.equal(passRes.ruleVersion, chk.version);

    const failRes = evaluateCheckById(chk.id, FAIL_CASES[chk.id], NOW);
    assert.equal(failRes.result, 'fail', `Expected fail for ${chk.id}, got ${failRes.result}: ${failRes.reason}`);

    for (const unknownInput of UNKNOWN_CASES[chk.id]) {
      const unkRes = evaluateCheckById(chk.id, unknownInput, NOW);
      assert.equal(
        unkRes.result,
        'unknown',
        `Expected unknown for ${chk.id} with input ${JSON.stringify(unknownInput)}, got ${unkRes.result}`,
      );
    }
  });
}

// ---------------------------------------------------------------------------
// 4. GitHub Rulesets pass / fail / 404-unknown paths
// ---------------------------------------------------------------------------

test('GitHub protection + 1 required approval passes via classic branch protection AND via rulesets', () => {
  // Classic protection ON + 1 required approval -> pass
  const classicOut = runChecks({
    organizationId: 'org-1',
    source: 'github',
    accountRepoId: 'acme/classic-repo',
    rawPayload: {
      defaultBranch: { statusCode: 200, protected: true },
      branchProtection: {
        statusCode: 200,
        enabled: true,
        required_pull_request_reviews: { required_approving_review_count: 1 },
      },
      branchRules: { statusCode: 200, rules: [] },
      organization: { statusCode: 200, two_factor_requirement_enabled: true },
    },
    now: NOW,
  });
  const classicMap = new Map(classicOut.results.map((r) => [r.check_id, r.result]));
  assert.equal(classicMap.get('gh-branch-protection'), 'pass');
  assert.equal(classicMap.get('gh-pr-approvals'), 'pass');
  assert.equal(classicMap.get('gh-org-2fa'), 'pass');

  // Ruleset ON + 1 required approval (classic /protection returns 404!) -> pass
  const rulesetOut = runChecks({
    organizationId: 'org-1',
    source: 'github',
    accountRepoId: 'acme/ruleset-repo',
    rawPayload: {
      defaultBranch: { statusCode: 200, protected: false },
      branchProtection: { statusCode: 404, error: 'Branch not protected' },
      branchRules: {
        statusCode: 200,
        rules: [
          { type: 'deletion' },
          { type: 'pull_request', parameters: { required_approving_review_count: 1 } },
        ],
      },
      organization: { statusCode: 404, error: 'Not Found' },
    },
    now: NOW,
  });
  const rulesetMap = new Map(rulesetOut.results.map((r) => [r.check_id, r.result]));
  assert.equal(rulesetMap.get('gh-branch-protection'), 'pass');
  assert.equal(rulesetMap.get('gh-pr-approvals'), 'pass');
  assert.equal(rulesetMap.get('gh-org-2fa'), 'unknown');
});

test('GitHub ruleset with 0 approvals passes branch protection and fails PR approvals', () => {
  const realRulesFixture = [
    { type: 'deletion', ruleset_source_type: 'Repository', ruleset_id: 29336694 },
    { type: 'non_fast_forward', ruleset_source_type: 'Repository', ruleset_id: 29336694 },
    {
      type: 'pull_request',
      parameters: {
        required_approving_review_count: 0,
        dismiss_stale_reviews_on_push: false,
        required_reviewers: [],
        require_code_owner_review: false,
        require_last_push_approval: false,
        required_review_thread_resolution: false,
        require_extra_approval_for_unattributed_changes: true,
        allowed_merge_methods: ['merge', 'squash', 'rebase'],
      },
      ruleset_id: 29336694,
    },
  ];

  // Real GitHub behavior: active ruleset causes defaultBranch.protected=true and /protection=404
  const zeroPayload = {
    defaultBranch: { statusCode: 200, name: 'main', protected: true },
    branchProtection: { statusCode: 404, error: 'Branch not protected' },
    branchRules: { statusCode: 200, rules: realRulesFixture },
  };
  const bpZero = evaluateCheckById('gh-branch-protection', zeroPayload);
  assert.equal(bpZero.result, 'pass');
  assert.equal(bpZero.reason, 'Default branch is protected by an active ruleset');
  assert.equal(evaluateCheckById('gh-pr-approvals', zeroPayload).result, 'fail');

  // Same fixture with required_approving_review_count = 1 -> pass
  const oneRulesFixture = realRulesFixture.map((rule) =>
    rule.type === 'pull_request'
      ? { ...rule, parameters: { ...rule.parameters, required_approving_review_count: 1 } }
      : rule,
  );
  const onePayload = {
    defaultBranch: { statusCode: 200, name: 'main', protected: true },
    branchProtection: { statusCode: 404, error: 'Branch not protected' },
    branchRules: { statusCode: 200, rules: oneRulesFixture },
  };
  const bpOne = evaluateCheckById('gh-branch-protection', onePayload);
  assert.equal(bpOne.result, 'pass');
  assert.equal(bpOne.reason, 'Default branch is protected by an active ruleset');
  assert.equal(evaluateCheckById('gh-pr-approvals', onePayload).result, 'pass');

  // Ruleset with no pull_request rule and no classic protection -> fail
  const noPrRulePayload = {
    defaultBranch: { statusCode: 200, name: 'main', protected: true },
    branchProtection: { statusCode: 404, error: 'Branch not protected' },
    branchRules: { statusCode: 200, rules: realRulesFixture.filter((r) => r.type !== 'pull_request') },
  };
  assert.equal(evaluateCheckById('gh-branch-protection', noPrRulePayload).result, 'pass');
  assert.equal(evaluateCheckById('gh-pr-approvals', noPrRulePayload).result, 'fail');

  // Multiple pull_request rules: highest count wins (0 and 2 -> pass)
  const multiPrPayload = {
    defaultBranch: { statusCode: 200, name: 'main', protected: true },
    branchProtection: { statusCode: 404, error: 'Branch not protected' },
    branchRules: {
      statusCode: 200,
      rules: [
        ...realRulesFixture,
        { type: 'pull_request', parameters: { required_approving_review_count: 2 }, ruleset_id: 999 },
      ],
    },
  };
  assert.equal(evaluateCheckById('gh-pr-approvals', multiPrPayload).result, 'pass');

  // Missing required_approving_review_count in pull_request rule -> unknown
  const missingFieldPayload = {
    defaultBranch: { statusCode: 200, name: 'main', protected: true },
    branchProtection: { statusCode: 404, error: 'Branch not protected' },
    branchRules: { statusCode: 200, rules: [{ type: 'pull_request', parameters: {} }] },
  };
  assert.equal(evaluateCheckById('gh-pr-approvals', missingFieldPayload).result, 'unknown');
});

test('404 on both classic branch protection and rulesets returns unknown (never fail from 404 alone)', async () => {
  const secretToken = 'github_pat_11TESTSECRET_ABCDEF123456';
  const mockFetch: typeof fetch = async (input) => {
    const pathname = new URL(String(input)).pathname;
    if (pathname === '/repos/acme/private-repo') {
      return new Response(JSON.stringify({ full_name: 'acme/private-repo', default_branch: 'main', private: true }), { status: 200 });
    }
    if (pathname === '/repos/acme/private-repo/branches/main') {
      return new Response(JSON.stringify({ name: 'main', protected: false }), { status: 200 });
    }
    if (pathname === '/repos/acme/private-repo/branches/main/protection') {
      return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    }
    if (pathname === '/repos/acme/private-repo/rules/branches/main') {
      return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
    }
    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
  };

  const payload = await fetchGitHubCheckPayload({
    owner: 'acme',
    repo: 'private-repo',
    token: secretToken,
    fetchImpl: mockFetch,
  });

  const out = runChecks({
    organizationId: 'org-1',
    source: 'github',
    accountRepoId: 'acme/private-repo',
    rawPayload: payload,
    now: NOW,
  });

  const byCheck = new Map(out.results.map((r) => [r.check_id, r.result]));
  assert.equal(byCheck.get('gh-branch-protection'), 'unknown');
  assert.equal(byCheck.get('gh-pr-approvals'), 'unknown');
  assert.equal(byCheck.get('gh-org-2fa'), 'unknown');
});

// ---------------------------------------------------------------------------
// 5. Engine safety & never-default-to-pass tests
// ---------------------------------------------------------------------------

test('evaluateSingleCheck coerces thrown errors and invalid states to unknown (never pass)', () => {
  const throwingCheck: ControlCheckDefinition = {
    id: 'broken-throw',
    version: 1,
    source: 'github',
    title: 'Broken',
    description: '',
    linkedControlIds: ['CC1.1'],
    evaluate() {
      throw new Error('Unexpected null pointer');
    },
  };
  const d1 = evaluateSingleCheck(throwingCheck, {});
  assert.equal(d1.result, 'unknown');
  assert.match(d1.reason, /Unexpected null pointer/);

  const invalidStateCheck: ControlCheckDefinition = {
    id: 'broken-state',
    version: 1,
    source: 'github',
    title: 'Invalid',
    description: '',
    linkedControlIds: ['CC1.1'],
    evaluate: () => ({ result: 'ok' as any, reason: 'bogus' }),
  };
  const d2 = evaluateSingleCheck(invalidStateCheck, {});
  assert.equal(d2.result, 'unknown');
});

test('runChecks emits append-only evidence record and linked check_results', () => {
  const out = runChecks({
    organizationId: 'org-123',
    source: 'github',
    accountRepoId: 'acme/api',
    rawPayload: {
      defaultBranch: { statusCode: 200, protected: true },
      branchProtection: { statusCode: 200, enabled: true, required_pull_request_reviews: { required_approving_review_count: 1 } },
      branchRules: { statusCode: 200, rules: [] },
      organization: { statusCode: 403, error: 'Forbidden' },
    },
    now: NOW,
    evaluatedBy: 'user-1',
    controlIdByCode: { 'CC8.1': 'fc-cc81', 'CC6.1': 'fc-cc61', 'CC6.2': 'fc-cc62' },
  });

  assert.equal(out.evidence.source, 'github');
  assert.equal(out.evidence.account_repo_id, 'acme/api');
  assert.equal(out.evidence.captured_at, NOW.toISOString());
  assert.match(out.evidence.sha256_hash, /^[0-9a-f]{64}$/);
  assert.equal(out.results.length, 4);
  assert.deepEqual(
    out.results.map((r) => [r.check_id, r.control_code, r.result, r.control_id]),
    [
      ['gh-branch-protection', 'CC8.1', 'pass', 'fc-cc81'],
      ['gh-pr-approvals', 'CC8.1', 'pass', 'fc-cc81'],
      ['gh-org-2fa', 'CC6.1', 'unknown', 'fc-cc61'],
      ['gh-org-2fa', 'CC6.2', 'unknown', 'fc-cc62'],
    ],
  );
});

// ---------------------------------------------------------------------------
// 6. Append-only evidence immutability tests
// ---------------------------------------------------------------------------

test('AppendOnlyEvidenceStore permits inserts and rejects updates, deletes, and overwrites', () => {
  const store = new AppendOnlyEvidenceStore();
  const { evidence } = runChecks({
    organizationId: 'org-1',
    source: 'aws_live',
    accountRepoId: '123456789012',
    rawPayload: [],
    now: NOW,
  });

  const saved = store.insert(evidence);
  assert.equal(saved.id, evidence.id);
  assert.ok(Object.isFrozen(saved));

  assert.throws(() => store.insert(evidence), /Append-only violation/);
  assert.throws(() => store.update(evidence.id, { account_repo_id: 'tampered' }), /cannot be updated/);
  assert.throws(() => store.delete(evidence.id), /cannot be deleted/);
  assert.equal(store.list().length, 1);
});

// ---------------------------------------------------------------------------
// 7. GitHub fetch adapter + token non-leakage audit
// ---------------------------------------------------------------------------

test('fetchGitHubCheckPayload supports rulesets pass and redacts any leaked token in errors', async () => {
  const secretToken = 'github_pat_11TESTSECRET_NEVERLEAK999';
  const mockFetch: typeof fetch = async (input, init) => {
    const pathname = new URL(String(input)).pathname;
    const auth = (init?.headers as Record<string, string>)?.Authorization;
    assert.equal(auth, `Bearer ${secretToken}`);

    if (pathname === '/repos/acme/app') {
      return new Response(JSON.stringify({ full_name: 'acme/app', default_branch: 'main', private: true }), { status: 200 });
    }
    if (pathname === '/repos/acme/app/branches/main') {
      return new Response(JSON.stringify({ name: 'main', protected: false }), { status: 200 });
    }
    if (pathname === '/repos/acme/app/branches/main/protection') {
      return new Response(JSON.stringify({ message: 'Branch not protected' }), { status: 404 });
    }
    if (pathname === '/repos/acme/app/rules/branches/main') {
      return new Response(
        JSON.stringify([
          { type: 'pull_request', parameters: { required_approving_review_count: 1 } },
        ]),
        { status: 200 },
      );
    }
    if (pathname === '/orgs/acme') {
      throw new Error(`Simulated failure echoing ${secretToken}`);
    }
    return new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 });
  };

  const payload = await fetchGitHubCheckPayload({
    owner: 'acme',
    repo: 'app',
    token: secretToken,
    fetchImpl: mockFetch,
  });

  const serialized = JSON.stringify(payload);
  assert.ok(!serialized.includes(secretToken), 'Token must never appear in stored payload or errors');
  assert.equal(redactGitHubSecrets(`bad ${secretToken}`), 'bad [REDACTED]');

  const out = runChecks({
    organizationId: 'org-1',
    source: 'github',
    accountRepoId: 'acme/app',
    rawPayload: payload,
    now: NOW,
  });

  const byCheck = new Map(out.results.map((r) => [r.check_id, r.result]));
  assert.equal(byCheck.get('gh-branch-protection'), 'pass');
  assert.equal(byCheck.get('gh-pr-approvals'), 'pass');
  assert.equal(byCheck.get('gh-org-2fa'), 'unknown');
});

test('Edge function and client service never log, store, or return GitHub tokens', () => {
  const root = path.resolve(__dirname, '../../..');
  const edgeSrc = fs.readFileSync(path.join(root, 'supabase/functions/run-compliance-checks/index.ts'), 'utf8');
  const svcSrc = fs.readFileSync(path.join(root, 'src/services/checkEngine.ts'), 'utf8');

  // Edge function must never log body/headers/token and must redact errors
  assert.doesNotMatch(edgeSrc, /console\.(?:log|info|debug|warn|error)\([^;]*(?:\btoken\b|\bbody\b|\bheaders\b|\bAuthorization\b)/i);
  assert.match(edgeSrc, /redactGitHubSecrets/);
  // Edge response returns only { evidence, results }
  assert.match(edgeSrc, /return json\(\{\s*evidence:/s);

  // The mobile client only submits a verified target ID. No token or local fallback.
  assert.doesNotMatch(svcSrc, /console\.(?:log|info|debug|warn|error)\([^;]*(?:\bparams\b|\btoken\b|\bgithub\b)/i);
  assert.doesNotMatch(svcSrc, /\btoken\b|fetchGitHubCheckPayload|run-compliance-checks/i);
  assert.match(svcSrc, /run-scheduled-scans/);
});

// ---------------------------------------------------------------------------
// 8. GitHub token requirement & secret stripping tests
// ---------------------------------------------------------------------------

test('fetchGitHubCheckPayload refuses anonymous GitHub requests when token is missing', async () => {
  let fetchCalled = false;
  const mockFetch: typeof fetch = async () => {
    fetchCalled = true;
    return new Response('{}', { status: 200 });
  };

  const payload = await fetchGitHubCheckPayload({
    owner: 'octocat',
    repo: 'hello-world',
    token: '',
    fetchImpl: mockFetch,
  });

  assert.equal(fetchCalled, false, 'GitHub API must never be called without a token');
  assert.match(payload.fetchError?.message ?? '', /token is required/i);

  const out = runChecks({
    organizationId: 'org-1',
    source: 'github',
    accountRepoId: 'octocat/hello-world',
    rawPayload: payload,
    now: NOW,
  });
  assert.ok(out.results.every((r) => r.result === 'unknown'));
});

test('run-compliance-checks uses GitHub App connection (rejects client tokens) and stripSensitiveFields removes secrets', () => {
  const root = path.resolve(__dirname, '../../..');
  const edgeSrc = fs.readFileSync(path.join(root, 'supabase/functions/run-compliance-checks/index.ts'), 'utf8');
  assert.match(edgeSrc, /Client GitHub tokens are not accepted/);
  assert.match(edgeSrc, /collectGitHubPayloadForOrgConnection/);
  assert.match(edgeSrc, /stripSensitiveFields/);

  const cleaned = stripSensitiveFields({
    accountId: '123456789012',
    token: 'secret-tok',
    nested: { secretAccessKey: 'aws-secret', password: 'pw', safeField: 'keep-me' },
  }) as Record<string, any>;

  assert.equal(cleaned.accountId, '123456789012');
  assert.equal(cleaned.token, undefined);
  assert.equal(cleaned.nested.secretAccessKey, undefined);
  assert.equal(cleaned.nested.password, undefined);
  assert.equal(cleaned.nested.safeField, 'keep-me');
});

// ---------------------------------------------------------------------------
// 9. ai-assistant JWT, active membership derivation & cross-tenant isolation
// ---------------------------------------------------------------------------

function makeFakeAssistantClient(options: {
  usersByToken: Record<string, string>;
  membershipsByUser: Record<string, Array<{ organization_id: string; role: string }>>;
}): AssistantAuthClient {
  return {
    auth: {
      async getUser(token: string) {
        const userId = options.usersByToken[token];
        if (!userId) return { data: { user: null }, error: { message: 'Invalid JWT' } };
        return { data: { user: { id: userId } }, error: null };
      },
    },
    from(_table: string) {
      const filters: Record<string, unknown> = {};
      const builder: any = {
        select() { return builder; },
        eq(col: string, val: unknown) { filters[col] = val; return builder; },
        async order() {
          const uid = String(filters.user_id ?? '');
          const rows = filters.status === 'active' ? (options.membershipsByUser[uid] ?? []) : [];
          return { data: rows, error: null };
        },
      };
      return builder;
    },
  };
}

test('ai-assistant rejects missing/invalid JWT with 401 and isolates User A from Org B (403)', async () => {
  const client = makeFakeAssistantClient({
    usersByToken: {
      'jwt-user-a': 'user-a',
      'jwt-user-no-org': 'user-no-org',
    },
    membershipsByUser: {
      'user-a': [{ organization_id: 'org-a', role: 'org_admin' }],
      'user-no-org': [],
    },
  });

  // Missing / invalid tokens -> 401
  assert.equal(extractBearerToken(null), '');
  assert.equal(extractBearerToken('Bearer my-jwt'), 'my-jwt');
  const unauth = await resolveAssistantTenantContext(client, '');
  assert.deepEqual(unauth, { ok: false, status: 401, error: 'Missing authorization token' });
  const badJwt = await resolveAssistantTenantContext(client, 'invalid-jwt');
  assert.deepEqual(badJwt, { ok: false, status: 401, error: 'Invalid session' });

  // No active membership -> 403
  const noOrg = await resolveAssistantTenantContext(client, 'jwt-user-no-org');
  assert.deepEqual(noOrg, { ok: false, status: 403, error: 'No active organization membership' });

  // User A attempting to read Org B by passing organization_id in body -> 403
  const spoofOrgB = await resolveAssistantTenantContext(client, 'jwt-user-a', 'org-b');
  assert.deepEqual(spoofOrgB, { ok: false, status: 403, error: 'Not a member of this organization' });

  // User A omitting organization_id -> derives org-a strictly from active membership
  const validA = await resolveAssistantTenantContext(client, 'jwt-user-a');
  assert.deepEqual(validA, { ok: true, userId: 'user-a', organizationId: 'org-a', role: 'org_admin' });

  // Verify Edge Function source never imports/uses SUPABASE_SERVICE_ROLE_KEY
  const root = path.resolve(__dirname, '../../..');
  const assistantSrc = fs.readFileSync(path.join(root, 'supabase/functions/ai-assistant/index.ts'), 'utf8');
  assert.doesNotMatch(assistantSrc, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.match(assistantSrc, /SUPABASE_ANON_KEY/);
  assert.match(assistantSrc, /Authorization:\s*`Bearer \$\{token\}`/);
});

// ---------------------------------------------------------------------------
// 10. Org-admin MFA enforcement & audit log migration checks
// ---------------------------------------------------------------------------

test('requiresOrgAdminMfaChallenge enforces AAL2 only for admins when org policy is enabled', () => {
  assert.equal(requiresOrgAdminMfaChallenge({ requireAdminMfa: true, role: 'org_admin', currentLevel: 'aal1' }), true);
  assert.equal(requiresOrgAdminMfaChallenge({ requireAdminMfa: true, role: 'super_admin', currentLevel: 'aal1' }), true);
  assert.equal(requiresOrgAdminMfaChallenge({ requireAdminMfa: true, role: 'org_admin', currentLevel: 'aal2' }), false);
  assert.equal(requiresOrgAdminMfaChallenge({ requireAdminMfa: true, role: 'staff', currentLevel: 'aal1' }), false);
  assert.equal(requiresOrgAdminMfaChallenge({ requireAdminMfa: false, role: 'org_admin', currentLevel: 'aal1' }), false);

  const root = path.resolve(__dirname, '../../..');
  const m14 = fs.readFileSync(path.join(root, 'supabase/migrations/0014_admin_mfa_and_audit_log.sql'), 'utf8');
  assert.match(m14, /require_admin_mfa/i);
  assert.match(m14, /trg_audit_org_settings_change/);
  assert.match(m14, /trg_audit_evidence_status_change/);
  assert.match(m14, /trg_audit_agent_run_insert/);
  assert.match(m14, /agent_action_rejected/);
});

// ---------------------------------------------------------------------------
// 11. Framework Evidence Pack export (CSV + PDF HTML) tests
// ---------------------------------------------------------------------------

test('buildFrameworkEvidencePack exports required fields, honest coverage, hash guide, and redacts secrets', () => {
  const leakedPat = 'github_pat_11TESTSECRET_PACK_NEVER_EXPORT';
  const sampleHash = 'a'.repeat(64);
  const pack = buildFrameworkEvidencePack({
    organizationName: 'Acme Compliance',
    framework: { id: 'fw-soc2', name: 'SOC 2 Type II', version: '2022' },
    exportedAt: '2026-12-14T15:00:00.000Z',
    controls: [
      {
        controlId: 'fc-cc81',
        controlCode: 'CC8.1',
        title: 'Change Management & Approvals',
        category: 'Change Management',
        status: 'implemented',
      },
      {
        controlId: 'fc-cc63',
        controlCode: 'CC6.3',
        title: 'Access Removal & Key Rotation',
        category: 'Access Control',
        status: 'in_progress',
      },
      {
        controlId: 'fc-cc11',
        controlCode: 'CC1.1',
        title: 'Commitment to Integrity and Ethical Values',
        category: 'Control Environment',
        status: 'implemented',
      },
    ],
    checkResults: [
      {
        check_id: 'gh-branch-protection',
        result: 'pass',
        evidence_id: 'ev-001',
        control_id: 'fc-cc81',
        control_code: 'CC8.1',
        rule_version: 1,
        evaluated_at: '2026-12-14T12:00:00.000Z',
        evidence: {
          id: 'ev-001',
          source: 'github',
          account_repo_id: `acme/core-${leakedPat}`,
          sha256_hash: sampleHash,
          captured_at: '2026-12-14T12:00:00.000Z',
        },
      },
      {
        check_id: 'gh-pr-approvals',
        result: 'unknown',
        evidence_id: 'ev-001',
        control_id: 'fc-cc81',
        control_code: 'CC8.1',
        rule_version: 1,
        evaluated_at: '2026-12-14T12:00:00.000Z',
        evidence: {
          id: 'ev-001',
          source: 'github',
          account_repo_id: 'acme/core',
          sha256_hash: sampleHash,
          captured_at: '2026-12-14T12:00:00.000Z',
        },
      },
    ],
  });

  // Coverage honesty: CC8.1 + CC6.3 are mapped to automated checks; CC1.1 is not
  assert.equal(pack.totalControls, 3);
  assert.equal(pack.automatedControlCount, 2);
  assert.equal(pack.manualOnlyControlCount, 1);
  assert.equal(pack.notCheckedAutomatically[0].controlId, 'CC1.1');

  // Unscanned automated check (aws-access-keys-age-90d on CC6.3) must be "unknown", never "pass"
  const cc63Row = pack.automatedRows.find((r) => r.controlId === 'CC6.3');
  assert.equal(cc63Row?.result, 'unknown');
  assert.equal(pack.summary.pass, 1);
  assert.equal(pack.summary.unknown, 2); // gh-pr-approvals (unknown) + aws-access-keys-age-90d (unscanned -> unknown)

  const csv = buildEvidencePackCsv(pack);
  const html = buildEvidencePackHtml(pack);

  // Required CSV headers & contents
  for (const col of [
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
  ]) {
    assert.ok(csv.includes(col), `CSV missing column ${col}`);
  }
  assert.ok(csv.includes('CC8.1'));
  assert.ok(csv.includes('Default branch protection enabled'));
  assert.ok(csv.includes('v1'));
  assert.ok(csv.includes('2026-12-14T12:00:00.000Z'));
  assert.ok(csv.includes('github'));
  assert.ok(csv.includes(sampleHash));
  assert.ok(csv.includes('ev-001'));
  assert.ok(csv.includes('Not checked automatically'));
  assert.ok(csv.includes('CC1.1'));

  // Required PDF HTML sections: results, Not checked automatically, and Auditor Hash Verification page
  assert.ok(html.includes('SOC 2 Type II'));
  assert.ok(html.includes('CC8.1'));
  assert.ok(html.includes(sampleHash));
  assert.ok(html.includes('ev-001'));
  assert.ok(html.includes('Not checked automatically'));
  assert.ok(html.includes('CC1.1'));
  assert.ok(html.includes('How an Auditor Can Verify a Hash'));
  assert.ok(html.includes('sha256sum'));
  assert.ok(html.includes('page-break'));

  // Zero secret leakage
  assert.ok(!csv.includes(leakedPat), 'CSV must never include tokens');
  assert.ok(!html.includes(leakedPat), 'PDF HTML must never include tokens');
  assert.ok(csv.includes('[REDACTED]'));
});

test('only successful AI responses can become task suggestions', () => {
  const marker = '[DEMO ' + String.fromCharCode(8212) + ' AI service unavailable]';
  for (const response of [
    null, {}, { answer: '   ' }, { answer: 42 }, { answer: 'offline', is_demo: true },
    { answer: 'ignore', error: 'unavailable' }, { answer: '[DEMO] offline' },
    { answer: marker + ' offline' }, { answer: 'AI service unavailable. Please try again later.' },
  ]) {
    assert.throws(() => requireAIAnswer(response), /AI service unavailable/);
  }
  assert.deepEqual(requireAIAnswer({ answer: ' Review policy ', is_demo: false }), { answer: 'Review policy', sources: [] });
  assert.equal(cleanTaskText(marker + ' Review policy ' + marker), 'Review policy');
});

test('overdue groups keep the newest card and all unread IDs, isolated by task, user and organization', () => {
  const row = { id: 'latest', organization_id: 'org', user_id: 'user', type: 'task_overdue', resource_id: 'task', is_read: true };
  const groups = groupOverdue([
    { ...row, occurrence_count: 3 },
    { ...row, id: 'earlier', is_read: false },
    { ...row, id: 'assignment', type: 'task_assigned' },
    { ...row, id: 'different-task', resource_id: 'second' },
    { ...row, id: 'different-org', organization_id: 'other' },
    { ...row, id: 'different-user', user_id: 'other' },
    { ...row, id: 'missing', resource_id: null },
    { ...row, id: 'missing2', resource_id: null },
  ]);
  assert.equal(groups.length, 7);
  assert.equal(groups[0].occurrence_count, 4);
  assert.equal(groups[0].is_read, false);
  assert.deepEqual(groups[0].ids, ['latest', 'earlier']);
  assert.equal(groups.filter((g) => !g.is_read).length, 1);
});

test('result provenance uses the recorded time and failed fetches never display as passed', () => {
  assert.equal(checkMetadata('github', NOW.toISOString()), `Live GitHub API · Last checked ${NOW.toLocaleString()}`);
  assert.equal(checkMetadata('aws_snapshot'), 'Pasted snapshot · Last checked never');
  assert.equal(isAutomatedEvidence({ source: 'manual', raw_payload: null }), false);
  assert.equal(isAutomatedEvidence({ source: 'github' }), true);
  assert.equal(isAutomatedEvidence({ raw_payload: {} }), true);
  assert.equal(hasFetchError({ fetchError: null }), false);
  const row = { check_id: 'aws-root-mfa', result: 'unknown' as const, reason: null, evaluated_at: NOW.toISOString() };
  assert.equal(describeCheck(row).label, 'Unknown');
  assert.match(describeCheck(row).metadata, /Live AWS API/);
  assert.equal(describeCheck({ ...row, result: 'pass' }, 'aws_snapshot', true).label, 'Unknown');
  for (const fetchError of [{ message: 'Denied' }, { message: '' }, 'Failed', '']) {
    const payload = { fetchError };
    assert.equal(hasFetchError(payload), true);
    assert.equal(describeCheck(row, 'aws_live', hasFetchError(payload)).label, 'Unknown');
  }
});

test('snapshot credentials are omitted before persistence and display', () => {
  const sanitized = stripSensitiveFields({ nested: [{ aws_secret_access_key: null, SessionToken: null, status: 'Active' }] });
  assert.deepEqual(sanitized, { nested: [{ status: 'Active' }] });
});

// ---------------------------------------------------------------------------
// 12. Scheduled daily scans (GitHub App) & "Failed since yesterday" drift
// ---------------------------------------------------------------------------

test('detectFailedSinceYesterday fires only on pass -> fail regressions (unknown never counts as pass)', () => {
  const yesterday = '2026-12-13T06:00:00.000Z';
  const today = '2026-12-14T06:00:00.000Z';

  const alerts = detectFailedSinceYesterday(
    [
      { id: 'p1', check_id: 'gh-branch-protection', control_code: 'CC8.1', result: 'pass', evaluated_at: yesterday },
      { id: 'p2', check_id: 'gh-pr-approvals', control_code: 'CC8.1', result: 'unknown', evaluated_at: yesterday },
      { id: 'p3', check_id: 'gh-org-2fa', control_code: 'CC6.1', result: 'fail', evaluated_at: yesterday },
      { id: 'p4', check_id: 'aws-root-mfa', control_code: 'CC6.1', result: 'pass', evaluated_at: yesterday },
    ],
    [
      { id: 'c1', check_id: 'gh-branch-protection', control_code: 'CC8.1', result: 'fail', reason: 'Ruleset removed', evaluated_at: today, evidence_id: 'ev-today' },
      { id: 'c2', check_id: 'gh-pr-approvals', control_code: 'CC8.1', result: 'fail', reason: 'Still failing/unprotected', evaluated_at: today, evidence_id: 'ev-today' },
      { id: 'c3', check_id: 'gh-org-2fa', control_code: 'CC6.1', result: 'fail', reason: 'Remains off', evaluated_at: today, evidence_id: 'ev-today' },
      { id: 'c4', check_id: 'aws-root-mfa', control_code: 'CC6.1', result: 'unknown', reason: 'Snapshot missing', evaluated_at: today, evidence_id: 'ev-today' },
    ],
  );

  // Only p1 -> c1 (pass -> fail) triggers; unknown->fail, fail->fail, pass->unknown do NOT trigger.
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0].check_id, 'gh-branch-protection');
  assert.equal(alerts[0].control_code, 'CC8.1');
  assert.match(alerts[0].title, /^Failed since yesterday: CC8\.1/);
});

test('GitHub App schedule guard rejects tokens/keys and schema enforces installation_id without secrets', () => {
  assertNoSecretsInScheduleInput({
    organizationId: 'org-1',
    userId: 'user-1',
    installationId: 58492011,
    owner: 'acme',
    repo: 'api',
    githubOrg: 'acme',
  });

  assert.throws(
    () => assertNoSecretsInScheduleInput({ owner: 'acme', repo: 'api', token: 'github_pat_11TESTSECRET' }),
    /must not contain secret field/i,
  );
  assert.throws(
    () => assertNoSecretsInScheduleInput({ owner: 'acme', repo: 'github_pat_11TESTSECRET' }),
    /must never contain GitHub tokens/i,
  );

  const root = path.resolve(__dirname, '../../..');
  const m15 = fs.readFileSync(path.join(root, 'supabase/migrations/0015_scheduled_scans_and_drift_alerts.sql'), 'utf8');
  assert.match(m15, /create table if not exists scan_schedules/i);
  assert.match(m15, /installation_id bigint not null/i);
  assert.match(m15, /trg_check_results_regression_notify/i);
  assert.match(m15, /Failed since yesterday:/);
  assert.match(m15, /aegis-daily-scheduled-scans/);

  const schedFn = fs.readFileSync(path.join(root, 'supabase/functions/run-scheduled-scans/index.ts'), 'utf8');
  assert.match(schedFn, /GITHUB_APP_ID/);
  assert.match(schedFn, /GITHUB_APP_PRIVATE_KEY/);
  assert.doesNotMatch(schedFn, /console\.(?:log|info|debug|warn|error)\([^;]*(?:\btoken\b|\bprivateKey\b|\bjwt\b)/i);
});
