// Environment and GitHub App helpers derived strictly from the configured Supabase URL.

export const githubProjects = {
  original: 'zcgoekrlczifaravkhjt',
  staging: 'uyfzdczotlsggptqljzl',
} as const;

export type Hosted = keyof typeof githubProjects;
export type AppEnvironment = Hosted | 'local' | 'blocked';

export function supabaseProjectRef(rawUrl: string): string | null {
  const match = rawUrl.trim().toLowerCase().match(/^https:\/\/([a-z0-9-]+)\.supabase\.co\/?$/);
  return match ? match[1] : null;
}

export function githubEnvironment(raw: string): AppEnvironment {
  const url = raw.trim().replace(/\/+$/, '').toLowerCase();
  for (const project of Object.keys(githubProjects) as Hosted[]) {
    if (url === `https://${githubProjects[project]}.supabase.co`) return project;
  }
  if (/^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(url)) return 'local';
  return 'blocked';
}

export function environmentBadge(rawUrl: string): {
  label: 'STAGING' | 'PRODUCTION' | 'LOCAL' | 'UNCONFIGURED';
  projectRef: string | null;
} {
  const ref = supabaseProjectRef(rawUrl);
  const env = githubEnvironment(rawUrl);
  if (env === 'staging') return { label: 'STAGING', projectRef: ref };
  if (env === 'original') return { label: 'PRODUCTION', projectRef: ref };
  if (env === 'local') return { label: 'LOCAL', projectRef: ref };
  return { label: 'UNCONFIGURED', projectRef: ref };
}

export function isPlatformOwner(
  email?: string | null,
  profileFlag?: boolean | null,
  allowListRaw?: string | null,
): boolean {
  if (profileFlag) return true;
  const cleanEmail = (email ?? '').trim().toLowerCase();
  if (!cleanEmail) return false;
  const list = (allowListRaw ?? process.env.EXPO_PUBLIC_PLATFORM_OWNER_EMAILS ?? '').trim();
  if (!list) return false;
  return list
    .split(',')
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .includes(cleanEmail);
}

// Public owner-only registration helper matching the BharatComply GitHub App manifest.
// Never expose this URL to customers.
export function githubRegistrationUrl(project: Hosted, publicAppUrl?: string) {
  const base = `https://${githubProjects[project]}.supabase.co`;
  const callback = `${base}/functions/v1/github-connect`;
  const webhook = `${base}/functions/v1/github-webhook`;
  const homepage = (
    publicAppUrl ??
    process.env.EXPO_PUBLIC_PUBLIC_APP_URL ??
    'https://aegisgrc.com'
  ).trim() || 'https://aegisgrc.com';

  const params = new URLSearchParams({
    name: project === 'original' ? 'AEGIS GRC' : 'BharatComply',
    url: homepage,
    description: 'Read-only repository compliance checks for AEGIS.',
    'callback_urls[]': callback,
    setup_url: callback,
    request_oauth_on_install: 'true',
    public: 'true',
    webhook_active: 'true',
    webhook_url: webhook,
    metadata: 'read',
    administration: 'read',
  });
  return 'https://github.com/settings/apps/new?' + params.toString();
}

export function githubSecretsUrl(project: Hosted) {
  return `https://supabase.com/dashboard/project/${githubProjects[project]}/functions/secrets`;
}

export function githubSecretsUrlForBackend(rawUrl: string): string | null {
  const ref = supabaseProjectRef(rawUrl);
  if (!ref) return null;
  return `https://supabase.com/dashboard/project/${ref}/functions/secrets`;
}
