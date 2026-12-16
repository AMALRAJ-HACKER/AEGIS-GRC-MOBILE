import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import { allowedBackend, type Config } from './githubApp.ts';

function normalizeSlug(raw: string): string {
  const trimmed = raw.trim();
  const match = trimmed.match(/github\.com\/apps\/([a-z0-9-]+)/i);
  const slug = match ? match[1] : trimmed.replace(/^\/+|\/+$/g, '');
  return slug.toLowerCase();
}

export function githubServer() {
  const url = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
  if (!allowedBackend(url)) throw new Error('Unsupported GitHub backend');
  const db = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const config: Config = {
    appId: (Deno.env.get('GITHUB_APP_ID') ?? '').trim(),
    privateKey: (Deno.env.get('GITHUB_APP_PRIVATE_KEY') ?? '').trim(),
    slug: normalizeSlug(Deno.env.get('GITHUB_APP_SLUG') ?? ''),
    clientId: (Deno.env.get('GITHUB_APP_CLIENT_ID') ?? '').trim(),
    clientSecret: (Deno.env.get('GITHUB_APP_CLIENT_SECRET') ?? '').trim(),
    callback: (url.startsWith('http:') ? 'http://127.0.0.1:54321' : url) + '/functions/v1/github-callback',
  };
  const configured = Boolean(/^\d+$/.test(config.appId) && /^[a-z0-9-]+$/.test(config.slug)
    && config.privateKey && config.clientId && config.clientSecret);
  return { db, config, configured };
}
