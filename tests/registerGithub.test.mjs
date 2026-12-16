import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import test from 'node:test';
import { appManifest, convert, registrationServer } from '../scripts/register-github.mjs';

test('Owner registration uses the original callback, read-only access and a private app', () => {
  const m = appManifest();
  assert.equal(m.public, false);
  assert.equal(m.redirect_url, 'http://127.0.0.1:47631/complete');
  assert.equal(m.setup_url, 'https://zcgoekrlczifaravkhjt.supabase.co/functions/v1/github-callback');
  assert.deepEqual(m.callback_urls, [m.setup_url]);
  assert.equal(m.hook_attributes.active, false);
  assert.equal(m.request_oauth_on_install, false);
  assert.deepEqual(m.default_permissions, { contents: 'read', administration: 'read', members: 'read' });
});

test('Registration checks the browser and single-use state before exchanging the code', async () => {
  let calls = 0;
  const server = registrationServer(async () => { calls++; });
  const handle = async (url, cookie = '', host = '127.0.0.1:47631') => {
    const headers = {};
    const res = { statusCode: 200, setHeader(k, v) { headers[k] = v; }, end(text) { this.body = text; } };
    await server.listeners('request')[0]({ method: 'GET', url, headers: { host, cookie } }, res);
    return { ...res, headers };
  };
  assert.equal((await handle('/', '', 'other.invalid')).statusCode, 400);
  const initial = await handle('/');
  const state = initial.body.match(/new\?state=([\w-]+)/)?.[1];
  const cookie = initial.headers['Set-Cookie'].split(';')[0];
  assert.ok(state && cookie);
  const redirect = '/complete?code=example&state=' + state;
  assert.equal((await handle(redirect)).statusCode, 400);
  assert.equal((await handle(redirect + 'x', cookie)).statusCode, 400);
  assert.equal(calls, 0);
  assert.equal((await handle(redirect, cookie)).statusCode, 200);
  assert.equal((await handle(redirect, cookie)).statusCode, 400);
  assert.equal(calls, 1);
});

test('Only valid manifest responses reach the secret manager and no credentials are returned', async () => {
  const { privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const value = {
    id: 42, slug: 'test-app', client_id: 'example', client_secret: randomBytes(20).toString('hex'),
    permissions: { ...appManifest().default_permissions, metadata: 'read' },
    pem: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString(),
  };
  let writes = 0;
  const store = data => {
    assert.ok(data.GITHUB_APP_PRIVATE_KEY === value.pem.trim() && data.GITHUB_APP_CLIENT_SECRET === value.client_secret);
    assert.equal(Object.keys(data).length, 5);
    writes++;
  };
  const send = async (url, request) => {
    assert.equal(url, 'https://api.github.com/app-manifests/example/conversions');
    assert.equal(request.method, 'POST');
    assert.equal(request.redirect, 'error');
    return Response.json(value, { status: 201 });
  };
  assert.equal(await convert('example', send, store), undefined);
  value.permissions.contents = 'write';
  await assert.rejects(convert('example', send, store));
  await assert.rejects(convert('example', async () => new Response(null, { status: 403 }), store));
  assert.equal(writes, 1);
});
