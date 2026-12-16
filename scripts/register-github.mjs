// One-time GitHub App registration for the AEGIS owner, on the operator's laptop.
// No credentials in arguments, files, client responses or logs.
import { createServer } from 'node:http';
import { createPrivateKey, randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const project = 'zcgoekrlczifaravkhjt';
const base = 'https://' + project + '.supabase.co';
const callback = base + '/functions/v1/github-callback';
const origin = 'http://127.0.0.1:47631';
const cli = fileURLToPath(new URL('../node_modules/.bin/supabase', import.meta.url));
const permissions = { contents: 'read', administration: 'read', members: 'read' };
const settings = ['GITHUB_APP_ID', 'GITHUB_APP_SLUG', 'GITHUB_APP_CLIENT_ID', 'GITHUB_APP_CLIENT_SECRET', 'GITHUB_APP_PRIVATE_KEY'];
const options = {
  cwd: '/tmp', encoding: 'utf8', timeout: 35000,
  env: { ...process.env, SUPABASE_DISABLE_TELEMETRY: '1', DO_NOT_TRACK: '1' },
};

function configured() {
  const r = spawnSync(cli, ['secrets', 'list', '--remote=' + project, '--agent=no', '--output', 'json'], options);
  if (r.status !== 0) throw new Error('Unable to check setup');
  const list = JSON.parse(r.stdout);
  if (!Array.isArray(list)) throw new Error('Unexpected configuration');
  return settings.filter(k => list.some(s => s.name === k)).length;
}

function save(values) {
  if (configured() !== 0) throw new Error('GitHub settings already exist');
  // Use an anonymous pipe so the CLI can parse dotenv input without a disk file.
  const input = settings.map(k => k + "='" + values[k].replaceAll('\n', '\\n') + "'").join('\n') + '\n';
  const r = spawnSync('/bin/bash', ['-c',
    'set -o pipefail; /usr/bin/cat | "$1" secrets set --remote="$2" --agent=no --env-file /dev/stdin --yes',
    'register', cli, project], { ...options, input, stdio: ['pipe', 'ignore', 'ignore'] });
  if (r.status !== 0 || configured() !== settings.length) throw new Error('Unable to save app configuration');
}

export function appManifest() {
  return {
    name: 'AEGIS GRC', url: base,
    description: 'Read-only repository compliance checks for AEGIS.',
    redirect_url: origin + '/complete', callback_urls: [callback], setup_url: callback,
    setup_on_update: true, request_oauth_on_install: false, public: false,
    hook_attributes: { active: false, url: callback },
    default_permissions: permissions, default_events: [],
  };
}

export async function convert(code, send = fetch, store = save) {
  const r = await send('https://api.github.com/app-manifests/' + encodeURIComponent(code) + '/conversions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(18000),
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'aegis-registration', 'X-GitHub-Api-Version': '2026-03-10' },
  });
  if (r.status !== 201) throw new Error('GitHub registration failed');
  const app = await r.json();
  const valid = s => typeof s === 'string' && /^[a-zA-Z0-9._-]+$/.test(s);
  if (!Number.isSafeInteger(app.id) || app.id < 1 || !valid(app.client_id) || !valid(app.client_secret)
    || typeof app.slug !== 'string' || !/^[a-z0-9-]+$/.test(app.slug)
    || typeof app.pem !== 'string' || !/^[a-zA-Z0-9+/= \r\n-]+$/.test(app.pem)
    || createPrivateKey(app.pem).asymmetricKeyType !== 'rsa'
    || !Object.keys(permissions).every(k => app.permissions?.[k] === 'read')
    || Object.entries(app.permissions).some(([k, level]) => ![...Object.keys(permissions), 'metadata'].includes(k) || level !== 'read')) {
    throw new Error('Unexpected GitHub registration');
  }
  await store({ GITHUB_APP_ID: String(app.id), GITHUB_APP_SLUG: app.slug, GITHUB_APP_CLIENT_ID: app.client_id,
    GITHUB_APP_CLIENT_SECRET: app.client_secret, GITHUB_APP_PRIVATE_KEY: app.pem.trim().replaceAll('\r\n', '\n') });
}

function page(body) {
  return `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
  <title>AEGIS · GitHub setup</title><style>
  body{font:17px/1.55 system-ui;color:#172946;background:#f0f5fa;margin:0;padding:6vh 5vw}
  main{max-width:34rem;margin:auto;background:white;padding:clamp(22px,5vw,48px);border:1px solid #d9e2ed;border-radius:20px}
  small{font-size:13px;color:#376154;letter-spacing:1px;font-weight:bold}h1{font-size:29px;line-height:1.2}
  button{border:none;background:#143254;color:white;border-radius:10px;padding:14px 24px;font:inherit;cursor:pointer}
  </style><main><small>AEGIS &nbsp; / &nbsp; OWNER SETUP</small>${body}</main></html>`;
}

export function registrationServer(exchange = convert) {
  let attempt;
  let consumed = false;
  const server = createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action https://github.com; base-uri 'none'");
    const refuse = () => { res.statusCode = 400; res.end(page('<h1>Unable to verify setup</h1><p>Start again from the AEGIS setup page on this computer.</p>')); };
    if (req.method !== 'GET' || req.headers.host !== new URL(origin).host) return refuse();
    const url = new URL(req.url, origin);
    if (url.origin !== origin) return refuse();
    if (url.pathname === '/' && !consumed) {
      const state = randomBytes(32).toString('base64url');
      const cookie = randomBytes(32).toString('base64url');
      attempt = { state, cookie, expires: Date.now() + 15 * 60000 };
      res.setHeader('Set-Cookie', 'aegisRegistration=' + cookie + '; Path=/complete; HttpOnly; SameSite=Lax; Max-Age=900');
      const manifest = JSON.stringify(appManifest()).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
      return res.end(page(`<h1>Register GitHub for AEGIS</h1>
        <p>Sign in to the GitHub account that owns your test repositories. Choose a unique app name, then approve the private app on GitHub.</p>
        <p>AEGIS requests read access to repository metadata, contents, administration and organization members. No write permissions or webhook deliveries.</p>
        <p>This computer will save the app credentials directly to the original AEGIS project’s Supabase secrets. Keep this browser open until setup finishes.</p>
        <form action="https://github.com/settings/apps/new?state=${state}" method="post">
          <input type="hidden" name="manifest" value="${manifest}"><button>Continue to GitHub</button></form>`));
    }
    if (url.pathname === '/complete' && !consumed) {
      const code = url.searchParams.get('code');
      if (!attempt || attempt.expires <= Date.now() || url.searchParams.get('state') !== attempt.state
        || !req.headers.cookie?.split(/;\s*/).includes('aegisRegistration=' + attempt.cookie)
        || !code || !/^[a-zA-Z0-9_-]{1,256}$/.test(code)) return refuse();
      consumed = true;
      attempt = undefined;
      res.setHeader('Set-Cookie', 'aegisRegistration=; Path=/complete; HttpOnly; SameSite=Lax; Max-Age=0');
      try {
        await exchange(code);
        res.end(page('<h1>GitHub App registered</h1><p>Return to AEGIS and choose Settings → Integrations → Connect GitHub. Select the repositories and approve access.</p>'));
      } catch {
        res.statusCode = 502;
        res.end(page('<h1>Setup incomplete</h1><p>Check GitHub Developer Settings and Supabase before retrying. Do not share any keys or codes.</p>'));
      } finally {
        server.close();
      }
      return;
    }
    return refuse();
  });
  return server;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    if (configured() !== 0) throw new Error('Already configured');
    const server = registrationServer();
    server.on('error', () => { console.error('Local registration server unavailable.'); process.exitCode = 1; });
    server.listen(47631, '127.0.0.1', () => console.log('Open ' + origin + ' on this computer. Registration closes in 45 minutes.'));
    setTimeout(() => server.close(), 45 * 60000).unref();
  } catch {
    console.error('Check your Supabase CLI login and existing GitHub configuration before starting setup.');
    process.exitCode = 1;
  }
}
