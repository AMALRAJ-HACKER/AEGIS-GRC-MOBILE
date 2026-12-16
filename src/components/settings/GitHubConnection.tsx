import { useEffect, useState } from 'react';
import { Alert, AppState, Linking, Pressable, Text, View } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { colors, fontFamilies, touchTarget } from '@/lib/design-tokens';
import { supabase, supabaseUrl } from '@/lib/supabase';
import {
  environmentBadge,
  githubEnvironment,
  githubRegistrationUrl,
  githubSecretsUrlForBackend,
  isPlatformOwner,
} from '@/lib/githubEnvironment';

type ConnectionStatusValue = 'active' | 'suspended' | 'removed' | null;

type GitHubStatus = {
  configured: boolean;
  connected: boolean;
  installation_id: number | null;
  account_login: string | null;
  account_type: string | null;
  repository_selection: 'all' | 'selected' | null;
  status: ConnectionStatusValue;
  connected_at: string | null;
  last_verified_at: string | null;
  missing: string[];
  is_platform_owner?: boolean;
};

type RepoItem = {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  default_branch: string;
  owner_login: string;
};

// Developer fallback is strictly hidden and off by default.
const SHOW_DEV_TOKEN_FORM = process.env.EXPO_PUBLIC_ENABLE_DEV_TOKEN_FALLBACK === 'true';
const INSTALL_URL_RE = /^https:\/\/github\.com\/apps\/[a-z0-9-]+\/installations\/new\?state=/i;
const POLL_INTERVAL_MS = 3000;
const POLL_MAX_DURATION_MS = 120_000;

const environment = githubEnvironment(supabaseUrl);
const allowed = environment !== 'blocked';
const muted = { fontSize: 13, lineHeight: 19, color: colors.textMuted };
const heading = { fontSize: 15, fontWeight: '800', color: colors.navy } as const;

async function invokeConnect(
  orgId: string,
  action: 'status' | 'start' | 'disconnect' | 'repositories',
) {
  if (!allowed) throw new Error('Backend URL is not configured.');
  const { data, error } = await supabase.functions.invoke('github-connect', {
    body: { organization_id: orgId, action },
  });
  if (error) {
    const status = (error as { context?: { status?: number } }).context?.status;
    const envLabel = environmentBadge(supabaseUrl).label;
    if (status === 401) throw new Error('Your session expired. Sign out and sign back in.');
    if (status === 403) throw new Error('Organization admin access is required to manage GitHub.');
    if (status === 404) throw new Error(`GitHub service is not deployed on ${envLabel}.`);
    throw new Error(
      status
        ? `GitHub integration unavailable (${envLabel}, HTTP ${status}).`
        : `GitHub integration unavailable (${envLabel}).`,
    );
  }
  if (!data) throw new Error('GitHub integration is unavailable right now.');
  return data;
}

export function GitHubConnection({
  orgId,
  userId,
  userEmail,
  isPlatformOwnerFlag,
  admin,
}: {
  orgId: string;
  userId: string;
  userEmail?: string | null;
  isPlatformOwnerFlag?: boolean | null;
  admin: boolean;
}) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState('');
  const [connecting, setConnecting] = useState<{ startedAt: number; prevConnectedAt?: string | null } | null>(null);
  const [message, setMessage] = useState('');
  const [scanSummary, setScanSummary] = useState('');

  const { data: status, refetch, isLoading, isFetching, isError, error: statusError } = useQuery<GitHubStatus>({
    queryKey: ['githubConnect', environment, orgId, userId],
    queryFn: () => invokeConnect(orgId, 'status'),
    enabled: allowed && !!orgId,
    retry: false,
    gcTime: 0,
  });

  const connState: ConnectionStatusValue = status?.status ?? null;
  const isActive = Boolean(status?.configured && status.connected && connState === 'active');
  const isSuspendedOrRemoved = Boolean(status?.configured && (connState === 'suspended' || connState === 'removed'));
  const ownerVisible = Boolean(
    status?.is_platform_owner || isPlatformOwner(userEmail, isPlatformOwnerFlag),
  );

  const {
    data: repoList,
    refetch: refetchRepos,
    isFetching: fetchingRepos,
  } = useQuery<{ repositories: RepoItem[] }>({
    queryKey: ['githubRepos', environment, orgId, status?.installation_id],
    queryFn: () => invokeConnect(orgId, 'repositories'),
    enabled: allowed && isActive,
    retry: false,
  });

  // Immediately refresh when user returns from GitHub browser authorization.
  useEffect(() => {
    if (!allowed) return;
    const sub = AppState.addEventListener('change', (nextState) => {
      if (nextState === 'active') {
        void refetch();
      }
    });
    return () => sub.remove();
  }, [refetch]);

  // While connecting, poll every 3 seconds for up to 2 minutes until active.
  useEffect(() => {
    if (!connecting) return;
    if (isActive && status?.connected_at !== connecting.prevConnectedAt) {
      setConnecting(null);
      setMessage('');
      void refetchRepos();
      return;
    }
    const elapsed = Date.now() - connecting.startedAt;
    if (elapsed >= POLL_MAX_DURATION_MS) {
      setConnecting(null);
      return;
    }
    const interval = setInterval(() => {
      if (AppState.currentState === 'active') void refetch();
    }, POLL_INTERVAL_MS);
    const timeout = setTimeout(() => {
      setConnecting(null);
    }, Math.max(0, POLL_MAX_DURATION_MS - elapsed));

    return () => {
      clearInterval(interval);
      clearTimeout(timeout);
    };
  }, [connecting, isActive, status?.connected_at, refetch, refetchRepos]);

  async function perform(actionKey: string, work: () => Promise<void>) {
    if (busy || !allowed) return;
    setBusy(actionKey);
    setMessage('');
    try {
      await work();
    } catch (err: any) {
      setConnecting(null);
      setMessage(err?.message ?? 'Could not complete GitHub action. Refresh status and try again.');
    } finally {
      setBusy('');
    }
  }

  const startInstall = () =>
    perform('start', async () => {
      if (!admin) throw new Error('Organization admin access is required to connect GitHub.');
      const res = await invokeConnect(orgId, 'start');
      if (res.configured === false) {
        await refetch();
        setMessage('GitHub integration is unavailable right now. Contact support.');
        return;
      }
      if (typeof res.url !== 'string' || !INSTALL_URL_RE.test(res.url)) {
        throw new Error('Server returned an unexpected GitHub authorization URL.');
      }
      setConnecting({ startedAt: Date.now(), prevConnectedAt: status?.connected_at });
      await Linking.openURL(res.url);
    });

  const disconnect = () =>
    Alert.alert(
      'Disconnect GitHub?',
      'This removes the active link in AEGIS and stops daily scans. To revoke repository permissions completely, also uninstall the app on GitHub.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Disconnect',
          style: 'destructive',
          onPress: () =>
            perform('disconnect', async () => {
              const res = await invokeConnect(orgId, 'disconnect');
              setConnecting(null);
              setScanSummary('');
              await refetch();
              if (res?.message) setMessage(res.message);
            }),
        },
      ],
    );

  const runRepoScan = (repo: RepoItem) =>
    perform(`scan:${repo.id}`, async () => {
      if (!admin) throw new Error('Organization admin access is required to run checks.');
      setScanSummary('');
      const { data, error } = await supabase.functions.invoke('run-compliance-checks', {
        body: {
          organization_id: orgId,
          source: 'github',
          github: {
            owner: repo.owner_login || status?.account_login,
            repo: repo.name,
            org: status?.account_login || repo.owner_login,
            repository_id: repo.id,
          },
        },
      });
      if (error || !data?.results) {
        throw new Error('Could not complete GitHub scan. Refresh connection status and retry.');
      }
      const counts = (data.results as Array<{ result: string }>).reduce(
        (acc, r) => {
          if (r.result === 'pass') acc.pass++;
          else if (r.result === 'fail') acc.fail++;
          else acc.unknown++;
          return acc;
        },
        { pass: 0, fail: 0, unknown: 0 },
      );
      setScanSummary(`${repo.full_name}: ${counts.pass} pass · ${counts.fail} fail · ${counts.unknown} unknown`);
      await Promise.all([
        refetch(),
        qc.invalidateQueries({ queryKey: ['checkResults'] }),
        qc.invalidateQueries({ queryKey: ['evidence'] }),
        qc.invalidateQueries({ queryKey: ['notifs'] }),
        qc.invalidateQueries({ queryKey: ['activity'] }),
      ]);
    });

  const openChooseRepos = async () => {
    if (!status?.installation_id) return;
    await Linking.openURL(`https://github.com/settings/installations/${status.installation_id}`);
  };

  const badgeLabel = isLoading
    ? 'Checking'
    : isError || !status
      ? 'Unavailable'
      : !status.configured
        ? 'Unavailable'
        : isActive
          ? 'Connected'
          : connState === 'suspended'
            ? 'Suspended'
            : connState === 'removed'
              ? 'Removed'
              : connecting
                ? 'Connecting'
                : 'Not connected';

  const badgeTone = isActive
    ? 'success'
    : isError || !status?.configured || connState === 'suspended' || connState === 'removed'
      ? 'warning'
      : 'default';

  const secretsUrl = githubSecretsUrlForBackend(supabaseUrl);

  return (
    <Card style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <Text style={heading}>GitHub</Text>
        <Badge label={badgeLabel} tone={badgeTone} />
      </View>

      {!allowed ? (
        <Text style={muted}>GitHub integration is unavailable on this backend.</Text>
      ) : isLoading ? (
        <Text style={muted}>Checking GitHub connection…</Text>
      ) : isError || !status ? (
        <Text style={muted}>
          {(statusError as Error | null)?.message || 'GitHub integration is unavailable right now.'} Refresh status to retry.
        </Text>
      ) : !status.configured ? (
        <Text style={muted}>GitHub integration is unavailable right now. Contact support.</Text>
      ) : isActive ? (
        <View style={{ gap: 8 }}>
          <Text style={muted}>
            Connected to @{status.account_login} ·{' '}
            {status.repository_selection === 'selected' ? 'Selected repositories' : 'All repositories'}
          </Text>

          {admin && status.installation_id ? (
            <Pressable
              onPress={openChooseRepos}
              style={{ minHeight: touchTarget.minSize, justifyContent: 'center', alignSelf: 'flex-start' }}
            >
              <Text style={{ fontSize: 13, fontWeight: '700', color: colors.accent }}>
                Choose repositories on GitHub
              </Text>
            </Pressable>
          ) : null}

          {fetchingRepos ? (
            <Text style={muted}>Loading repositories…</Text>
          ) : (repoList?.repositories ?? []).length > 0 ? (
            <View style={{ gap: 8 }}>
              {(repoList?.repositories ?? []).map((repo) => (
                <View
                  key={repo.id}
                  style={{
                    borderTopWidth: 1,
                    borderColor: colors.border,
                    paddingTop: 10,
                    gap: 6,
                  }}
                >
                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontWeight: '700', fontSize: 13, color: colors.navy }}>{repo.full_name}</Text>
                      <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.textMuted }}>
                        branch: {repo.default_branch} · {repo.private ? 'private' : 'public'}
                      </Text>
                    </View>
                    {admin ? (
                      <Button
                        title={busy === `scan:${repo.id}` ? 'Scanning…' : 'Run scan'}
                        size="sm"
                        loading={busy === `scan:${repo.id}`}
                        disabled={!!busy}
                        onPress={() => runRepoScan(repo)}
                      />
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          ) : (
            <Text style={muted}>No repositories are currently shared with this installation.</Text>
          )}
        </View>
      ) : isSuspendedOrRemoved ? (
        <Text style={muted}>
          {connState === 'suspended'
            ? `GitHub installation (@${status.account_login ?? 'unknown'}) is currently suspended on GitHub.`
            : 'This GitHub connection was removed. Reconnect to authorize repository access again.'}
        </Text>
      ) : (
        <Text style={muted}>
          Authorize the BharatComply GitHub App in your browser and choose repositories for read-only compliance checks.
        </Text>
      )}

      {connecting ? (
        <Text style={muted}>Waiting for GitHub approval in your browser (polling every 3s)…</Text>
      ) : null}

      {scanSummary ? (
        <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>{scanSummary}</Text>
      ) : null}

      {message ? (
        <Text accessibilityRole="alert" style={muted}>
          {message}
        </Text>
      ) : null}

      {status?.configured && !isActive ? (
        admin ? (
          <Button
            title={isSuspendedOrRemoved ? 'Reconnect' : 'Connect GitHub'}
            onPress={startInstall}
            loading={busy === 'start'}
            disabled={!allowed || !!busy}
          />
        ) : (
          <Text style={muted}>Only organization admins can connect or manage GitHub.</Text>
        )
      ) : null}

      {isActive && !admin ? (
        <Text style={muted}>View-only: organization admins can run scans or disconnect GitHub.</Text>
      ) : null}

      {isActive && admin ? (
        <Button
          title="Disconnect"
          variant="ghost"
          size="sm"
          onPress={disconnect}
          loading={busy === 'disconnect'}
          disabled={!!busy}
        />
      ) : null}

      {allowed ? (
        <Button
          title="Refresh status"
          variant="ghost"
          size="sm"
          onPress={() => {
            void refetch();
            if (isActive) void refetchRepos();
          }}
          disabled={!!busy || isFetching}
          loading={isFetching}
        />
      ) : null}

      {/* Owner-only setup diagnostics — never rendered for customers */}
      {ownerVisible && status && (!status.configured || (status.missing?.length ?? 0) > 0) ? (
        <View style={{ gap: 8, borderTopWidth: 1, borderColor: colors.border, paddingTop: 10 }}>
          <Text style={heading}>Platform Owner Setup</Text>
          <Text style={muted}>Missing Edge Function secrets on this backend:</Text>
          <Text selectable style={{ ...muted, fontFamily: fontFamilies.mono, fontSize: 12 }}>
            {(status.missing ?? []).join('\n') || 'None'}
          </Text>
          {(environment === 'staging' || environment === 'original') ? (
            <Button
              title="Register GitHub App"
              variant="secondary"
              size="sm"
              disabled={!!busy}
              onPress={() => Linking.openURL(githubRegistrationUrl(environment))}
            />
          ) : null}
          {secretsUrl ? (
            <Button
              title="Open Supabase secrets"
              variant="secondary"
              size="sm"
              disabled={!!busy}
              onPress={() => Linking.openURL(secretsUrl)}
            />
          ) : null}
        </View>
      ) : null}

      {/* Developer pasted-token fallback stays hidden behind off-by-default flag */}
      {SHOW_DEV_TOKEN_FORM ? (
        <View style={{ borderTopWidth: 1, borderColor: colors.border, paddingTop: 8 }}>
          <Text style={muted}>Developer flag enabled: use scripts/scan-github.mjs for local PAT diagnostics.</Text>
        </View>
      ) : null}
    </Card>
  );
}
