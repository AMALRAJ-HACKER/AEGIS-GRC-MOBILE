// AEGIS GRC — github-connect
//
// Manages GitHub App connection lifecycle without storing personal or installation tokens:
//   * POST status       (JWT, active org member)
//   * POST start        (JWT, active org admin) -> returns github.com/apps/<slug>/installations/new?state=...
//   * POST disconnect   (JWT, active org admin) -> marks connection removed + writes audit log
//   * POST repositories (JWT, active org member) -> lists repos with ephemeral installation token
//   * GET  callback     (no JWT, state verified) -> exchanges code once, checks /user/installations, upserts connection

import { createClient } from 'npm:@supabase/supabase-js@2.57.4';
import {
  buildGitHubInstallUrl,
  createStateNonce,
  handleGitHubConnectCallback,
  hashStateNonce,
  inspectGitHubAppConfig,
  isPlatformOwnerEmail,
  listInstallationRepositories,
  mintGitHubAppJwt,
  mintInstallationAccessToken,
  type ConnectCallbackStore,
} from '../_shared/githubConnect.ts';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Cache-Control': 'no-store',
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });

  try {
    const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').trim().replace(/\/+$/, '');
    const serviceKey = (Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '').trim();
    if (!supabaseUrl || !serviceKey) {
      return json({ error: 'Server misconfigured.' }, 500);
    }

    const admin = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { configured, missing, config } = inspectGitHubAppConfig((name) => Deno.env.get(name), supabaseUrl);

    if (req.method === 'GET') {
      if (!configured) {
        return new Response(
          '<!doctype html><html><body><p>GitHub integration is unavailable right now. Return to AEGIS.</p></body></html>',
          { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } },
        );
      }

      const store: ConnectCallbackStore = {
        async claimState(nonceHash) {
          const nowIso = new Date().toISOString();
          const { data, error } = await admin
            .from('github_connect_states')
            .update({ used_at: nowIso })
            .eq('nonce_hash', nonceHash)
            .is('used_at', null)
            .gt('expires_at', nowIso)
            .select('id, organization_id, user_id, expires_at, used_at')
            .maybeSingle();
          if (error) throw error;
          return data;
        },
        async isOrgAdmin(organizationId, userId) {
          const { data } = await admin
            .from('organization_memberships')
            .select('role')
            .eq('organization_id', organizationId)
            .eq('user_id', userId)
            .eq('status', 'active')
            .maybeSingle();
          return Boolean(data && ['super_admin', 'org_admin'].includes(data.role));
        },
        async findConnectionByInstallation(installationId) {
          const { data } = await admin
            .from('github_connections')
            .select('id, organization_id, status')
            .eq('installation_id', installationId)
            .maybeSingle();
          return data ?? null;
        },
        async upsertConnection(row) {
          const nowIso = new Date().toISOString();
          const { data, error } = await admin
            .from('github_connections')
            .upsert(
              {
                ...row,
                connected_at: nowIso,
                last_verified_at: nowIso,
                updated_at: nowIso,
              },
              { onConflict: 'organization_id' },
            )
            .select('id')
            .single();
          if (error) throw error;
          return data.id;
        },
        async recordAudit(entry) {
          await admin.from('activity_logs').insert({
            organization_id: entry.organization_id,
            actor_id: entry.actor_id,
            action: entry.action,
            resource_type: 'integration',
            resource_id: entry.resource_id,
            metadata: entry.metadata,
          });
        },
      };

      return await handleGitHubConnectCallback(new URL(req.url).searchParams, config, store);
    }

    if (req.method !== 'POST') return json({ error: 'Method not allowed' }, 405);

    const bearer = /^Bearer\s+(\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1] ?? '';
    if (!bearer) return json({ error: 'Sign in required.' }, 401);

    const { data: userData, error: userError } = await admin.auth.getUser(bearer);
    if (userError || !userData?.user) return json({ error: 'Invalid session.' }, 401);

    const body = await req.json().catch(() => ({}));
    const action = typeof body?.action === 'string' ? body.action : '';
    const organizationId = typeof body?.organization_id === 'string' ? body.organization_id.trim() : '';
    if (!organizationId || !['status', 'start', 'disconnect', 'repositories'].includes(action)) {
      return json({ error: 'Invalid request.' }, 400);
    }

    const { data: member } = await admin
      .from('organization_memberships')
      .select('role')
      .eq('organization_id', organizationId)
      .eq('user_id', userData.user.id)
      .eq('status', 'active')
      .maybeSingle();

    if (!member) return json({ error: 'Not a member of this organization.' }, 403);
    const isAdmin = ['super_admin', 'org_admin'].includes(member.role);

    if (action === 'status') {
      const [{ data: conn, error: connErr }, { data: profile }] = await Promise.all([
        admin
          .from('github_connections')
          .select('id, installation_id, account_login, account_type, repository_selection, status, connected_at, last_verified_at')
          .eq('organization_id', organizationId)
          .maybeSingle(),
        admin
          .from('profiles')
          .select('is_platform_owner')
          .eq('id', userData.user.id)
          .maybeSingle(),
      ]);
      if (connErr) throw connErr;

      const isPlatformOwner = Boolean(profile?.is_platform_owner)
        || isPlatformOwnerEmail(userData.user.email, Deno.env.get('PLATFORM_OWNER_EMAILS'));

      return json({
        configured,
        connected: Boolean(conn && conn.status === 'active'),
        installation_id: conn?.installation_id ?? null,
        account_login: conn?.account_login ?? null,
        account_type: conn?.account_type ?? null,
        repository_selection: conn?.repository_selection ?? null,
        status: conn?.status ?? null,
        connected_at: conn?.connected_at ?? null,
        last_verified_at: conn?.last_verified_at ?? null,
        missing,
        is_platform_owner: isPlatformOwner,
      });
    }

    if (action === 'start') {
      if (!isAdmin) return json({ error: 'Organization admin access is required.' }, 403);
      if (!configured) {
        return json({
          configured: false,
          missing,
          error: 'GitHub integration is unavailable right now. Contact support.',
        });
      }

      const nonce = createStateNonce();
      const nonceHash = await hashStateNonce(nonce);
      const expiresAt = new Date(Date.now() + 10 * 60_000).toISOString();
      const { error: stateErr } = await admin.from('github_connect_states').insert({
        nonce_hash: nonceHash,
        organization_id: organizationId,
        user_id: userData.user.id,
        expires_at: expiresAt,
      });
      if (stateErr) throw stateErr;

      return json({
        configured: true,
        url: buildGitHubInstallUrl(config.slug, nonce),
        expires_at: expiresAt,
      });
    }

    if (action === 'disconnect') {
      if (!isAdmin) return json({ error: 'Organization admin access is required.' }, 403);
      const nowIso = new Date().toISOString();
      const { data: updated, error: updErr } = await admin
        .from('github_connections')
        .update({ status: 'removed', updated_at: nowIso })
        .eq('organization_id', organizationId)
        .select('id, installation_id, account_login')
        .maybeSingle();
      if (updErr) throw updErr;

      await admin
        .from('scan_schedules')
        .update({ enabled: false, updated_at: nowIso })
        .eq('organization_id', organizationId);

      await admin.from('activity_logs').insert({
        organization_id: organizationId,
        actor_id: userData.user.id,
        action: 'github_disconnected',
        resource_type: 'integration',
        resource_id: updated?.id ?? organizationId,
        metadata: {
          installation_id: updated?.installation_id ?? null,
          account_login: updated?.account_login ?? null,
        },
      });

      return json({
        disconnected: true,
        status: 'removed',
        message: 'GitHub disconnected in AEGIS. To revoke access completely, also uninstall the GitHub App on GitHub.',
      });
    }

    // action === 'repositories'
    if (!configured) {
      return json({ error: 'GitHub integration is unavailable right now. Contact support.' }, 503);
    }

    const { data: conn, error: connErr } = await admin
      .from('github_connections')
      .select('id, installation_id, account_login, repository_selection, status')
      .eq('organization_id', organizationId)
      .maybeSingle();
    if (connErr) throw connErr;
    if (!conn || conn.status !== 'active') {
      return json({
        error: conn ? `GitHub connection is ${conn.status}. Reconnect GitHub.` : 'GitHub is not connected.',
        status: conn?.status ?? null,
      }, 409);
    }

    const appJwt = mintGitHubAppJwt(config.appId, config.privateKey);
    let tokenRes = await mintInstallationAccessToken(appJwt, Number(conn.installation_id));
    if (!tokenRes.ok) {
      if (tokenRes.installationGone) {
        await admin
          .from('github_connections')
          .update({ status: 'removed', updated_at: new Date().toISOString() })
          .eq('id', conn.id);
      }
      return json({ error: tokenRes.error, status: tokenRes.installationGone ? 'removed' : conn.status }, tokenRes.rateLimited ? 429 : 409);
    }

    let installToken: string | null = tokenRes.token;
    const reposRes = await listInstallationRepositories(installToken);
    installToken = null;

    if (!reposRes.ok) {
      if (reposRes.installationGone) {
        await admin
          .from('github_connections')
          .update({ status: 'removed', updated_at: new Date().toISOString() })
          .eq('id', conn.id);
      }
      return json({ error: reposRes.error, status: reposRes.installationGone ? 'removed' : conn.status }, reposRes.rateLimited ? 429 : 502);
    }

    const nowIso = new Date().toISOString();
    await admin
      .from('github_connections')
      .update({
        last_verified_at: nowIso,
        updated_at: nowIso,
        ...(reposRes.repositorySelection ? { repository_selection: reposRes.repositorySelection } : {}),
      })
      .eq('id', conn.id);

    return json({
      repositories: reposRes.repositories,
      account_login: conn.account_login,
      installation_id: conn.installation_id,
      repository_selection: reposRes.repositorySelection ?? conn.repository_selection,
    });
  } catch {
    return json({ error: 'Could not complete GitHub request.' }, 500);
  }
});
