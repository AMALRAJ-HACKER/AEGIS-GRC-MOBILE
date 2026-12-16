#!/usr/bin/env node
/**
 * Post-deploy smoke test for compliance check engine & manual evidence uploads.
 * Reads ALL URLs, keys, and credentials exclusively from environment variables.
 *
 * Required env:
 *   SUPABASE_URL=...
 *   SUPABASE_ANON_KEY=...
 *   TEST_USER_EMAIL=...
 *   TEST_USER_PASSWORD=...
 *   TEST_ORG_ID=...
 * Optional env:
 *   GH_OWNER=...      (defaults to 'octocat')
 *   GH_REPO=...       (defaults to 'Hello-World')
 *   GH_TOKEN=...      (optional transient GitHub PAT; never stored or logged)
 */

import assert from 'node:assert/strict';

const SUPABASE_URL = (process.env.SUPABASE_URL || '').replace(/\/+$/, '');
const SUPABASE_ANON_KEY = process.env.SUPABASE_ANON_KEY || '';
const TEST_USER_EMAIL = process.env.TEST_USER_EMAIL || '';
const TEST_USER_PASSWORD = process.env.TEST_USER_PASSWORD || '';
const TEST_ORG_ID = process.env.TEST_ORG_ID || '';
const GH_OWNER = process.env.GH_OWNER || 'octocat';
const GH_REPO = process.env.GH_REPO || 'Hello-World';
const GH_TOKEN = process.env.GH_TOKEN || '';

const missing = [
  ['SUPABASE_URL', SUPABASE_URL],
  ['SUPABASE_ANON_KEY', SUPABASE_ANON_KEY],
  ['TEST_USER_EMAIL', TEST_USER_EMAIL],
  ['TEST_USER_PASSWORD', TEST_USER_PASSWORD],
  ['TEST_ORG_ID', TEST_ORG_ID],
].filter(([, v]) => !v).map(([k]) => k);

if (missing.length) {
  console.error(`Missing required environment variable(s): ${missing.join(', ')}`);
  process.exit(1);
}

console.warn(
  `WARNING: This smoke test invokes run-compliance-checks and creates permanent append-only automated evidence (and check_results) in org ${TEST_ORG_ID}. Use a dedicated test org, not a customer org.`,
);

async function api(path, { method = 'GET', token = SUPABASE_ANON_KEY, headers = {}, body } = {}) {
  const isRawBody = typeof body === 'string' || body instanceof Uint8Array;
  const res = await fetch(`${SUPABASE_URL}${path}`, {
    method,
    headers: {
      apikey: SUPABASE_ANON_KEY,
      Authorization: `Bearer ${token}`,
      ...(isRawBody ? {} : { 'Content-Type': 'application/json' }),
      ...headers,
    },
    body: body === undefined ? undefined : isRawBody ? body : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed = null;
  try { parsed = JSON.parse(text); } catch { parsed = text; }
  return { status: res.status, ok: res.ok, data: parsed };
}

async function main() {
  // 1. Sign in as test user
  const signIn = await api('/auth/v1/token?grant_type=password', {
    method: 'POST',
    body: { email: TEST_USER_EMAIL, password: TEST_USER_PASSWORD },
  });
  assert.equal(signIn.ok, true, `Sign-in failed (${signIn.status}): ${JSON.stringify(signIn.data)}`);
  const jwt = signIn.data.access_token;
  const userId = signIn.data.user?.id;
  assert.ok(jwt && userId, 'Sign-in response missing access_token or user.id');

  const orgId = TEST_ORG_ID;

  // 2. Run one compliance scan via run-compliance-checks Edge Function
  const scan = await api('/functions/v1/run-compliance-checks', {
    method: 'POST',
    token: jwt,
    body: {
      organization_id: orgId,
      source: 'github',
      github: {
        owner: GH_OWNER,
        repo: GH_REPO,
        token: GH_TOKEN || undefined,
      },
    },
  });
  assert.equal(scan.status, 200, `run-compliance-checks failed (${scan.status}): ${JSON.stringify(scan.data)}`);
  assert.ok(scan.data?.evidence?.id, 'Scan response missing evidence.id');
  assert.match(String(scan.data?.evidence?.sha256_hash || ''), /^[0-9a-f]{64}$/, 'Missing valid sha256_hash');

  const results = scan.data?.results ?? [];
  assert.ok(Array.isArray(results) && results.length > 0, 'Expected non-empty check_results array');
  const validStates = new Set(['pass', 'fail', 'unknown']);
  for (const row of results) {
    assert.ok(validStates.has(row.result), `Invalid result "${row.result}" on check ${row.check_id}`);
  }

  // Verify persisted check_results can be read back by the signed-in org member
  const persisted = await api(
    `/rest/v1/check_results?evidence_id=eq.${encodeURIComponent(scan.data.evidence.id)}&select=id,check_id,control_code,result,rule_version`,
    { token: jwt },
  );
  assert.equal(persisted.ok, true);
  assert.equal(persisted.data.length, results.length, 'Persisted check_results count mismatch');

  // 3. Confirm manual file upload + update + delete still work (zero regression from append-only trigger)
  const storagePath = `${orgId}/${Date.now()}_smoke-test.txt`;
  const uploadRes = await api(`/storage/v1/object/evidence/${storagePath}`, {
    method: 'POST',
    token: jwt,
    headers: { 'Content-Type': 'text/plain' },
    body: `AEGIS GRC manual evidence smoke test ${new Date().toISOString()}`,
  });
  assert.equal(uploadRes.ok, true, `Storage upload failed (${uploadRes.status}): ${JSON.stringify(uploadRes.data)}`);

  const insertManual = await api('/rest/v1/evidence', {
    method: 'POST',
    token: jwt,
    headers: { Prefer: 'return=representation' },
    body: {
      organization_id: orgId,
      title: 'Smoke Test Manual Evidence',
      type: 'txt',
      description: 'Temporary smoke test row',
      owner_id: userId,
      file_path: storagePath,
      file_size: 48,
      mime_type: 'text/plain',
      status: 'pending',
      version: 1,
      source: 'manual',
    },
  });
  assert.equal(insertManual.ok, true, `Manual evidence insert failed: ${JSON.stringify(insertManual.data)}`);
  const manualId = insertManual.data?.[0]?.id;
  assert.ok(manualId, 'Manual evidence insert returned no id');

  const updateManual = await api(`/rest/v1/evidence?id=eq.${encodeURIComponent(manualId)}`, {
    method: 'PATCH',
    token: jwt,
    body: { description: 'Updated manual smoke test row' },
  });
  assert.equal(updateManual.ok, true, `Manual evidence update failed: ${JSON.stringify(updateManual.data)}`);

  // Clean up temporary manual smoke-test row & storage file
  const deleteManual = await api(`/rest/v1/evidence?id=eq.${encodeURIComponent(manualId)}`, {
    method: 'DELETE',
    token: jwt,
  });
  assert.equal(deleteManual.ok, true, `Manual evidence delete failed: ${JSON.stringify(deleteManual.data)}`);
  await api(`/storage/v1/object/evidence/${storagePath}`, {
    method: 'DELETE',
    token: jwt,
  });

  console.log('Smoke test passed:');
  console.log(`- Scan evidence_id: ${scan.data.evidence.id} (sha256: ${scan.data.evidence.sha256_hash})`);
  console.log(`- Check results (${results.length}): ${results.map((r) => `${r.check_id}:${r.control_code}=${r.result}`).join(', ')}`);
  console.log('- Manual file upload -> insert -> update -> cleanup: OK');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
