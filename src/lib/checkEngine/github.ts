export interface GitHubFetchParams {
  owner: string;
  repo: string;
  org?: string;
  token?: string;
  fetchImpl?: typeof fetch;
}

export interface GitHubCollectedPayload {
  provider: 'github';
  owner: string;
  repo: string;
  org: string;
  fetchedAt: string;
  fetchError?: { status?: number; message: string } | null;
  repoMeta?: Record<string, unknown>;
  defaultBranch?: Record<string, unknown>;
  branchProtection?: Record<string, unknown>;
  branchRules?: Record<string, unknown>;
  organization?: Record<string, unknown>;
}

export function redactGitHubSecrets(text: string): string {
  return text.replace(/(?:gh[pousr]_[A-Za-z0-9_]+|github_pat_[A-Za-z0-9_]+)/g, '[REDACTED]');
}

async function safeGetJson(
  url: string,
  headers: Record<string, string>,
  fetchFn: typeof fetch,
): Promise<{ status: number; ok: boolean; body: any; error?: string }> {
  try {
    const res = await fetchFn(url, { method: 'GET', headers });
    const body = await res.json().catch(() => ({}));
    return {
      status: res.status,
      ok: res.ok,
      body,
      error: res.ok ? undefined : redactGitHubSecrets(String(body?.message || `HTTP ${res.status}`)),
    };
  } catch (error: any) {
    return {
      status: 0,
      ok: false,
      body: null,
      error: redactGitHubSecrets(String(error?.message ?? 'Network request failed')),
    };
  }
}

/**
 * Fetches read-only GitHub repository, branch protection, branch rulesets, and
 * organization 2FA metadata. Token is used strictly in the Authorization header
 * and is NEVER placed into the returned payload or logs.
 */
export async function fetchGitHubCheckPayload(
  params: GitHubFetchParams,
): Promise<GitHubCollectedPayload> {
  const fetchFn = params.fetchImpl ?? globalThis.fetch;
  const owner = params.owner.trim();
  const repo = params.repo.trim();
  const org = (params.org ?? owner).trim();
  const fetchedAt = new Date().toISOString();

  if (!owner || !repo) {
    return {
      provider: 'github',
      owner,
      repo,
      org,
      fetchedAt,
      fetchError: { message: 'GitHub owner and repository are required.' },
    };
  }

  const trimmedToken = params.token?.trim() ?? '';
  if (!trimmedToken) {
    return {
      provider: 'github',
      owner,
      repo,
      org,
      fetchedAt,
      fetchError: {
        status: 401,
        message: 'A read-only GitHub token is required for GitHub checks (anonymous GitHub requests are disabled).',
      },
    };
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
    Authorization: `Bearer ${trimmedToken}`,
  };

  const repoRes = await safeGetJson(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    headers,
    fetchFn,
  );

  if (!repoRes.ok) {
    return {
      provider: 'github',
      owner,
      repo,
      org,
      fetchedAt,
      fetchError: { status: repoRes.status || undefined, message: repoRes.error ?? 'Failed to fetch repo' },
    };
  }

  const defaultBranchName = String(repoRes.body?.default_branch || 'main');
  const [branchRes, protectionRes, branchRulesRes, orgRes] = await Promise.all([
    safeGetJson(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(defaultBranchName)}`,
      headers,
      fetchFn,
    ),
    safeGetJson(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/branches/${encodeURIComponent(defaultBranchName)}/protection`,
      headers,
      fetchFn,
    ),
    safeGetJson(
      `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/rules/branches/${encodeURIComponent(defaultBranchName)}`,
      headers,
      fetchFn,
    ),
    safeGetJson(
      `https://api.github.com/orgs/${encodeURIComponent(org)}`,
      headers,
      fetchFn,
    ),
  ]);

  const branchProtected = branchRes.ok ? branchRes.body?.protected : undefined;
  // Never coerce a 404 on /protection into a 200; preserve the actual HTTP status.
  const branchProtection: Record<string, unknown> = protectionRes.ok
    ? {
        statusCode: protectionRes.status,
        enabled: true,
        required_pull_request_reviews: protectionRes.body?.required_pull_request_reviews ?? null,
        enforce_admins: protectionRes.body?.enforce_admins ?? null,
      }
    : {
        statusCode: protectionRes.status,
        error: protectionRes.error ?? 'Could not read branch protection.',
      };

  const branchRules: Record<string, unknown> =
    branchRulesRes.ok && Array.isArray(branchRulesRes.body)
      ? {
          statusCode: branchRulesRes.status,
          rules: branchRulesRes.body,
        }
      : {
          statusCode: branchRulesRes.status,
          error: branchRulesRes.error ?? 'Could not read branch rulesets.',
        };

  return {
    provider: 'github',
    owner,
    repo,
    org,
    fetchedAt,
    repoMeta: {
      full_name: repoRes.body?.full_name ?? `${owner}/${repo}`,
      default_branch: defaultBranchName,
      private: repoRes.body?.private ?? null,
    },
    defaultBranch: branchRes.ok
      ? {
          statusCode: branchRes.status,
          name: branchRes.body?.name ?? defaultBranchName,
          protected: branchProtected,
        }
      : {
          statusCode: branchRes.status,
          error: branchRes.error ?? 'Could not read default branch.',
        },
    branchProtection,
    branchRules,
    organization: orgRes.ok
      ? {
          statusCode: orgRes.status,
          login: orgRes.body?.login ?? org,
          two_factor_requirement_enabled: orgRes.body?.two_factor_requirement_enabled,
        }
      : {
          statusCode: orgRes.status,
          error: orgRes.error ?? 'Could not read GitHub organization.',
        },
  };
}
