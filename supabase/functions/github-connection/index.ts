import { authorizeUrl, digest, liveRepositories, newState } from '../_shared/githubApp.ts';
import { githubServer } from '../_shared/githubServer.ts';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
};
const json = (body: unknown, status = 200) => Response.json(body, { status, headers });

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return json({ error: 'POST required' }, 405);
  try {
    const { db, config, configured } = githubServer();
    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1];
    if (!bearer) return json({ error: 'Sign in required.' }, 401);
    const { data: { user }, error } = await db.auth.getUser(bearer);
    if (error || !user) return json({ error: 'Invalid session.' }, 401);
    const body = await req.json();
    const { action, organization_id: org } = body ?? {};
    if (typeof org !== 'string' || !['start', 'status', 'disconnect', 'schedule'].includes(action)
      || Object.keys(body).some(k => !['organization_id', 'action'].includes(k)
        && !(action === 'schedule' && ['schedule_id', 'enabled'].includes(k)))) {
      return json({ error: 'Invalid request.' }, 400);
    }
    const { data: member } = await db.from('organization_memberships').select('role')
      .eq('organization_id', org).eq('user_id', user.id).eq('status', 'active').maybeSingle();
    if (!member || (action !== 'status' && !['super_admin', 'org_admin'].includes(member.role))) {
      return json({ error: 'Access denied.' }, 403);
    }
    if (action === 'disconnect') {
      const { error } = await db.rpc('disconnect_github', { p_org: org });
      if (error) throw error;
      return json({ disconnected: true });
    }

    const { data: link, error: linkError } = await db.from('github_connections')
      .select('id,installation_id,account_id,account_login,connected_at').eq('organization_id', org).maybeSingle();
    // A new project may have the function before its GitHub migration.
    // Keep actions unavailable until both the database and the app are ready.
    if (['PGRST205', '42P01'].includes(linkError?.code ?? '')) {
      return json({ configured: false, linked: false, databaseRequired: true, appRequired: !configured });
    }
    if (linkError) throw linkError;
    if (!configured) return json({ configured: false, linked: !!link, appRequired: true });
    if (action === 'start') {
      const state = newState();
      const { error } = await db.from('github_link_requests').upsert({
        id: crypto.randomUUID(), organization_id: org, requested_by: user.id,
        state_hash: await digest(state), installation_id: link?.installation_id ?? null,
        expires_at: new Date(Date.now() + 15 * 60_000).toISOString(),
      }, { onConflict: 'organization_id' });
      if (error) throw error;
      // Re-authorizing an existing installation syncs the current selection.
      const url = link ? await authorizeUrl(config, state)
        : 'https://github.com/apps/' + config.slug + '/installations/new?state=' + state;
      return json({ url });
    }
    if (!link) return action === 'status' ? json({ configured, linked: false })
      : json({ error: 'Connect GitHub first.' }, 409);

    const schedules = () => db.from('scan_schedules');
    const schedulingAvailable = Boolean(Deno.env.get('SCHEDULER_SECRET'));
    if (action === 'schedule') {
      if (typeof body.enabled !== 'boolean' || typeof body.schedule_id !== 'string') {
        return json({ error: 'Invalid schedule.' }, 400);
      }
      if (body.enabled && !schedulingAvailable) return json({ error: 'Daily scans are not configured.' }, 409);
      const now = new Date().toISOString();
      const { data, error } = await schedules().update({ enabled: body.enabled, updated_at: now,
        ...(body.enabled && { next_run_at: now }) })
        .eq('organization_id', org).eq('connection_id', link.id).eq('id', body.schedule_id).select('id').maybeSingle();
      if (error || !data) return json({ error: 'Schedule unavailable.' }, 409);
      return json({ updated: true });
    }

    const status = { configured, schedulingAvailable, linked: true, account: link.account_login, connectedAt: link.connected_at };
    const live = await liveRepositories(config, link.installation_id, link.account_id).catch(() => null);
    if (!live) return json({ ...status, verified: false });
    const names = new Map(live.map(r => [r.id, r.name]));
    const { data: rows, error: repoError } = await schedules()
      .select('id,repository_id,repo,enabled,last_run_at,last_status')
      .eq('organization_id', org).eq('connection_id', link.id).order('repo');
    if (repoError) throw repoError;
    const repositories = rows.filter(r => names.get(r.repository_id) === r.repo)
      .map(({ id, repo, enabled, last_run_at, last_status }) => ({ id, repo, enabled, last_run_at, last_status }));
    return json({ ...status, verified: repositories.length > 0, repositories,
      changed: rows.length !== repositories.length || live.length !== repositories.length });
  } catch {
    return json({ error: 'Could not complete the GitHub request.' }, 500);
  }
});
