import { sign } from 'node:crypto';

// No Supabase or Deno dependencies. GitHub HTTP calls can use a mock transport.
export type Transport = (url: string, options: RequestInit) => Promise<Response>;
export type AppKeys = { appId: string; privateKey: string };
export type Config = AppKeys & { slug: string; clientId: string; clientSecret: string; callback: string };
export type Repository = { id: number; name: string };
export type Account = { id: number; login: string; type: 'User' | 'Organization' };

export const positiveId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

export function allowedBackend(url: string) {
  return url === 'https://zcgoekrlczifaravkhjt.supabase.co'
    || url === 'https://uyfzdczotlsggptqljzl.supabase.co'
    || /^http:\/\/(localhost|127\.0\.0\.1|kong|supabase_kong_[\w-]+):\d+$/.test(url);
}

const bytes = (value: string) => new TextEncoder().encode(value);
const encode = (data: Uint8Array) => btoa(String.fromCharCode(...data))
  .replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
export const newState = () => encode(crypto.getRandomValues(new Uint8Array(32)));
export const digest = async (value: string) => encode(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes(value))));

// Re-derive the verifier in memory. The database contains only a digest of state.
async function verifier(secret: string, state: string) {
  const key = await crypto.subtle.importKey('raw', bytes(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return encode(new Uint8Array(await crypto.subtle.sign('HMAC', key, bytes('github-pkce:' + state))));
}

export async function authorizeUrl(config: Config, state: string) {
  const params = new URLSearchParams({
    client_id: config.clientId, redirect_uri: config.callback, state,
    code_challenge: await digest(await verifier(config.clientSecret, state)), code_challenge_method: 'S256',
  });
  return 'https://github.com/login/oauth/authorize?' + params;
}

export async function appJwt(keys: AppKeys) {
  const now = Math.floor(Date.now() / 1000);
  const header = encode(bytes(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const payload = encode(bytes(JSON.stringify({ iss: keys.appId, iat: now - 60, exp: now + 540 })));
  const input = header + '.' + payload;
  // Accept GitHub's RSA PEM directly as well as PKCS#8.
  const pem = keys.privateKey.trim().replace(/\r\n/g, '\n').replace(/\\n/g, '\n');
  const signature = sign('RSA-SHA256', bytes(input), pem);
  return input + '.' + encode(signature);
}

async function request(send: Transport, url: string, token?: string, body?: object) {
  const response = await send(url, {
    method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: {
      Accept: 'application/json', 'User-Agent': 'aegis-grc',
      ...(token && { Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2026-03-10' }),
      ...(body && { 'Content-Type': 'application/json' }),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (!response.ok) throw new Error('GitHub request failed');
  return response.json();
}

const api = 'https://api.github.com';

export async function installationToken(jwt: string, installation: number, repository?: { id: number; organization: boolean }, send: Transport = fetch): Promise<string> {
  if (!positiveId(installation) || (repository !== undefined && !positiveId(repository.id))) throw new Error('Invalid target');
  const access = await request(send, api + '/app/installations/' + installation + '/access_tokens', jwt,
    repository ? {
      repository_ids: [repository.id],
      permissions: { metadata: 'read', contents: 'read', administration: 'read',
        ...(repository.organization && { members: 'read' }) },
    } : { permissions: { metadata: 'read' } });
  if (typeof access?.token !== 'string' || !access.token) throw new Error('GitHub access unavailable');
  return access.token;
}

async function repositories(send: Transport, path: string, token: string, account: number) {
  const repos = new Map<number, Repository>();
  for (let page = 1; page <= 100; page++) {
    const result = await request(send, api + path + '?per_page=100&page=' + page, token);
    if (!Array.isArray(result?.repositories) || !Number.isSafeInteger(result.total_count)) break;
    for (const repo of result.repositories) {
      if (!positiveId(repo?.id) || repo.owner?.id !== account || typeof repo.name !== 'string'
        || !/^[\w.-]+$/.test(repo.name) || ['.', '..'].includes(repo.name)) throw new Error('Invalid repository');
      repos.set(repo.id, { id: repo.id, name: repo.name });
    }
    if (repos.size === result.total_count) return [...repos.values()];
    if (!result.repositories.length || repos.size > result.total_count) break;
  }
  throw new Error('Incomplete repository list');
}

export async function liveRepositories(keys: AppKeys, installation: number, account: number, send: Transport = fetch) {
  const token = await installationToken(await appJwt(keys), installation, undefined, send);
  return repositories(send, '/installation/repositories', token, account);
}

export async function verifyLink(config: Config, jwt: string, installation: number, code: string,
  state: string, send: Transport = fetch) {
  const exchange = await request(send, 'https://github.com/login/oauth/access_token', undefined, {
    code, client_id: config.clientId, client_secret: config.clientSecret,
    redirect_uri: config.callback, code_verifier: await verifier(config.clientSecret, state),
  });
  const token = exchange?.access_token;
  if (typeof token !== 'string' || !token || exchange.error) throw new Error('Authorization failed');
  const [user, install] = await Promise.all([
    request(send, api + '/user', token),
    request(send, api + '/app/installations/' + installation, jwt),
  ]);
  const account: Account = install?.account;
  if (!positiveId(user?.id) || install?.id !== installation || String(install.app_id) !== config.appId
    || install.suspended_at !== null || !positiveId(account?.id) || typeof account.login !== 'string'
    || !/^[\w-]+$/.test(account.login)) throw new Error('Invalid installation');

  if (account.type === 'Organization') {
    const member = await request(send, api + '/user/memberships/orgs/' + account.login, token);
    if (member?.state !== 'active' || member.role !== 'admin' || member.organization?.id !== account.id
      || member.user?.id !== user.id) throw new Error('GitHub organization owner required');
  } else if (account.type !== 'User' || account.id !== user.id) {
    throw new Error('GitHub account owner required');
  }
  // GitHub intersects this user's access with this app installation's grant.
  const repos = await repositories(send, '/user/installations/' + installation + '/repositories', token, account.id);
  if (!repos.length) throw new Error('No accessible repositories');
  return { account: { id: account.id, login: account.login, type: account.type }, repos };
}

export type Attempt = { id: string; installation_id: number };
export interface LinkStore {
  advance(hash: string, next: string, installation: number): Promise<boolean>;
  claim(hash: string): Promise<Attempt | null>;
  finish(id: string, account: Account, repos: Repository[]): Promise<void>;
  cancel(hash: string): Promise<void>;
}

const headers = {
  'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
};
export const failure = () => new Response(
  'GitHub connection could not be verified. Return to AEGIS and try again as the account or organization owner.',
  { status: 400, headers });

export async function callback(params: URLSearchParams, config: Config, store: LinkStore,
  verify: (installation: number, code: string, state: string) => ReturnType<typeof verifyLink>) {
  try {
    const state = params.get('state') ?? '';
    if (!/^[\w-]{43}$/.test(state) || [...params.keys()].some(k => params.getAll(k).length !== 1)) return failure();
    const hash = await digest(state);
    if (params.has('error') || params.get('setup_action') === 'request') {
      await store.cancel(hash);
      return new Response('GitHub connection incomplete. Return to AEGIS after approval and try again.', { headers });
    }
    const code = params.get('code');
    if (params.has('installation_id')) {
      const raw = params.get('installation_id')!;
      const id = Number(raw);
      if (params.has('code') || !positiveId(id) || String(id) !== raw
        || !['install', 'update'].includes(params.get('setup_action') ?? 'install')) return failure();
      const next = newState();
      if (!await store.advance(hash, await digest(next), id)) return failure();
      return new Response(null, { status: 302, headers: { ...headers, Location: await authorizeUrl(config, next) } });
    }
    if (!code || code.length > 512 || params.has('setup_action')) return failure();
    const attempt = await store.claim(hash);
    if (!attempt || !positiveId(attempt.installation_id)) return failure();
    const { account, repos } = await verify(attempt.installation_id, code, state);
    await store.finish(attempt.id, account, repos);
    return new Response('Successfully connected. You can now close this browser and return to AEGIS.', { headers });
  } catch {
    return failure();
  }
}

export function verifiedTarget(schedule: {
  organization_id: string; installation_id: number; repository_id: number; owner: string;
  connection: { organization_id: string; installation_id: number; account_login: string } | null;
}, callerOrg: string | null) {
  const link = schedule.connection;
  return !!link && (callerOrg === null || callerOrg === schedule.organization_id)
    && link.organization_id === schedule.organization_id && schedule.owner === link.account_login
    && positiveId(schedule.installation_id) && schedule.installation_id === link.installation_id
    && positiveId(schedule.repository_id);
}
