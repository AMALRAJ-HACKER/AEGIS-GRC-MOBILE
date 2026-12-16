import assert from 'node:assert/strict';
import test from 'node:test';
import {
  environmentBadge,
  githubEnvironment,
  githubRegistrationUrl,
  githubSecretsUrl,
  githubSecretsUrlForBackend,
  isPlatformOwner,
} from '../src/lib/githubEnvironment';
import {
  buildGitHubInstallUrl,
  collectGitHubPayloadForOrgConnection,
  handleGitHubConnectCallback,
  hashStateNonce,
  inspectGitHubAppConfig,
  mintGitHubAppJwt,
  processGitHubWebhook,
  type ConnectCallbackStore,
  type WebhookStore,
} from '../supabase/functions/_shared/githubConnect';
import { createHmac, generateKeyPairSync, verify } from 'node:crypto';
import {
  allowedBackend, appJwt, callback, digest, installationToken, liveRepositories, newState, verifiedTarget, verifyLink,
  type Config, type LinkStore, type Transport,
} from '../supabase/functions/_shared/githubApp';

const config: Config = {
  appId: '7', slug: 'test', privateKey: '', clientId: 'test', clientSecret: newState(),
  callback: 'http://127.0.0.1:54321/functions/v1/github-callback',
};
const owner = { id: 3, login: 'sample', type: 'User' as const };
const repos = [{ id: 41, name: 'example' }];
const app = newState();
const access = newState();
const code = newState();

function mock(overrides: Record<string, unknown> = {}, checkVerifier?: (value: string) => Promise<void>): Transport {
  return async (url, init) => {
    const path = new URL(url).pathname;
    const result: Record<string, unknown> = {
      '/login/oauth/access_token': { access_token: access },
      '/user': { id: owner.id },
      '/app/installations/9': { id: 9, app_id: 7, suspended_at: null, account: owner },
      '/user/installations/9/repositories': { total_count: 1, repositories: [{ ...repos[0], owner }] },
      ...overrides,
    };
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal);
    if (path === '/login/oauth/access_token') {
      const body = JSON.parse(String(init.body));
      assert.ok(body.code === code && body.client_secret === config.clientSecret);
      await checkVerifier?.(body.code_verifier);
    } else {
      const auth = new Headers(init.headers).get('Authorization');
      assert.ok(auth === 'Bearer ' + (path.startsWith('/app/') ? app : access));
    }
    if (!(path in result)) return new Response(null, { status: 403 });
    return Response.json(result[path]);
  };
}

async function request() {
  const state = newState();
  let stored: string | null = await digest(state);
  let install = 0;
  let saved = 0;
  const store: LinkStore = {
    async advance(hash, next, id) {
      if (stored !== hash || install) return false;
      stored = next;
      install = id;
      return true;
    },
    async claim(hash) {
      if (stored !== hash || !install) return null;
      stored = null;
      return { id: 'attempt', installation_id: install };
    },
    async cancel(hash) { if (stored === hash) stored = null; },
    async finish(id, account, list) {
      assert.equal(id, 'attempt');
      assert.deepEqual(account, owner);
      assert.deepEqual(list, repos);
      saved++;
    },
  };
  let challenge = '';
  const run = (fields: Record<string,string>) => callback(new URLSearchParams(fields), config, store,
    (id, authCode, nonce) => verifyLink(config, app, id, authCode, nonce, mock({}, async verifier => {
      assert.ok(await digest(verifier) === challenge);
    })));
  const setup = { state, setup_action: 'install', installation_id: '9' };
  async function advance() {
    const redirect = await run(setup);
    assert.equal(redirect.status, 302);
    const url = new URL(redirect.headers.get('location')!);
    assert.equal(url.origin + url.pathname, 'https://github.com/login/oauth/authorize');
    assert.equal(url.searchParams.get('redirect_uri'), config.callback);
    assert.equal(url.searchParams.get('code_challenge_method'), 'S256');
    challenge = url.searchParams.get('code_challenge')!;
    const next = url.searchParams.get('state')!;
    assert.ok(next && next !== state && !url.href.includes(config.clientSecret));
    return { state: next, code };
  }
  return { run, setup, advance, store, saved: () => saved, expire: () => { stored = null; } };
}

test('GitHub setup rotates state, verifies PKCE and saves once before browser success', async () => {
  const flow = await request();
  const oauth = await flow.advance();
  assert.equal(flow.saved(), 0);
  assert.equal((await flow.run(flow.setup)).status, 400);
  const response = await flow.run(oauth);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const text = await response.text();
  assert.match(text, /Successfully connected/);
  assert.ok(![oauth.state, code, access, app].some(value => text.includes(value)));
  assert.equal((await flow.run(oauth)).status, 400);
  assert.equal(flow.saved(), 1);
});

test('GitHub rejects mismatched, expired, mixed-stage and cancelled callbacks', async () => {
  const flow = await request();
  assert.equal((await flow.run({ ...flow.setup, state: newState() })).status, 400);
  assert.equal((await flow.run({ ...flow.setup, installation_id: '-1' })).status, 400);
  assert.equal((await flow.run({ ...flow.setup, code })).status, 400);
  const oauth = await flow.advance();
  const cancelled = await flow.run({ state: oauth.state, error: 'access_denied' });
  assert.doesNotMatch(await cancelled.text(), /Successfully connected/);
  assert.equal((await flow.run(oauth)).status, 400);
  assert.equal(flow.saved(), 0);
  const expired = await request();
  const late = await expired.advance();
  expired.expire();
  assert.equal((await expired.run(late)).status, 400);
  assert.equal(expired.saved(), 0);
});

test('GitHub callback never reports success after a rejected database write', async () => {
  const flow = await request();
  flow.store.finish = async () => { throw new Error('conflict'); };
  const result = await flow.run(await flow.advance());
  assert.equal(result.status, 400);
  assert.doesNotMatch(await result.text(), /Successfully connected|conflict/);
});

test('GitHub rejects wrong owners, spoofed or suspended installations and missing repository grants', async () => {
  for (const overrides of [
    { '/user': { id: 4 } },
    { '/app/installations/9': { id: 9, app_id: 8, account: owner, suspended_at: null } },
    { '/app/installations/9': { id: 9, app_id: 7, account: owner, suspended_at: 'today' } },
    { '/user/installations/9/repositories': { total_count: 0, repositories: [] } },
    { '/user/installations/9/repositories': { total_count: 1, repositories: [{ ...repos[0], owner: { id: 4 } }] } },
    { '/login/oauth/access_token': { error: 'denied' } },
  ]) await assert.rejects(verifyLink(config, app, 9, code, newState(), mock(overrides)));
  await assert.rejects(verifyLink(config, app, 9, code, newState(), async () => { throw new Error('timeout'); }));
});

test('GitHub organization installation requires active owner membership', async () => {
  const org = { ...owner, type: 'Organization' };
  const run = (role: string) => verifyLink(config, app, 9, code, newState(), mock({
    '/app/installations/9': { id: 9, app_id: 7, suspended_at: null, account: org },
    '/user': { id: 17 },
    '/user/memberships/orgs/sample': { state: 'active', role, organization: org, user: { id: 17 } },
  }));
  await assert.rejects(run('member'));
  assert.deepEqual(await run('admin'), { account: org, repos });
});

test('GitHub scan targets require the same organization, installation, owner and a repository ID', async () => {
  const connection = { organization_id: 'a', account_login: 'sample', installation_id: 9 };
  const target = { organization_id: 'a', installation_id: 9, repository_id: 41, owner: 'sample', connection };
  assert.ok(verifiedTarget(target, 'a'));
  assert.ok(verifiedTarget(target, null));
  assert.ok(!verifiedTarget(target, 'b'));
  assert.ok(!verifiedTarget({ ...target, organization_id: 'b' }, null));
  assert.ok(!verifiedTarget({ ...target, connection: null }, null));
  assert.ok(!verifiedTarget({ ...target, installation_id: 11 }, 'a'));
  assert.ok(!verifiedTarget({ ...target, repository_id: 0 }, 'a'));
  assert.ok(!verifiedTarget({ ...target, owner: 'other' }, 'a'));
  await installationToken(app, 9, { id: 41, organization: true }, async (url, init) => {
    assert.equal(url, 'https://api.github.com/app/installations/9/access_tokens');
    assert.deepEqual(JSON.parse(String(init.body)), {
      repository_ids: [41],
      permissions: { metadata: 'read', contents: 'read', administration: 'read', members: 'read' },
    });
    return Response.json({ token: newState() });
  });
  assert.ok(allowedBackend('https://uyfzdczotlsggptqljzl.supabase.co'));
  assert.ok(!allowedBackend('https://other.supabase.co'));
});

test('GitHub short-lived JWT signs with in-memory keys and live status checks all pages', async () => {
  const pair = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const privateKey = pair.privateKey.export({ type: 'pkcs1', format: 'pem' }).toString();
  const [header, payload, signature] = (await appJwt({ appId: '7', privateKey })).split('.');
  assert.ok(verify('RSA-SHA256', Buffer.from(header + '.' + payload), pair.publicKey, Buffer.from(signature, 'base64url')));
  const claims = JSON.parse(Buffer.from(payload, 'base64url').toString());
  assert.ok(claims.exp - claims.iat <= 600);
  const keys = { appId: '7', privateKey };
  const send: Transport = async (url, options) => {
    if (url.endsWith('/access_tokens')) {
      assert.deepEqual(JSON.parse(String(options.body)), { permissions: { metadata: 'read' } });
      return Response.json({ token: access });
    }
    assert.ok(new Headers(options.headers).get('authorization') === 'Bearer ' + access);
    const page = Number(new URL(url).searchParams.get('page'));
    const first = Array.from({ length: 100 }, (_, i) => ({ id: i + 1, name: 'repo-' + i, owner }));
    return Response.json({ total_count: 101, repositories: page === 1 ? first : [{ id: 101, name: 'last', owner }] });
  };
  const live = await liveRepositories(keys, 9, owner.id, send);
  assert.equal(live.length, 101);
  assert.deepEqual(live[100], { id: 101, name: 'last' });
  await assert.rejects(liveRepositories(keys, 9, owner.id, async () => new Response(null, { status: 403 })));
});

test('Expo Go uses the actual backend and rejects lookalike or unrelated projects', () => {
  const staging = 'https://uyfzdczotlsggptqljzl.supabase.co';
  assert.equal(githubEnvironment(staging), 'staging');
  assert.equal(githubEnvironment('  ' + staging.toUpperCase() + '/ '), 'staging');
  assert.equal(githubEnvironment('http://localhost:54321/'), 'local');
  assert.equal(githubEnvironment('http://127.0.0.1:54321'), 'local');
  for (const value of ['', 'https://other.supabase.co', staging + '.invalid', staging + '@other.invalid',
    staging.replace('https:', 'http:'), staging + '/path', 'http://localhost.invalid:54321']) {
    assert.equal(githubEnvironment(value), 'blocked');
  }
});

test('GitHub owner registration helper matches BharatComply spec and hides secrets from customers', () => {
  const url = new URL(githubRegistrationUrl('staging'));
  assert.equal(url.origin + url.pathname, 'https://github.com/settings/apps/new');
  const callback = 'https://uyfzdczotlsggptqljzl.supabase.co/functions/v1/github-connect';
  const webhook = 'https://uyfzdczotlsggptqljzl.supabase.co/functions/v1/github-webhook';
  assert.equal(url.searchParams.get('callback_urls[]'), callback);
  assert.equal(url.searchParams.get('setup_url'), callback);
  assert.equal(url.searchParams.get('webhook_url'), webhook);
  assert.equal(url.searchParams.get('request_oauth_on_install'), 'true');
  assert.equal(url.searchParams.get('public'), 'true');
  assert.equal(url.searchParams.get('webhook_active'), 'true');
  assert.equal(url.searchParams.get('setup_on_update'), null);
  assert.equal(url.searchParams.get('url'), 'https://aegisgrc.com');
  assert.equal(url.searchParams.get('metadata'), 'read');
  assert.equal(url.searchParams.get('administration'), 'read');
  assert.equal(url.searchParams.get('members'), null);
  assert.equal(url.searchParams.get('contents'), null);
  assert.equal(new URL(githubSecretsUrl('staging')).pathname, '/dashboard/project/uyfzdczotlsggptqljzl/functions/secrets');
  assert.equal(
    githubSecretsUrlForBackend('https://uyfzdczotlsggptqljzl.supabase.co'),
    'https://supabase.com/dashboard/project/uyfzdczotlsggptqljzl/functions/secrets',
  );
  assert.doesNotMatch(url.search, /secret|token|private_key|=write/);
});

test('Environment badge and platform owner checks isolate staging vs production and hide owner setup from customers', () => {
  assert.equal(environmentBadge('https://uyfzdczotlsggptqljzl.supabase.co').label, 'STAGING');
  assert.equal(environmentBadge('https://zcgoekrlczifaravkhjt.supabase.co').label, 'PRODUCTION');
  assert.equal(environmentBadge('http://127.0.0.1:54321').label, 'LOCAL');
  assert.equal(isPlatformOwner('customer@acme.com', false, 'owner@aegis.dev, ops@aegis.dev'), false);
  assert.equal(isPlatformOwner('OPS@aegis.dev', false, 'owner@aegis.dev, ops@aegis.dev'), true);
  assert.equal(isPlatformOwner('customer@acme.com', true, ''), true);
});

test('github-connect inspects secret names (including webhook secret), validates install flow, and blocks cross-org/unauthorized links', async () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  const escapedPem = pem.replace(/\n/g, '\\n');

  const missingCheck = inspectGitHubAppConfig(
    (k) => ({ GITHUB_APP_ID: '12345', GITHUB_APP_SLUG: 'bharatcomply' } as Record<string, string>)[k],
    'https://uyfzdczotlsggptqljzl.supabase.co',
  );
  assert.equal(missingCheck.configured, false);
  assert.ok(missingCheck.missing.includes('GITHUB_APP_WEBHOOK_SECRET'));
  assert.ok(missingCheck.missing.includes('GITHUB_APP_PRIVATE_KEY'));

  const fullCfg = inspectGitHubAppConfig(
    (k) =>
      ({
        GITHUB_APP_ID: '12345',
        GITHUB_APP_SLUG: 'bharatcomply',
        GITHUB_APP_CLIENT_ID: 'Iv1.test',
        GITHUB_APP_CLIENT_SECRET: 'client_secret_test',
        GITHUB_APP_PRIVATE_KEY: escapedPem,
        GITHUB_APP_WEBHOOK_SECRET: 'whsec_test',
      } as Record<string, string>)[k],
    'https://uyfzdczotlsggptqljzl.supabase.co',
  );
  assert.equal(fullCfg.configured, true);
  assert.deepEqual(fullCfg.missing, []);

  // Verify App JWT accepts escaped newlines
  const jwt = mintGitHubAppJwt('12345', escapedPem);
  const [h, p, s] = jwt.split('.');
  assert.ok(verify('RSA-SHA256', Buffer.from(`${h}.${p}`), publicKey, Buffer.from(s, 'base64url')));

  // Verify install URL never targets /settings/apps/new
  const installUrl = buildGitHubInstallUrl('bharatcomply', 'nonce-123');
  assert.equal(installUrl, 'https://github.com/apps/bharatcomply/installations/new?state=nonce-123');

  const validNonce = 'a1b2c3d4e5f6g7h8i9j0k1l2m3n4o5p6';
  const validHash = await hashStateNonce(validNonce);
  let stateUsed = false;
  let adminAllowed = true;
  let existingOrg: string | null = null;
  let upserted = 0;
  let audits = 0;

  const store: ConnectCallbackStore = {
    async claimState(hash) {
      if (hash !== validHash || stateUsed) return null;
      stateUsed = true;
      return {
        id: 'state-1',
        organization_id: 'org-a',
        user_id: 'user-a',
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        used_at: null,
      };
    },
    async isOrgAdmin() {
      return adminAllowed;
    },
    async findConnectionByInstallation() {
      return existingOrg ? { id: 'conn-other', organization_id: existingOrg, status: 'active' } : null;
    },
    async upsertConnection() {
      upserted++;
      return 'conn-a';
    },
    async recordAudit() {
      audits++;
    },
  };

  let ownedInstallationId = 777;
  const mockTransport: Transport = async (url) => {
    const u = new URL(url);
    if (u.pathname === '/login/oauth/access_token') {
      return Response.json({ access_token: 'ghu_secret_token_never_stored' });
    }
    if (u.pathname === '/user/installations') {
      const page = u.searchParams.get('page');
      if (page === '1') {
        return Response.json({
          total_count: 101,
          installations: Array.from({ length: 100 }, (_, i) => ({ id: i + 1 })),
        });
      }
      return Response.json({
        total_count: 101,
        installations: [{ id: ownedInstallationId }],
      });
    }
    if (u.pathname === '/app/installations/777') {
      return Response.json({
        id: 777,
        app_id: 12345,
        suspended_at: null,
        repository_selection: 'selected',
        account: { id: 99, login: 'acme-org', type: 'Organization' },
      });
    }
    return new Response(null, { status: 404 });
  };

  // Happy path (single callback, paginated page 2 installation ownership)
  const okRes = await handleGitHubConnectCallback(
    new URLSearchParams({ code: 'oauth_code_1', installation_id: '777', state: validNonce }),
    fullCfg.config,
    store,
    mockTransport,
  );
  assert.equal(okRes.status, 200);
  const okText = await okRes.text();
  assert.match(okText, /GitHub connected\. You can close this tab and return to AEGIS\./);
  assert.ok(!okText.includes('ghu_secret_token_never_stored'));
  assert.equal(upserted, 1);
  assert.equal(audits, 1);

  // Reused state rejected
  const replayRes = await handleGitHubConnectCallback(
    new URLSearchParams({ code: 'oauth_code_1', installation_id: '777', state: validNonce }),
    fullCfg.config,
    store,
    mockTransport,
  );
  assert.equal(replayRes.status, 400);

  // Non-admin rejected with 403
  stateUsed = false;
  adminAllowed = false;
  const nonAdminRes = await handleGitHubConnectCallback(
    new URLSearchParams({ code: 'oauth_code_1', installation_id: '777', state: validNonce }),
    fullCfg.config,
    store,
    mockTransport,
  );
  assert.equal(nonAdminRes.status, 403);
  adminAllowed = true;

  // Installation missing from /user/installations returns 403
  stateUsed = false;
  ownedInstallationId = 888;
  const unownedRes = await handleGitHubConnectCallback(
    new URLSearchParams({ code: 'oauth_code_1', installation_id: '777', state: validNonce }),
    fullCfg.config,
    store,
    mockTransport,
  );
  assert.equal(unownedRes.status, 403);
  ownedInstallationId = 777;

  // Installation already linked to another org returns 409
  stateUsed = false;
  existingOrg = 'org-b';
  const crossOrgRes = await handleGitHubConnectCallback(
    new URLSearchParams({ code: 'oauth_code_1', installation_id: '777', state: validNonce }),
    fullCfg.config,
    store,
    mockTransport,
  );
  assert.equal(crossOrgRes.status, 409);
  assert.equal(upserted, 1);
});

test('github-webhook enforces X-Hub-Signature-256 (401 on invalid) and updates installation status', async () => {
  const secret = 'whsec_super_secret';
  const updates: Array<{ id: number; patch: Record<string, unknown> }> = [];
  let schedulesDisabledFor: number | null = null;
  const store: WebhookStore = {
    async updateConnectionByInstallation(id, patch) {
      updates.push({ id, patch });
      return { id: 'conn-1', organization_id: 'org-1' };
    },
    async disableSchedulesForInstallation(id) {
      schedulesDisabledFor = id;
    },
    async recordWebhookAudit() {},
  };

  const payload = JSON.stringify({ action: 'deleted', installation: { id: 777 } });
  const badRes = await processGitHubWebhook('installation', payload, 'sha256=' + '0'.repeat(64), secret, store);
  assert.equal(badRes.status, 401);
  assert.equal(updates.length, 0);

  const validSig = 'sha256=' + createHmac('sha256', secret).update(payload, 'utf8').digest('hex');
  const deletedRes = await processGitHubWebhook('installation', payload, validSig, secret, store);
  assert.equal(deletedRes.status, 200);
  assert.equal(updates[0].patch.status, 'removed');
  assert.equal(schedulesDisabledFor, 777);

  const suspendBody = JSON.stringify({ action: 'suspend', installation: { id: 777 } });
  const suspendSig = 'sha256=' + createHmac('sha256', secret).update(suspendBody, 'utf8').digest('hex');
  const suspendRes = await processGitHubWebhook('installation', suspendBody, suspendSig, secret, store);
  assert.equal(suspendRes.status, 200);
  assert.equal(updates[1].patch.status, 'suspended');
});

test('run-compliance-checks app collector marks removed installation on 404 and returns unknown without token leakage', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const pem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  let removedId: string | null = null;

  const out = await collectGitHubPayloadForOrgConnection({
    connection: {
      id: 'conn-1',
      installation_id: 777,
      account_login: 'acme',
      account_type: 'Organization',
      status: 'active',
    },
    appConfig: { configured: true, appId: '12345', privateKey: pem },
    owner: 'acme',
    repo: 'api',
    org: 'acme',
    collectWithToken: async () => ({}),
    markConnectionRemoved: async (id) => {
      removedId = id;
    },
    send: async () => new Response(JSON.stringify({ message: 'Not Found' }), { status: 404 }),
  });

  assert.equal(removedId, 'conn-1');
  assert.equal(out.statusChangedToRemoved, true);
  assert.match(String((out.rawPayload as any).fetchError?.message ?? ''), /no longer active/i);
});
