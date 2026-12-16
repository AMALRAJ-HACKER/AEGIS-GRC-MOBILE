#!/usr/bin/env node
/**
 * Staging cross-tenant isolation & live scan verification for uyfzdczotlsggptqljzl.
 * Never targets production.
 *
 * Required env:
 *   STAGING_SUPABASE_ANON_KEY=...
 *   STAGING_SUPABASE_SERVICE_ROLE_KEY=...
 * Optional env:
 *   GH_TEST_TOKEN=... (transient token for private repo live scan)
 */

import assert from 'node:assert/strict';

const STAGING_REF = 'uyfzdczotlsggptqljzl';
const BASE_URL = `https://${STAGING_REF}.supabase.co`;
const ANON_KEY = process.env.STAGING_SUPABASE_ANON_KEY || '';
const SERVICE_KEY = process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
const GH_TOKEN = process.env.GH_TEST_TOKEN || '';

if (!ANON_KEY || !SERVICE_KEY) {
  console.error('Set STAGING_SUPABASE_ANON_KEY and STAGING_SUPABASE_SERVICE_ROLE_KEY to run staging isolation verification.');
  process.exit(1);
}

async function req(path, { method = 'GET', token = ANON_KEY, apiKey = ANON_KEY, body, headers = {} } = {}) {
  const res = await fetch(`${BASE_URL}${path}`, {
    method,
    headers: {
      apikey: apiKey,
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { json = text; }
  return { status: res.status, ok: res.ok, data: json };
}

async function main() {
  const suffix = Date.now();
  const emailA = `aegis.user.a.${suffix}@example.com`;
  const emailB = `aegis.user.b.${suffix}@example.com`;
  const password = `AegisTest!${suffix}`;

  // 1. Create User A and User B via Auth Admin API (staging only)
  const uA = await req('/auth/v1/admin/users', {
    method: 'POST',
    token: SERVICE_KEY,
    apiKey: SERVICE_KEY,
    body: { email: emailA, password, email_confirm: true, user_metadata: { full_name: 'Tenant A User' } },
  });
  const uB = await req('/auth/v1/admin/users', {
    method: 'POST',
    token: SERVICE_KEY,
    apiKey: SERVICE_KEY,
    body: { email: emailB, password, email_confirm: true, user_metadata: { full_name: 'Tenant B User' } },
  });
  if (!uA.ok || !uB.ok) throw new Error(`Failed creating test users: ${JSON.stringify({ uA, uB })}`);

  const loginA = await req('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: emailA, password } });
  const loginB = await req('/auth/v1/token?grant_type=password', { method: 'POST', body: { email: emailB, password } });
  const jwtA = loginA.data.access_token;
  const jwtB = loginB.data.access_token;

  // 2. Create Org A (owned by User A) and Org B (owned by User B)
  const orgA = await req('/rest/v1/organizations', {
    method: 'POST',
    token: SERVICE_KEY,
    apiKey: SERVICE_KEY,
    headers: { Prefer: 'return=representation' },
    body: { name: `Org A ${suffix}`, created_by: uA.data.id },
  });
  const orgB = await req('/rest/v1/organizations', {
    method: 'POST',
    token: SERVICE_KEY,
    apiKey: SERVICE_KEY,
    headers: { Prefer: 'return=representation' },
    body: { name: `Org B ${suffix}`, created_by: uB.data.id },
  });
  const orgAId = orgA.data[0].id;
  const orgBId = orgB.data[0].id;

  await req('/rest/v1/organization_memberships', {
    method: 'POST',
    token: SERVICE_KEY,
    apiKey: SERVICE_KEY,
    body: [
      { organization_id: orgAId, user_id: uA.data.id, role: 'org_admin', status: 'active' },
      { organization_id: orgBId, user_id: uB.data.id, role: 'org_admin', status: 'active' },
    ],
  });

  // 3. Seed Org B controls assessment + run compliance check for Org B as User B
  const soc2Ctrl = await req('/rest/v1/framework_controls?select=id,control_id&control_id=eq.CC8.1&limit=1', {
    token: jwtB,
  });
  await req('/rest/v1/compliance_assessments', {
    method: 'POST',
    token: jwtB,
    body: { organization_id: orgBId, control_id: soc2Ctrl.data[0].id, status: 'in_progress' },
  });

  // Reuse scheduled GitHub results as isolation fixtures. Never insert fake AWS evidence.
  const createSchedB = await req('/rest/v1/scan_schedules', {
    method: 'POST',
    token: jwtB,
    headers: { Prefer: 'return=representation' },
    body: {
      organization_id: orgBId,
      provider: 'github_app',
      installation_id: 99999999,
      owner: 'AMALRAJ-HACKER',
      repo: 'aegis-test-private-repo',
      github_org: 'AMALRAJ-HACKER',
    },
  });
  assert.equal(createSchedB.status, 201, `Org B schedule create failed: ${JSON.stringify(createSchedB.data)}`);
  const schedBId = createSchedB.data[0].id;

  const [readSchedAByB, invokeSchedBByA, runSchedB] = await Promise.all([
    req(`/rest/v1/scan_schedules?organization_id=eq.${orgBId}&select=*`, { token: jwtA }),
    req('/functions/v1/run-scheduled-scans', {
      method: 'POST',
      token: jwtA,
      body: { schedule_id: schedBId, force: true },
    }),
    req('/functions/v1/run-scheduled-scans', {
      method: 'POST',
      token: jwtB,
      body: { schedule_id: schedBId, force: true },
    }),
  ]);
  assert.equal(readSchedAByB.status, 200);
  assert.equal(readSchedAByB.data.length, 0, 'User A must see 0 scan_schedules from Org B');
  assert.equal(invokeSchedBByA.status, 403, `User A must receive 403 when triggering Org B schedule, got ${invokeSchedBByA.status}`);
  assert.equal(runSchedB.status, 200, `User B scheduled scan failed: ${JSON.stringify(runSchedB.data)}`);
  // Without GitHub App secrets configured on staging, checks cleanly return "unknown" (never "pass")
  assert.equal(runSchedB.data?.summaries?.[0]?.status, 'unknown');

  const expectedOrgBCount = GH_TOKEN ? 8 : 4;
  if (GH_TOKEN) {
    const scanB = await req('/functions/v1/run-compliance-checks', {
      method: 'POST', token: jwtB,
      body: {
        organization_id: orgBId, source: 'github',
        github: { owner: 'AMALRAJ-HACKER', repo: 'aegis-test-private-repo', token: GH_TOKEN },
      },
    });
    assert.equal(scanB.status, 200, 'Org B GitHub scan failed');
  }
  const legacy = await req('/functions/v1/run-compliance-checks', {
    method: 'POST', token: jwtB,
    body: { organization_id: orgBId, source: 'aws_snapshot', aws_snapshot: {} },
  });
  assert.equal(legacy.status, 400, 'Legacy AWS writes must be rejected');
  const forbiddenSetup = await req('/functions/v1/aws-audit', {
    method: 'POST', token: jwtA, body: { organization_id: orgBId, action: 'setup' },
  });
  assert.equal(forbiddenSetup.status, 403, 'Cross-organization AWS setup must be denied');

  // 4. Prove bidirectional isolation:
  //    - User A cannot read User B's check_results, evidence, or compliance_assessments,
  //      and cannot invoke run-compliance-checks for Org B.
  //    - User B CAN read Org B's check_results and MUST get expectedOrgBCount rows.
  const [
    readCheckResultsA,
    readEvidenceA,
    readAssessmentsA,
    invokeEdgeBbyA,
    readCheckResultsB,
  ] = await Promise.all([
    req(`/rest/v1/check_results?organization_id=eq.${orgBId}&select=*`, { token: jwtA }),
    req(`/rest/v1/evidence?organization_id=eq.${orgBId}&select=*`, { token: jwtA }),
    req(`/rest/v1/compliance_assessments?organization_id=eq.${orgBId}&select=*`, { token: jwtA }),
    req('/functions/v1/run-compliance-checks', {
      method: 'POST',
      token: jwtA,
      body: {
        organization_id: orgBId,
        source: 'github',
        github: { owner: 'AMALRAJ-HACKER', repo: 'aegis-test-private-repo', token: 'dummy-for-authz-check' },
      },
    }),
    req(`/rest/v1/check_results?organization_id=eq.${orgBId}&select=*`, { token: jwtB }),
  ]);

  assert.equal(readCheckResultsA.status, 200);
  assert.equal(readCheckResultsA.data.length, 0, 'User A must see 0 check_results from Org B');
  assert.equal(readEvidenceA.status, 200);
  assert.equal(readEvidenceA.data.length, 0, 'User A must see 0 evidence rows from Org B');
  assert.equal(readAssessmentsA.status, 200);
  assert.equal(readAssessmentsA.data.length, 0, 'User A must see 0 compliance_assessments from Org B');
  assert.equal(invokeEdgeBbyA.status, 403, 'User A must receive HTTP 403 when invoking run-compliance-checks for Org B');

  assert.equal(readCheckResultsB.status, 200);
  assert.equal(
    readCheckResultsB.data.length,
    expectedOrgBCount,
    `User B must read exactly ${expectedOrgBCount} check_results rows from Org B, got ${readCheckResultsB.data.length}`,
  );

  // 5. Attempt GitHub scan with a client PAT (must reject 400) AND without an active GitHub App connection (must return unknown, never pass)
  const [scanWithPat, scanWithoutConn] = await Promise.all([
    req('/functions/v1/run-compliance-checks', {
      method: 'POST',
      token: jwtA,
      body: {
        organization_id: orgAId,
        source: 'github',
        github: { owner: 'AMALRAJ-HACKER', repo: 'aegis-test-private-repo', token: 'ghp_dummy_rejected' },
      },
    }),
    req('/functions/v1/run-compliance-checks', {
      method: 'POST',
      token: jwtA,
      body: {
        organization_id: orgAId,
        source: 'github',
        github: { owner: 'AMALRAJ-HACKER', repo: 'aegis-test-private-repo' },
      },
    }),
  ]);
  assert.equal(scanWithPat.status, 400, `Client-supplied PAT must reject with 400, got ${scanWithPat.status}`);
  assert.equal(scanWithoutConn.status, 200, `Unconnected GitHub App scan must record unknown cleanly, got ${scanWithoutConn.status}`);
  assert.ok(Array.isArray(scanWithoutConn.data?.results) && scanWithoutConn.data.results.every((r) => r.result === 'unknown'));

  // 6. Verify ai-assistant JWT auth, active-membership derivation, and cross-tenant isolation
  const [aiNoAuth, aiSpoofOrgB, aiValidA] = await Promise.all([
    req('/functions/v1/ai-assistant', {
      method: 'POST',
      token: ANON_KEY,
      body: { query: 'List open risks' },
    }),
    req('/functions/v1/ai-assistant', {
      method: 'POST',
      token: jwtA,
      body: { query: 'List open risks', organization_id: orgBId },
    }),
    req('/functions/v1/ai-assistant', {
      method: 'POST',
      token: jwtA,
      body: { query: 'Summarize my workspace posture' },
    }),
  ]);
  assert.equal(aiNoAuth.status, 401, `ai-assistant without user JWT must return 401, got ${aiNoAuth.status}`);
  assert.equal(aiSpoofOrgB.status, 403, `ai-assistant when User A requests Org B must return 403, got ${aiSpoofOrgB.status}`);
  assert.equal(aiValidA.status, 200, `ai-assistant for User A must succeed (200), got ${aiValidA.status}: ${JSON.stringify(aiValidA.data)}`);

  // 7. Verify audit log (activity_logs) records scans, approvals, and setting changes
  const toggleMfaRes = await req(`/rest/v1/organizations?id=eq.${orgAId}`, {
    method: 'PATCH',
    token: jwtA,
    headers: { Prefer: 'return=representation' },
    body: { require_admin_mfa: true },
  });
  assert.equal(toggleMfaRes.status, 200, `Org admin setting update failed: ${JSON.stringify(toggleMfaRes.data)}`);

  const manualEv = await req('/rest/v1/evidence', {
    method: 'POST',
    token: jwtA,
    headers: { Prefer: 'return=representation' },
    body: {
      organization_id: orgAId,
      title: 'Policy PDF for approval audit check',
      type: 'pdf',
      owner_id: uA.data.id,
      file_path: `${orgAId}/policy.pdf`,
      status: 'pending',
      source: 'manual',
    },
  });
  assert.equal(manualEv.status, 201, `Manual evidence insert failed: ${JSON.stringify(manualEv.data)}`);
  const approveEv = await req(`/rest/v1/evidence?id=eq.${manualEv.data[0].id}`, {
    method: 'PATCH',
    token: jwtA,
    headers: { Prefer: 'return=representation' },
    body: { status: 'approved' },
  });
  assert.equal(approveEv.status, 200, `Manual evidence approval failed: ${JSON.stringify(approveEv.data)}`);

  const [auditLogsA, auditLogsB] = await Promise.all([
    req(`/rest/v1/activity_logs?organization_id=eq.${orgAId}&select=action,resource_type`, { token: jwtA }),
    req(`/rest/v1/activity_logs?organization_id=eq.${orgBId}&select=action,resource_type`, { token: jwtB }),
  ]);
  assert.equal(auditLogsA.status, 200);
  assert.ok(auditLogsA.data.some((l) => l.action === 'org_mfa_policy_updated'), 'activity_logs must record MFA setting change');
  assert.ok(auditLogsA.data.some((l) => l.action === 'evidence_approved'), 'activity_logs must record evidence approval');
  assert.ok(auditLogsB.data.some((l) => l.action === 'compliance_check_run'), 'activity_logs must record compliance scan');

  // 8. Verify github_connections & github_connect_states RLS, github-connect authz, and github-webhook 401
  const [
    ghStatusA,
    ghCrossOrgStart,
    ghClientWriteConn,
    ghReadStates,
    ghWebhookUnsigned,
    ghWebhookBadSig,
  ] = await Promise.all([
    req('/functions/v1/github-connect', { method: 'POST', token: jwtA, body: { organization_id: orgAId, action: 'status' } }),
    req('/functions/v1/github-connect', { method: 'POST', token: jwtA, body: { organization_id: orgBId, action: 'start' } }),
    req('/rest/v1/github_connections', {
      method: 'POST',
      token: jwtA,
      body: { organization_id: orgAId, installation_id: 999999, account_login: 'spoof', account_type: 'User', connected_by: uA.data.id },
    }),
    req('/rest/v1/github_connect_states?select=*', { token: jwtA }),
    req('/functions/v1/github-webhook', { method: 'POST', body: { action: 'ping' } }),
    req('/functions/v1/github-webhook', {
      method: 'POST',
      headers: { 'X-Hub-Signature-256': 'sha256=' + '0'.repeat(64), 'X-GitHub-Event': 'ping' },
      body: { action: 'ping' },
    }),
  ]);
  assert.equal(ghStatusA.status, 200, `github-connect status failed: ${JSON.stringify(ghStatusA.data)}`);
  assert.ok(Array.isArray(ghStatusA.data?.missing), 'github-connect status must return missing secret names array');
  assert.equal(ghCrossOrgStart.status, 403, `User A start on Org B must return 403, got ${ghCrossOrgStart.status}`);
  assert.ok([401, 403].includes(ghClientWriteConn.status), `Client insert to github_connections must fail, got ${ghClientWriteConn.status}`);
  assert.ok([401, 403].includes(ghReadStates.status), `Client read of github_connect_states must fail, got ${ghReadStates.status}`);
  assert.equal(ghWebhookUnsigned.status, 401, `Unsigned github-webhook must return 401, got ${ghWebhookUnsigned.status}`);
  assert.equal(ghWebhookBadSig.status, 401, `Invalid-sig github-webhook must return 401, got ${ghWebhookBadSig.status}`);

  console.log('| Test | Actor | Target | HTTP Status | Result |');
  console.log('|---|---|---|---|---|');
  console.log(`| AWS setup | User A | Org B | ${forbiddenSetup.status} | Denied |`);
  console.log(`| Read Org B check_results | User A | Org B | ${readCheckResultsA.status} | ${readCheckResultsA.data.length} rows (blocked by RLS) |`);
  console.log(`| Read Org B evidence | User A | Org B | ${readEvidenceA.status} | ${readEvidenceA.data.length} rows (blocked by RLS) |`);
  console.log(`| Read Org B controls (compliance_assessments) | User A | Org B | ${readAssessmentsA.status} | ${readAssessmentsA.data.length} rows (blocked by RLS) |`);
  console.log(`| Invoke run-compliance-checks for Org B | User A | Org B | ${invokeEdgeBbyA.status} | ${JSON.stringify(invokeEdgeBbyA.data)} |`);
  console.log(`| Read Org B check_results | User B | Org B | ${readCheckResultsB.status} | ${readCheckResultsB.data.length} rows (asserted === ${expectedOrgBCount}) |`);
  console.log(`| GitHub scan w/ PAT / w/o App | User A | Org A | ${scanWithPat.status} / ${scanWithoutConn.status} | PAT rejected 400 / unconnected unknown |`);
  console.log(`| github-connect status / cross-org start | User A | Org A / B | ${ghStatusA.status} / ${ghCrossOrgStart.status} | Missing=[${ghStatusA.data.missing.join(', ')}] / 403 Denied |`);
  console.log(`| github-webhook unsigned / bad sig | Anon | Staging | ${ghWebhookUnsigned.status} / ${ghWebhookBadSig.status} | Rejected 401 |`);
  console.log(`| ai-assistant (no user JWT) | Anon | — | ${aiNoAuth.status} | ${JSON.stringify(aiNoAuth.data)} |`);
  console.log(`| ai-assistant (User A spoofing Org B) | User A | Org B | ${aiSpoofOrgB.status} | ${JSON.stringify(aiSpoofOrgB.data)} |`);
  console.log(`| ai-assistant (User A derived org) | User A | Org A | ${aiValidA.status} | Scoped to Org A |`);
  console.log(`| Audit logs (setting change, approval & scan) | User A / B | Org A / B | 200 | Logged org_mfa_policy_updated, evidence_approved & compliance_check_run |`);
  console.log(`| Read/Trigger Org B scan_schedules | User A | Org B | ${readSchedAByB.status} / ${invokeSchedBByA.status} | 0 rows / 403 Forbidden |`);
  console.log(`| Scheduled scan | User B | Org B | ${runSchedB.status} | Scheduled unknown verified |`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
