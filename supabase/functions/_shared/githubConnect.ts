import { createHmac, sign, timingSafeEqual } from 'node:crypto';

export type Transport = (url: string, options: RequestInit) => Promise<Response>;

export const REQUIRED_GITHUB_SECRET_NAMES = [
  'GITHUB_APP_ID',
  'GITHUB_APP_SLUG',
  'GITHUB_APP_CLIENT_ID',
  'GITHUB_APP_CLIENT_SECRET',
  'GITHUB_APP_PRIVATE_KEY',
  'GITHUB_APP_WEBHOOK_SECRET',
] as const;

export type GitHubAppSecretName = (typeof REQUIRED_GITHUB_SECRET_NAMES)[number];

export interface GitHubAppConfig {
  appId: string;
  slug: string;
  clientId: string;
  clientSecret: string;
  privateKey: string;
  webhookSecret: string;
  callbackUrl: string;
}

export interface GitHubConfigStatus {
  configured: boolean;
  missing: GitHubAppSecretName[];
  config: GitHubAppConfig;
}

export function normalizePrivateKeyPem(raw: string): string {
  return raw.trim().replace(/\r\n/g, '\n').replace(/\\n/g, '\n');
}

export function looksLikePrivateKeyPem(raw: string): boolean {
  const pem = normalizePrivateKeyPem(raw);
  return (
    /-----BEGIN (?:RSA )?PRIVATE KEY-----\n[\s\S]+\n-----END (?:RSA )?PRIVATE KEY-----/.test(pem)
  );
}

export function normalizeAppSlug(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/github\.com\/apps\/([a-z0-9-]+)/i);
  const slug = match ? match[1] : trimmed.replace(/^\/+|\/+$/g, '');
  return slug.toLowerCase();
}

export function inspectGitHubAppConfig(
  getEnv: (name: string) => string | undefined,
  supabaseUrl: string,
): GitHubConfigStatus {
  const appId = (getEnv('GITHUB_APP_ID') ?? '').trim();
  const slug = normalizeAppSlug(getEnv('GITHUB_APP_SLUG') ?? '');
  const clientId = (getEnv('GITHUB_APP_CLIENT_ID') ?? '').trim();
  const clientSecret = (getEnv('GITHUB_APP_CLIENT_SECRET') ?? '').trim();
  const privateKey = (getEnv('GITHUB_APP_PRIVATE_KEY') ?? '').trim();
  const webhookSecret = (getEnv('GITHUB_APP_WEBHOOK_SECRET') ?? '').trim();

  const missing: GitHubAppSecretName[] = [];
  if (!appId) missing.push('GITHUB_APP_ID');
  if (!slug) missing.push('GITHUB_APP_SLUG');
  if (!clientId) missing.push('GITHUB_APP_CLIENT_ID');
  if (!clientSecret) missing.push('GITHUB_APP_CLIENT_SECRET');
  if (!privateKey) missing.push('GITHUB_APP_PRIVATE_KEY');
  if (!webhookSecret) missing.push('GITHUB_APP_WEBHOOK_SECRET');

  const validAppId = /^\d+$/.test(appId);
  const validSlug = /^[a-z0-9-]+$/.test(slug);
  const validKey = Boolean(privateKey) && looksLikePrivateKeyPem(privateKey);

  const cleanUrl = supabaseUrl.trim().replace(/\/+$/, '');
  const callbackUrl = `${cleanUrl}/functions/v1/github-connect`;

  return {
    configured: missing.length === 0 && validAppId && validSlug && validKey,
    missing,
    config: {
      appId,
      slug,
      clientId,
      clientSecret,
      privateKey,
      webhookSecret,
      callbackUrl,
    },
  };
}

function toBase64Url(bytes: Uint8Array): string {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

const textBytes = (value: string) => new TextEncoder().encode(value);

export function createStateNonce(): string {
  return toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
}

export async function hashStateNonce(nonce: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', textBytes(nonce));
  return toBase64Url(new Uint8Array(digest));
}

export function buildGitHubInstallUrl(slug: string, nonce: string): string {
  return `https://github.com/apps/${encodeURIComponent(slug)}/installations/new?state=${encodeURIComponent(nonce)}`;
}

export function mintGitHubAppJwt(appId: string, rawPrivateKey: string, nowSec = Math.floor(Date.now() / 1000)): string {
  const header = toBase64Url(textBytes(JSON.stringify({ alg: 'RS256', typ: 'JWT' })));
  const payload = toBase64Url(textBytes(JSON.stringify({ iss: appId, iat: nowSec - 60, exp: nowSec + 540 })));
  const signingInput = `${header}.${payload}`;
  const pem = normalizePrivateKeyPem(rawPrivateKey);
  const sig = sign('RSA-SHA256', textBytes(signingInput), pem);
  return `${signingInput}.${toBase64Url(sig)}`;
}

export function verifyGitHubWebhookSignature(
  rawBody: string,
  signatureHeader: string | null | undefined,
  webhookSecret: string,
): boolean {
  const secret = webhookSecret.trim();
  const header = (signatureHeader ?? '').trim();
  if (!secret || !header.startsWith('sha256=')) return false;
  const actualHex = header.slice('sha256='.length).toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(actualHex)) return false;

  const expectedHex = createHmac('sha256', secret).update(rawBody, 'utf8').digest('hex').toLowerCase();
  const actualBuf = Buffer.from(actualHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return timingSafeEqual(actualBuf, expectedBuf);
}

export function redactGitHubSecrets(text: string): string {
  return text
    .replace(/(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)/g, '[REDACTED]')
    .replace(/-----BEGIN (?:RSA )?PRIVATE KEY-----[\s\S]*?-----END (?:RSA )?PRIVATE KEY-----/g, '[REDACTED_KEY]');
}

export function parseRateLimitHint(headers: Headers | Record<string, string> | undefined, bodyMessage?: string): string | null {
  if (!headers) return null;
  const get = (k: string) =>
    headers instanceof Headers ? headers.get(k) : headers[k] ?? headers[k.toLowerCase()];
  const remaining = get('x-ratelimit-remaining');
  const reset = get('x-ratelimit-reset');
  const msgLooksLimited = typeof bodyMessage === 'string' && /rate limit/i.test(bodyMessage);
  if (remaining === '0' || msgLooksLimited) {
    if (reset && /^\d+$/.test(reset.trim())) {
      const resetIso = new Date(Number(reset.trim()) * 1000).toISOString();
      return `GitHub API rate limit exceeded. Retry after ${resetIso}.`;
    }
    return 'GitHub API rate limit exceeded. Wait a few minutes and retry.';
  }
  return null;
}

export async function exchangeOAuthCodeForUserToken(
  config: Pick<GitHubAppConfig, 'clientId' | 'clientSecret' | 'callbackUrl'>,
  code: string,
  send: Transport = fetch,
): Promise<{ ok: true; token: string } | { ok: false; status: number; error: string }> {
  const res = await send('https://github.com/login/oauth/access_token', {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
      'User-Agent': 'aegis-grc',
    },
    body: JSON.stringify({
      client_id: config.clientId,
      client_secret: config.clientSecret,
      code,
      redirect_uri: config.callbackUrl,
    }),
  });
  const body = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok || typeof body?.access_token !== 'string' || !body.access_token || body?.error) {
    return {
      ok: false,
      status: res.ok ? 400 : res.status,
      error: redactGitHubSecrets(String(body?.error_description ?? body?.error ?? 'GitHub OAuth token exchange failed.')),
    };
  }
  return { ok: true, token: body.access_token };
}

export async function userOwnsInstallation(
  userAccessToken: string,
  installationId: number,
  send: Transport = fetch,
): Promise<{ ok: true; found: boolean } | { ok: false; status: number; error: string }> {
  for (let page = 1; page <= 50; page++) {
    const res = await send(`https://api.github.com/user/installations?per_page=100&page=${page}`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'aegis-grc',
        Authorization: `Bearer ${userAccessToken}`,
      },
    });
    const body = await res.json().catch(() => ({} as Record<string, unknown>));
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        error: redactGitHubSecrets(String(body?.message ?? `HTTP ${res.status}`)),
      };
    }
    const items = Array.isArray(body?.installations) ? body.installations : [];
    if (items.some((item: any) => Number(item?.id) === installationId)) {
      return { ok: true, found: true };
    }
    const totalCount = typeof body?.total_count === 'number' ? body.total_count : null;
    if (items.length < 100 || (totalCount !== null && page * 100 >= totalCount)) {
      return { ok: true, found: false };
    }
  }
  return { ok: true, found: false };
}

export interface GitHubInstallationDetails {
  id: number;
  appId: number;
  accountId: number | null;
  accountLogin: string;
  accountType: 'User' | 'Organization';
  repositorySelection: 'all' | 'selected';
  status: 'active' | 'suspended';
}

export async function fetchAppInstallation(
  appJwtToken: string,
  installationId: number,
  send: Transport = fetch,
): Promise<{ ok: true; installation: GitHubInstallationDetails } | { ok: false; status: number; error: string }> {
  const res = await send(`https://api.github.com/app/installations/${installationId}`, {
    method: 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'aegis-grc',
      Authorization: `Bearer ${appJwtToken}`,
    },
  });
  const body = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok || !body?.account?.login) {
    return {
      ok: false,
      status: res.status || 502,
      error: redactGitHubSecrets(String(body?.message ?? `Could not inspect GitHub installation (${res.status}).`)),
    };
  }
  return {
    ok: true,
    installation: {
      id: Number(body.id),
      appId: Number(body.app_id),
      accountId: typeof body.account?.id === 'number' ? body.account.id : null,
      accountLogin: String(body.account.login),
      accountType: body.account.type === 'Organization' ? 'Organization' : 'User',
      repositorySelection: body.repository_selection === 'selected' ? 'selected' : 'all',
      status: body.suspended_at ? 'suspended' : 'active',
    },
  };
}

export type InstallationTokenResult =
  | { ok: true; token: string; expiresAt: string | null }
  | {
      ok: false;
      status: number;
      error: string;
      installationGone: boolean;
      rateLimited: boolean;
    };

export async function mintInstallationAccessToken(
  appJwtToken: string,
  installationId: number,
  options: { repositories?: string[]; repositoryIds?: number[] } = {},
  send: Transport = fetch,
): Promise<InstallationTokenResult> {
  const payload: Record<string, unknown> = {
    permissions: {
      metadata: 'read',
      administration: 'read',
    },
  };
  if (Array.isArray(options.repositoryIds) && options.repositoryIds.length > 0) {
    payload.repository_ids = options.repositoryIds;
  } else if (Array.isArray(options.repositories) && options.repositories.length > 0) {
    payload.repositories = options.repositories;
  }

  const res = await send(`https://api.github.com/app/installations/${installationId}/access_tokens`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'aegis-grc',
      'Content-Type': 'application/json',
      Authorization: `Bearer ${appJwtToken}`,
    },
    body: JSON.stringify(payload),
  });
  const body = await res.json().catch(() => ({} as Record<string, unknown>));
  if (!res.ok || typeof body?.token !== 'string' || !body.token) {
    const rawMsg = typeof body?.message === 'string' ? body.message : `HTTP ${res.status}`;
    const rateHint = res.status === 429 || res.status === 403 ? parseRateLimitHint(res.headers, rawMsg) : null;
    const installationGone = res.status === 401 || res.status === 404;
    return {
      ok: false,
      status: res.status || 502,
      installationGone,
      rateLimited: Boolean(rateHint) || res.status === 429,
      error: rateHint
        ? rateHint
        : installationGone
          ? `GitHub installation is no longer active (HTTP ${res.status}). Reconnect GitHub in Settings.`
          : redactGitHubSecrets(rawMsg),
    };
  }
  return {
    ok: true,
    token: body.token,
    expiresAt: typeof body.expires_at === 'string' ? body.expires_at : null,
  };
}

export interface GitHubInstallationRepo {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  owner_login: string;
}

export async function listInstallationRepositories(
  installationToken: string,
  send: Transport = fetch,
): Promise<
  | { ok: true; repositories: GitHubInstallationRepo[]; repositorySelection?: 'all' | 'selected' }
  | { ok: false; status: number; error: string; installationGone: boolean; rateLimited: boolean }
> {
  const repos = new Map<number, GitHubInstallationRepo>();
  let repositorySelection: 'all' | 'selected' | undefined;
  for (let page = 1; page <= 50; page++) {
    const res = await send(`https://api.github.com/installation/repositories?per_page=100&page=${page}`, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.timeout(10000),
      headers: {
        Accept: 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
        'User-Agent': 'aegis-grc',
        Authorization: `Bearer ${installationToken}`,
      },
    });
    const body = await res.json().catch(() => ({} as Record<string, unknown>));
    if (!res.ok) {
      const rawMsg = typeof body?.message === 'string' ? body.message : `HTTP ${res.status}`;
      const rateHint = res.status === 429 || res.status === 403 ? parseRateLimitHint(res.headers, rawMsg) : null;
      const installationGone = res.status === 401 || res.status === 404;
      return {
        ok: false,
        status: res.status || 502,
        installationGone,
        rateLimited: Boolean(rateHint) || res.status === 429,
        error: rateHint ?? redactGitHubSecrets(rawMsg),
      };
    }
    if (body?.repository_selection === 'all' || body?.repository_selection === 'selected') {
      repositorySelection = body.repository_selection;
    }
    const items = Array.isArray(body?.repositories) ? body.repositories : [];
    for (const r of items) {
      if (typeof r?.id === 'number' && typeof r?.name === 'string') {
        repos.set(r.id, {
          id: r.id,
          name: r.name,
          full_name: String(r.full_name ?? `${r.owner?.login ?? ''}/${r.name}`),
          private: Boolean(r.private),
          default_branch: String(r.default_branch ?? 'main'),
          owner_login: String(r.owner?.login ?? ''),
        });
      }
    }
    const totalCount = typeof body?.total_count === 'number' ? body.total_count : null;
    if (items.length < 100 || (totalCount !== null && repos.size >= totalCount)) {
      return { ok: true, repositories: [...repos.values()], repositorySelection };
    }
  }
  return { ok: true, repositories: [...repos.values()], repositorySelection };
}

export function isPlatformOwnerEmail(email: string | null | undefined, allowListEnv: string | undefined): boolean {
  const cleanEmail = (email ?? '').trim().toLowerCase();
  if (!cleanEmail || !allowListEnv) return false;
  const allowed = allowListEnv
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean);
  return allowed.includes(cleanEmail);
}

// ---------------------------------------------------------------------------
// Testable Callback & Webhook Core Handlers
// ---------------------------------------------------------------------------

export interface CallbackStateRow {
  id: string;
  organization_id: string;
  user_id: string;
  expires_at: string;
  used_at: string | null;
}

export interface ConnectCallbackStore {
  claimState(nonceHash: string): Promise<CallbackStateRow | null>;
  isOrgAdmin(organizationId: string, userId: string): Promise<boolean>;
  findConnectionByInstallation(installationId: number): Promise<{ id: string; organization_id: string; status: string } | null>;
  upsertConnection(row: {
    organization_id: string;
    installation_id: number;
    account_id: number | null;
    account_login: string;
    account_type: 'User' | 'Organization';
    repository_selection: 'all' | 'selected';
    status: 'active' | 'suspended';
    connected_by: string;
  }): Promise<string>;
  recordAudit(entry: {
    organization_id: string;
    actor_id: string;
    action: string;
    resource_id: string;
    metadata: Record<string, unknown>;
  }): Promise<void>;
}

const htmlHeaders = {
  'Content-Type': 'text/html; charset=utf-8',
  'Cache-Control': 'no-store',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
};

function renderHtml(title: string, heading: string, body: string, status = 200): Response {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title}</title><style>body{font-family:system-ui,-apple-system,sans-serif;background:#F6F5F1;color:#0F2D52;margin:0;padding:48px 20px}main{max-width:480px;margin:0 auto;background:#fff;border:1px solid #E4E2DC;border-radius:12px;padding:28px}h1{font-size:20px;margin:0 0 10px}p{font-size:15px;line-height:1.5;margin:0;color:#334155}</style></head><body><main><h1>${heading}</h1><p>${body}</p></main></body></html>`,
    { status, headers: htmlHeaders },
  );
}

export async function handleGitHubConnectCallback(
  params: URLSearchParams,
  config: GitHubAppConfig,
  store: ConnectCallbackStore,
  send: Transport = fetch,
): Promise<Response> {
  if (params.has('error') || params.get('setup_action') === 'request') {
    return renderHtml(
      'GitHub Connection Cancelled',
      'GitHub connection incomplete',
      'Authorization was cancelled or requires organization owner approval. You can close this tab and return to AEGIS.',
      200,
    );
  }

  const code = (params.get('code') ?? '').trim();
  const rawInstallId = (params.get('installation_id') ?? '').trim();
  const state = (params.get('state') ?? '').trim();
  const installationId = Number(rawInstallId);

  if (
    !code ||
    code.length > 512 ||
    !rawInstallId ||
    !Number.isSafeInteger(installationId) ||
    installationId <= 0 ||
    String(installationId) !== rawInstallId ||
    !/^[A-Za-z0-9_-]{20,128}$/.test(state)
  ) {
    return renderHtml(
      'Invalid GitHub Callback',
      'Invalid authorization response',
      'Missing or invalid installation parameters. Return to AEGIS and restart GitHub connection.',
      400,
    );
  }

  const nonceHash = await hashStateNonce(state);
  const stateRow = await store.claimState(nonceHash);
  if (!stateRow) {
    return renderHtml(
      'Authorization Expired',
      'Link expired or already used',
      'This GitHub authorization link has expired or was already used. Return to AEGIS and tap Connect GitHub again.',
      400,
    );
  }

  const stillAdmin = await store.isOrgAdmin(stateRow.organization_id, stateRow.user_id);
  if (!stillAdmin) {
    return renderHtml(
      'Access Denied',
      'Organization admin required',
      'Only an active organization admin can connect GitHub for this organization.',
      403,
    );
  }

  let userToken: string | null = null;
  const exchanged = await exchangeOAuthCodeForUserToken(config, code, send);
  if (!exchanged.ok) {
    return renderHtml(
      'GitHub Verification Failed',
      'Could not verify GitHub session',
      'GitHub did not accept the authorization code. Return to AEGIS and try again.',
      400,
    );
  }
  userToken = exchanged.token;

  const ownership = await userOwnsInstallation(userToken, installationId, send);
  // Immediately discard user OAuth token after /user/installations verification.
  userToken = null;

  if (!ownership.ok) {
    return renderHtml(
      'GitHub Verification Failed',
      'Could not verify installation access',
      'Unable to confirm your GitHub installations right now. Return to AEGIS and try again.',
      502,
    );
  }
  if (!ownership.found) {
    return renderHtml(
      'Installation Access Denied',
      'Installation not accessible',
      'Your GitHub user account does not have access to this installation. Return to AEGIS and select an installation you own.',
      403,
    );
  }

  const jwt = mintGitHubAppJwt(config.appId, config.privateKey);
  const installRes = await fetchAppInstallation(jwt, installationId, send);
  if (!installRes.ok) {
    return renderHtml(
      'Installation Lookup Failed',
      'Could not load installation details',
      'Unable to verify the GitHub App installation. Return to AEGIS and try again.',
      502,
    );
  }

  const install = installRes.installation;
  if (String(install.appId) !== config.appId || install.id !== installationId) {
    return renderHtml(
      'Mismatched GitHub App',
      'Invalid GitHub installation',
      'This installation does not belong to the configured GitHub App.',
      403,
    );
  }

  const existing = await store.findConnectionByInstallation(installationId);
  if (existing && existing.organization_id !== stateRow.organization_id) {
    return renderHtml(
      'Installation Already Linked',
      'Already connected to another organization',
      'This GitHub App installation is already connected to a different AEGIS organization.',
      409,
    );
  }

  const connectionId = await store.upsertConnection({
    organization_id: stateRow.organization_id,
    installation_id: installationId,
    account_id: install.accountId,
    account_login: install.accountLogin,
    account_type: install.accountType,
    repository_selection: install.repositorySelection,
    status: install.status,
    connected_by: stateRow.user_id,
  });

  await store.recordAudit({
    organization_id: stateRow.organization_id,
    actor_id: stateRow.user_id,
    action: 'github_connected',
    resource_id: connectionId,
    metadata: {
      installation_id: installationId,
      account_login: install.accountLogin,
      repository_selection: install.repositorySelection,
    },
  });

  return renderHtml(
    'GitHub Connected',
    'GitHub connected',
    'GitHub connected. You can close this tab and return to AEGIS.',
    200,
  );
}

export interface WebhookStore {
  updateConnectionByInstallation(
    installationId: number,
    patch: {
      status?: 'active' | 'suspended' | 'removed';
      repository_selection?: 'all' | 'selected';
      last_verified_at?: string;
    },
  ): Promise<{ id: string; organization_id: string } | null>;
  disableSchedulesForInstallation(installationId: number): Promise<void>;
  recordWebhookAudit(entry: {
    organization_id: string;
    action: string;
    resource_id: string;
    metadata: Record<string, unknown>;
  }): Promise<void>;
}

export async function processGitHubWebhook(
  eventName: string,
  rawBody: string,
  signatureHeader: string | null | undefined,
  webhookSecret: string,
  store: WebhookStore,
): Promise<{ status: number; body: Record<string, unknown> }> {
  if (!verifyGitHubWebhookSignature(rawBody, signatureHeader, webhookSecret)) {
    return { status: 401, body: { error: 'Invalid webhook signature' } };
  }

  let payload: any = {};
  try {
    payload = JSON.parse(rawBody || '{}');
  } catch {
    return { status: 400, body: { error: 'Invalid JSON payload' } };
  }

  if (eventName === 'ping') {
    return { status: 200, body: { ok: true, pong: true } };
  }

  const installationId = Number(payload?.installation?.id);
  if (!Number.isSafeInteger(installationId) || installationId <= 0) {
    return { status: 200, body: { ok: true, ignored: true } };
  }

  const nowIso = new Date().toISOString();
  const selection = payload?.repository_selection ?? payload?.installation?.repository_selection;
  const normalizedSelection: 'all' | 'selected' | undefined =
    selection === 'all' || selection === 'selected' ? selection : undefined;

  if (eventName === 'installation') {
    const action = String(payload?.action ?? '');
    if (action === 'deleted') {
      const updated = await store.updateConnectionByInstallation(installationId, {
        status: 'removed',
        last_verified_at: nowIso,
      });
      await store.disableSchedulesForInstallation(installationId);
      if (updated) {
        await store.recordWebhookAudit({
          organization_id: updated.organization_id,
          action: 'github_webhook_installation_deleted',
          resource_id: updated.id,
          metadata: { installation_id: installationId },
        });
      }
      return { status: 200, body: { ok: true, status: 'removed' } };
    }
    if (action === 'suspend') {
      const updated = await store.updateConnectionByInstallation(installationId, {
        status: 'suspended',
        last_verified_at: nowIso,
      });
      if (updated) {
        await store.recordWebhookAudit({
          organization_id: updated.organization_id,
          action: 'github_webhook_installation_suspended',
          resource_id: updated.id,
          metadata: { installation_id: installationId },
        });
      }
      return { status: 200, body: { ok: true, status: 'suspended' } };
    }
    if (action === 'unsuspend') {
      const updated = await store.updateConnectionByInstallation(installationId, {
        status: 'active',
        ...(normalizedSelection ? { repository_selection: normalizedSelection } : {}),
        last_verified_at: nowIso,
      });
      if (updated) {
        await store.recordWebhookAudit({
          organization_id: updated.organization_id,
          action: 'github_webhook_installation_unsuspended',
          resource_id: updated.id,
          metadata: { installation_id: installationId },
        });
      }
      return { status: 200, body: { ok: true, status: 'active' } };
    }
    if (normalizedSelection) {
      await store.updateConnectionByInstallation(installationId, {
        repository_selection: normalizedSelection,
        last_verified_at: nowIso,
      });
    }
    return { status: 200, body: { ok: true, action } };
  }

  if (eventName === 'installation_repositories') {
    const updated = await store.updateConnectionByInstallation(installationId, {
      ...(normalizedSelection ? { repository_selection: normalizedSelection } : {}),
      last_verified_at: nowIso,
    });
    if (updated) {
      await store.recordWebhookAudit({
        organization_id: updated.organization_id,
        action: 'github_webhook_repositories_updated',
        resource_id: updated.id,
        metadata: {
          installation_id: installationId,
          action: payload?.action ?? null,
          repository_selection: normalizedSelection ?? null,
        },
      });
    }
    return { status: 200, body: { ok: true, repository_selection: normalizedSelection ?? null } };
  }

  return { status: 200, body: { ok: true, ignored: true } };
}

export interface CollectGitHubAppScanParams {
  connection: {
    id: string;
    installation_id: number;
    account_login: string;
    account_type: string;
    status: string;
  } | null;
  appConfig: { configured: boolean; appId: string; privateKey: string };
  owner: string;
  repo: string;
  org: string;
  repositoryId?: number;
  collectWithToken: (owner: string, repo: string, org: string, token: string) => Promise<Record<string, unknown>>;
  markConnectionRemoved: (connectionId: string) => Promise<void>;
  markConnectionVerified?: (connectionId: string) => Promise<void>;
  send?: Transport;
}

export async function collectGitHubPayloadForOrgConnection(
  params: CollectGitHubAppScanParams,
): Promise<{ rawPayload: Record<string, unknown>; statusChangedToRemoved: boolean }> {
  const fetchedAt = new Date().toISOString();
  const { connection, appConfig, owner, repo, org, repositoryId } = params;

  if (!connection) {
    return {
      statusChangedToRemoved: false,
      rawPayload: {
        provider: 'github',
        owner,
        repo,
        org,
        fetchedAt,
        fetchError: {
          status: 409,
          message: 'GitHub App is not connected for this organization. Connect GitHub in Settings.',
        },
      },
    };
  }

  if (connection.status !== 'active') {
    return {
      statusChangedToRemoved: false,
      rawPayload: {
        provider: 'github',
        owner,
        repo,
        org,
        fetchedAt,
        fetchError: {
          status: 409,
          message: `GitHub installation is ${connection.status}. Reconnect GitHub in Settings.`,
        },
      },
    };
  }

  if (!appConfig.configured) {
    return {
      statusChangedToRemoved: false,
      rawPayload: {
        provider: 'github',
        owner,
        repo,
        org,
        fetchedAt,
        fetchError: {
          status: 503,
          message: 'GitHub App credentials are unavailable on this server.',
        },
      },
    };
  }

  const jwt = mintGitHubAppJwt(appConfig.appId, appConfig.privateKey);
  const repoShortName = repo.includes('/') ? repo.split('/').pop()! : repo;
  const tokenRes = await mintInstallationAccessToken(
    jwt,
    Number(connection.installation_id),
    repositoryId && Number.isSafeInteger(repositoryId) && repositoryId > 0
      ? { repositoryIds: [repositoryId] }
      : { repositories: [repoShortName] },
    params.send ?? fetch,
  );

  if (!tokenRes.ok) {
    if (tokenRes.installationGone) {
      await params.markConnectionRemoved(connection.id);
    }
    return {
      statusChangedToRemoved: tokenRes.installationGone,
      rawPayload: {
        provider: 'github',
        owner,
        repo: repoShortName,
        org,
        fetchedAt,
        fetchError: {
          status: tokenRes.status,
          message: tokenRes.error,
        },
      },
    };
  }

  let ephemeralToken: string | null = tokenRes.token;
  try {
    const payload = await params.collectWithToken(owner, repoShortName, org, ephemeralToken);
    if (payload && typeof payload === 'object' && 'fetchError' in payload) {
      const fe: any = (payload as any).fetchError;
      const st = Number(fe?.status ?? 0);
      if (st === 401) {
        await params.markConnectionRemoved(connection.id);
        return {
          statusChangedToRemoved: true,
          rawPayload: {
            ...payload,
            fetchError: {
              status: 401,
              message: 'GitHub installation credentials were rejected (HTTP 401). Connection marked removed; reconnect GitHub in Settings.',
            },
          },
        };
      }
    } else if (params.markConnectionVerified) {
      await params.markConnectionVerified(connection.id);
    }
    return { statusChangedToRemoved: false, rawPayload: payload };
  } finally {
    ephemeralToken = null;
  }
}

