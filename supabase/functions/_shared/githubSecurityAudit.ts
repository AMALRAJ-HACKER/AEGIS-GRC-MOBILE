// GitHub repository security audit — shared by the browser and Edge Functions.
// Plain TypeScript with no imports, Deno or DOM globals.

export interface CheckDecision {
  result: 'pass' | 'fail' | 'unknown';
  reason: string;
}

export function redactGitHubSecrets(text: string): string {
  return text.replace(/(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)/g, '[REDACTED]');
}

/**
 * GitHub repository security hygiene (source: "github_security").
 * Read-only collector + pure evaluators. Unreadable data (e.g. a token
 * without admin scope) always evaluates to "unknown", never "pass".
 */

export type GitHubSecurityCheckId =
  | 'gh-secret-scanning'
  | 'gh-push-protection'
  | 'gh-dependabot-alerts'
  | 'gh-no-critical-vulns'
  | 'gh-dependabot-config'
  | 'gh-security-policy'
  | 'gh-codeowners'
  | 'gh-force-push-blocked'
  | 'gh-actions-readonly-token';

interface Section {
  statusCode: number;
  error?: string;
}

export interface GitHubSecurityPayload {
  provider: 'github_security';
  owner: string;
  repo: string;
  fetchedAt: string;
  fetchError?: { status?: number; message: string } | null;
  repoMeta?: { full_name: string; default_branch: string; private: boolean | null; is_admin: boolean | null };
  securityAndAnalysis?: Record<string, string | null> | null;
  vulnerabilityAlerts?: Section & { enabled?: boolean };
  dependabotAlerts?: Section & { openCriticalHigh?: number; truncated?: boolean };
  files?: { root: string[]; github: string[]; docs: string[]; workflows: boolean; statusCode: number; error?: string };
  branchProtection?: Section & { allow_force_pushes?: boolean | null };
  branchRules?: Section & { types?: string[] };
  workflowPermissions?: Section & { default_workflow_permissions?: string | null };
}

type FetchFn = typeof fetch;

async function getJson(url: string, headers: Record<string, string>, fetchFn: FetchFn) {
  try {
    const res = await fetchFn(url, { headers });
    const body = res.status === 204 ? null : await res.json().catch(() => null);
    const rateLimited = (res.status === 403 || res.status === 429)
      && (res.headers.get('x-ratelimit-remaining') === '0' || /rate limit/i.test(String(body?.message ?? '')));
    const resetEpoch = Number(res.headers.get('x-ratelimit-reset'));
    return {
      status: res.status,
      ok: res.ok,
      body,
      rateLimited,
      resetAt: Number.isFinite(resetEpoch) && resetEpoch > 0 ? new Date(resetEpoch * 1000).toISOString() : null,
      error: res.ok ? undefined : redactGitHubSecrets(String(body?.message ?? `HTTP ${res.status}`)),
    };
  } catch (e: any) {
    return { status: 0, ok: false, body: null, rateLimited: false, resetAt: null, error: redactGitHubSecrets(String(e?.message ?? 'Network request failed')) };
  }
}

/** Message for GitHub's rate limit (60 requests/hour per IP without a token, 5,000 with one). */
export function rateLimitMessage(hasToken: boolean, resetAt: string | null): string {
  const when = resetAt ? ` It resets at ${new Date(resetAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : '';
  return hasToken
    ? `GitHub API rate limit reached for this token.${when}`
    : `GitHub allows 60 requests per hour without a token, and that limit is used up.${when} Add a token to get 5,000 requests per hour (any token works for public repositories).`;
}

export function githubHeaders(token?: string): Record<string, string> {
  const headers: Record<string, string> = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token?.trim()) headers.Authorization = `Bearer ${token.trim()}`;
  return headers;
}

export async function fetchGitHubSecurityPayload(params: { owner: string; repo: string; token?: string; fetchImpl?: FetchFn }): Promise<GitHubSecurityPayload> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const owner = params.owner.trim();
  const repo = params.repo.trim();
  const fetchedAt = new Date().toISOString();
  if (!owner || !repo) return { provider: 'github_security', owner, repo, fetchedAt, fetchError: { message: 'GitHub owner and repository are required.' } };

  const h = githubHeaders(params.token);
  const base = `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`;
  const repoRes = await getJson(base, h, fetchFn);
  const hasToken = !!params.token?.trim();
  if (!repoRes.ok) {
    const message = repoRes.rateLimited ? rateLimitMessage(hasToken, repoRes.resetAt) : (repoRes.error ?? 'Failed to fetch repository');
    return { provider: 'github_security', owner, repo, fetchedAt, fetchError: { status: repoRes.status || undefined, message } };
  }
  const branch = String(repoRes.body?.default_branch || 'main');
  const b = encodeURIComponent(branch);

  // Without a token GitHub always refuses the admin-only endpoints, so skip them
  // and spend the 60/hour anonymous budget on calls that can succeed (5 per scan).
  const skipped = Promise.resolve({ status: 401, ok: false, body: null, rateLimited: false, resetAt: null, error: 'Requires a GitHub token.' });
  const adminOnly = (url: string) => (hasToken ? getJson(url, h, fetchFn) : skipped);

  const [vuln, alerts, root, gh, docs, prot, rules, wfPerm] = await Promise.all([
    adminOnly(`${base}/vulnerability-alerts`),
    adminOnly(`${base}/dependabot/alerts?state=open&severity=critical,high&per_page=100`),
    getJson(`${base}/contents/`, h, fetchFn),
    getJson(`${base}/contents/.github`, h, fetchFn),
    getJson(`${base}/contents/docs`, h, fetchFn),
    adminOnly(`${base}/branches/${b}/protection`),
    getJson(`${base}/rules/branches/${b}`, h, fetchFn),
    adminOnly(`${base}/actions/permissions/workflow`),
  ]);

  const limited = [root, gh, docs, rules, vuln, alerts, prot, wfPerm].find((r) => r.rateLimited);
  if (limited) {
    return { provider: 'github_security', owner, repo, fetchedAt, fetchError: { status: limited.status, message: rateLimitMessage(hasToken, limited.resetAt) } };
  }

  const names = (r: { ok: boolean; body: any }) => (r.ok && Array.isArray(r.body) ? r.body.map((f: any) => String(f?.name ?? '')).filter(Boolean) : []);
  const sa = repoRes.body?.security_and_analysis;

  return {
    provider: 'github_security',
    owner,
    repo,
    fetchedAt,
    repoMeta: {
      full_name: String(repoRes.body?.full_name ?? `${owner}/${repo}`),
      default_branch: branch,
      private: typeof repoRes.body?.private === 'boolean' ? repoRes.body.private : null,
      is_admin: typeof repoRes.body?.permissions?.admin === 'boolean' ? repoRes.body.permissions.admin : null,
    },
    securityAndAnalysis: sa && typeof sa === 'object'
      ? Object.fromEntries(Object.entries(sa).map(([k, v]: [string, any]) => [k, typeof v?.status === 'string' ? v.status : null]))
      : null,
    vulnerabilityAlerts: { statusCode: vuln.status, enabled: vuln.status === 204 ? true : vuln.status === 404 ? false : undefined, error: vuln.status === 204 ? undefined : vuln.error },
    dependabotAlerts: alerts.ok && Array.isArray(alerts.body)
      ? { statusCode: alerts.status, openCriticalHigh: alerts.body.length, truncated: alerts.body.length >= 100 }
      : { statusCode: alerts.status, error: alerts.error },
    files: {
      statusCode: root.status,
      error: root.ok ? undefined : root.error,
      root: names(root),
      github: names(gh),
      docs: names(docs),
      workflows: names(gh).includes('workflows'),
    },
    branchProtection: prot.ok
      ? { statusCode: prot.status, allow_force_pushes: typeof prot.body?.allow_force_pushes?.enabled === 'boolean' ? prot.body.allow_force_pushes.enabled : null }
      : { statusCode: prot.status, error: prot.error },
    branchRules: rules.ok && Array.isArray(rules.body)
      ? { statusCode: rules.status, types: rules.body.map((r: any) => String(r?.type ?? '')) }
      : { statusCode: rules.status, error: rules.error },
    workflowPermissions: wfPerm.ok
      ? { statusCode: wfPerm.status, default_workflow_permissions: wfPerm.body?.default_workflow_permissions ?? null }
      : { statusCode: wfPerm.status, error: wfPerm.error },
  };
}

// ---------------------------------------------------------------------------
// Evaluators
// ---------------------------------------------------------------------------

const isObj = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);
const unknown = (reason: string): CheckDecision => ({ result: 'unknown', reason });
const ADMIN_HINT = 'This needs a token with admin access to the repository.';

const hasFile = (list: unknown, re: RegExp) => Array.isArray(list) && list.some((n) => re.test(String(n)));

export function evaluateGitHubSecurity(id: GitHubSecurityCheckId, input: unknown): CheckDecision {
  if (!isObj(input) || input.provider !== 'github_security') return unknown('GitHub security payload is missing or invalid.');
  if (isObj(input.fetchError)) return unknown(`Repository could not be read (${input.fetchError.status ? `HTTP ${input.fetchError.status}: ` : ''}${input.fetchError.message}).`);

  const sa = isObj(input.securityAndAnalysis) ? input.securityAndAnalysis : null;
  const files = isObj(input.files) ? input.files : null;

  switch (id) {
    case 'gh-secret-scanning': {
      const s = sa?.secret_scanning;
      if (s === 'enabled') return { result: 'pass', reason: 'Secret scanning is enabled.' };
      if (s === 'disabled') return { result: 'fail', reason: 'Secret scanning is disabled; leaked credentials will not be detected.' };
      return unknown(`Secret scanning status is not visible. ${ADMIN_HINT}`);
    }
    case 'gh-push-protection': {
      const s = sa?.secret_scanning_push_protection;
      if (s === 'enabled') return { result: 'pass', reason: 'Push protection blocks commits that contain secrets.' };
      if (s === 'disabled') return { result: 'fail', reason: 'Push protection is disabled; secrets can be pushed to the repository.' };
      return unknown(`Push protection status is not visible. ${ADMIN_HINT}`);
    }
    case 'gh-dependabot-alerts': {
      const v = input.vulnerabilityAlerts;
      if (!isObj(v)) return unknown('Dependabot alert status was not collected.');
      if (v.enabled === true) return { result: 'pass', reason: 'Dependabot vulnerability alerts are enabled.' };
      // A 404 is only trustworthy when we know the caller is an admin.
      if (v.enabled === false && input.repoMeta?.is_admin === true) return { result: 'fail', reason: 'Dependabot vulnerability alerts are disabled.' };
      return unknown(`Dependabot alert status is not readable (HTTP ${v.statusCode}). ${ADMIN_HINT}`);
    }
    case 'gh-no-critical-vulns': {
      const a = input.dependabotAlerts;
      if (!isObj(a) || typeof a.openCriticalHigh !== 'number') {
        return unknown(`Open Dependabot alerts are not readable (HTTP ${isObj(a) ? a.statusCode : '—'}). The token needs the "Dependabot alerts: read" permission and alerts must be enabled.`);
      }
      if (a.openCriticalHigh === 0) return { result: 'pass', reason: 'No open critical or high severity dependency vulnerabilities.' };
      return { result: 'fail', reason: `${a.openCriticalHigh}${a.truncated ? '+' : ''} open critical/high severity dependency vulnerabilities.` };
    }
    case 'gh-dependabot-config': {
      if (!files || files.statusCode >= 400) return unknown('Repository files could not be listed.');
      return hasFile(files.github, /^dependabot\.ya?ml$/i)
        ? { result: 'pass', reason: 'Automated dependency updates are configured (.github/dependabot.yml).' }
        : { result: 'fail', reason: 'No .github/dependabot.yml; dependencies are not updated automatically.' };
    }
    case 'gh-security-policy': {
      if (!files || files.statusCode >= 400) return unknown('Repository files could not be listed.');
      const re = /^security\.(md|txt|rst)$/i;
      return hasFile(files.root, re) || hasFile(files.github, re) || hasFile(files.docs, re)
        ? { result: 'pass', reason: 'A security policy (SECURITY.md) tells people how to report vulnerabilities.' }
        : { result: 'fail', reason: 'No SECURITY.md; there is no documented way to report vulnerabilities.' };
    }
    case 'gh-codeowners': {
      if (!files || files.statusCode >= 400) return unknown('Repository files could not be listed.');
      return hasFile(files.root, /^CODEOWNERS$/) || hasFile(files.github, /^CODEOWNERS$/) || hasFile(files.docs, /^CODEOWNERS$/)
        ? { result: 'pass', reason: 'CODEOWNERS assigns accountable reviewers to code changes.' }
        : { result: 'fail', reason: 'No CODEOWNERS file; nobody is accountable for reviewing changes.' };
    }
    case 'gh-force-push-blocked': {
      const rules = input.branchRules;
      const prot = input.branchProtection;
      if (isObj(rules) && Array.isArray(rules.types) && rules.types.includes('non_fast_forward')) {
        return { result: 'pass', reason: 'A ruleset blocks force pushes to the default branch.' };
      }
      if (isObj(prot) && prot.statusCode === 200) {
        return prot.allow_force_pushes === false
          ? { result: 'pass', reason: 'Branch protection blocks force pushes to the default branch.' }
          : prot.allow_force_pushes === true
            ? { result: 'fail', reason: 'Branch protection allows force pushes; history can be rewritten.' }
            : unknown('Force-push setting is not readable.');
      }
      // GitHub also answers 404 to non-admins, so only trust it for an admin token.
      if (isObj(prot) && prot.statusCode === 404 && input.repoMeta?.is_admin === true && isObj(rules) && Array.isArray(rules.types)) {
        return { result: 'fail', reason: 'Default branch has no protection, so force pushes are allowed.' };
      }
      return unknown(`Branch protection is not readable. ${ADMIN_HINT}`);
    }
    case 'gh-actions-readonly-token': {
      const w = input.workflowPermissions;
      if (!isObj(w) || w.statusCode !== 200) return unknown(`GitHub Actions settings are not readable. ${ADMIN_HINT}`);
      if (w.default_workflow_permissions === 'read') return { result: 'pass', reason: 'GITHUB_TOKEN is read-only by default in workflows.' };
      if (w.default_workflow_permissions === 'write') return { result: 'fail', reason: 'GITHUB_TOKEN has write access by default; a compromised workflow can modify the repo.' };
      return unknown('Default workflow permission is not set.');
    }
    default:
      return unknown(`Unknown GitHub security check "${id}".`);
  }
}

// ---------------------------------------------------------------------------
// "Fix with PR" templates
// ---------------------------------------------------------------------------

export interface FixFile {
  path: string;
  content: string;
  title: string;
  body: string;
}

const ECOSYSTEMS: { file: RegExp; ecosystem: string }[] = [
  { file: /^package\.json$/, ecosystem: 'npm' },
  { file: /^(requirements.*\.txt|pyproject\.toml|Pipfile)$/, ecosystem: 'pip' },
  { file: /^go\.mod$/, ecosystem: 'gomod' },
  { file: /^Gemfile$/, ecosystem: 'bundler' },
  { file: /^pom\.xml$/, ecosystem: 'maven' },
  { file: /^build\.gradle(\.kts)?$/, ecosystem: 'gradle' },
  { file: /^Cargo\.toml$/, ecosystem: 'cargo' },
  { file: /^composer\.json$/, ecosystem: 'composer' },
  { file: /^Dockerfile$/, ecosystem: 'docker' },
  { file: /^pubspec\.yaml$/, ecosystem: 'pub' },
];

export const FIXABLE_GITHUB_CHECKS: readonly GitHubSecurityCheckId[] = ['gh-dependabot-config', 'gh-security-policy', 'gh-codeowners'];

const PR_FOOTER = '\n\n---\nOpened by AEGIS GRC automated compliance checks.';

export function buildGitHubFix(id: GitHubSecurityCheckId, payload: GitHubSecurityPayload, opts: { contactEmail?: string; owners?: string } = {}): FixFile | null {
  const root = payload.files?.root ?? [];
  if (id === 'gh-dependabot-config') {
    const ecosystems = Array.from(new Set(ECOSYSTEMS.filter((e) => root.some((f) => e.file.test(f))).map((e) => e.ecosystem)));
    if (payload.files?.workflows) ecosystems.push('github-actions');
    if (!ecosystems.length) ecosystems.push('github-actions');
    const updates = ecosystems
      .map((e) => `  - package-ecosystem: "${e}"\n    directory: "/"\n    schedule:\n      interval: "weekly"\n    open-pull-requests-limit: 5`)
      .join('\n');
    return {
      path: '.github/dependabot.yml',
      content: `version: 2\nupdates:\n${updates}\n`,
      title: 'chore(security): enable Dependabot version updates',
      body: `Adds automated weekly dependency updates for: ${ecosystems.join(', ')}.\n\nSatisfies vulnerability-management controls (SOC 2 CC7.1, ISO 27001 A.8.8).${PR_FOOTER}`,
    };
  }
  if (id === 'gh-security-policy') {
    const email = opts.contactEmail?.trim() || `security@${payload.owner.toLowerCase()}.com`;
    return {
      path: 'SECURITY.md',
      content: `# Security Policy\n\n## Reporting a Vulnerability\n\nPlease report security vulnerabilities privately to **${email}**.\nDo not open public issues for security problems.\n\nWe aim to acknowledge reports within 2 business days and to provide a\nremediation timeline within 10 business days.\n\n## Supported Versions\n\nOnly the latest release on the \`${payload.repoMeta?.default_branch ?? 'main'}\` branch receives security fixes.\n`,
      title: 'docs(security): add vulnerability disclosure policy',
      body: `Adds SECURITY.md with a private reporting channel (${email}).\n\nSatisfies external communication / incident reporting controls (SOC 2 CC2.3, ISO 27001 A.6.8).${PR_FOOTER}`,
    };
  }
  if (id === 'gh-codeowners') {
    const owners = (opts.owners?.trim() || `@${payload.owner}`).split(/[\s,]+/).filter(Boolean).map((o) => (o.startsWith('@') ? o : `@${o}`)).join(' ');
    return {
      path: '.github/CODEOWNERS',
      content: `# Every change requires review from a code owner.\n* ${owners}\n\n# Security-sensitive paths\n/.github/ ${owners}\n`,
      title: 'chore(security): add CODEOWNERS',
      body: `Assigns ${owners} as code owners so every change has an accountable reviewer.\n\nSatisfies change-management controls (SOC 2 CC8.1, ISO 27001 A.8.32). Enable "Require review from Code Owners" in branch protection to enforce it.${PR_FOOTER}`,
    };
  }
  return null;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** UTF-8 → base64 without btoa (consistent across browsers, Deno and test DOMs). */
export function toBase64Utf8(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b = 0, c = 0] = [bytes[i], bytes[i + 1], bytes[i + 2]];
    const n = (a << 16) | (b << 8) | c;
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : '=';
    out += i + 2 < bytes.length ? B64[n & 63] : '=';
  }
  return out;
}

/**
 * Opens a pull request that adds `fix.path`. Needs a token with
 * "Contents: write" and "Pull requests: write" on the repository.
 */
export async function openGitHubFixPr(params: { owner: string; repo: string; token: string; baseBranch: string; checkId: string; fix: FixFile; fetchImpl?: FetchFn }): Promise<{ url: string; number: number }> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const h = { ...githubHeaders(params.token), 'Content-Type': 'application/json' };
  const base = `https://api.github.com/repos/${encodeURIComponent(params.owner)}/${encodeURIComponent(params.repo)}`;
  const call = async (url: string, init: RequestInit = {}) => {
    const res = await fetchFn(url, { ...init, headers: h });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(redactGitHubSecrets(`GitHub ${res.status}: ${body?.message ?? 'request failed'}`));
    return body;
  };

  const ref = await call(`${base}/git/ref/heads/${encodeURIComponent(params.baseBranch)}`);
  const branch = `aegis/fix-${params.checkId}-${Date.now().toString(36)}`;
  await call(`${base}/git/refs`, { method: 'POST', body: JSON.stringify({ ref: `refs/heads/${branch}`, sha: ref?.object?.sha }) });
  await call(`${base}/contents/${params.fix.path.split('/').map(encodeURIComponent).join('/')}`, {
    method: 'PUT',
    body: JSON.stringify({ message: params.fix.title, content: toBase64Utf8(params.fix.content), branch }),
  });
  const pr = await call(`${base}/pulls`, {
    method: 'POST',
    body: JSON.stringify({ title: params.fix.title, head: branch, base: params.baseBranch, body: params.fix.body }),
  });
  return { url: String(pr?.html_url ?? ''), number: Number(pr?.number ?? 0) };
}
