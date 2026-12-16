import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CircleCheck, CircleHelp, CircleX, GitBranch, Globe, Pause, Play, Radar, Trash2 } from 'lucide-react-native';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { SwipeBackContainer } from '@/components/navigation/SwipeBackContainer';
import { ChevronLeftIcon } from '@/components/icons/ActionIcons';
import { useCurrentOrg } from '@/hooks/useOrg';
import { useResponsive } from '@/lib/responsive';
import { spacing } from '@/lib/design-tokens';
import { useTheme } from '@/theme/ThemeProvider';
import {
  RUN_ROLES,
  addTarget,
  automationKey,
  fetchCheckMeta,
  fetchOpenTasks,
  fetchRecentScans,
  fetchTargets,
  removeTarget,
  runScan,
  score,
  setTargetEnabled,
  type AutoSource,
  type CheckTarget,
  type Scan,
} from '@/services/automatedChecks';

const severityTone = (s: string) => (s === 'critical' ? 'critical' : s === 'high' ? 'warning' : s === 'medium' ? 'info' : 'default') as
  'critical' | 'warning' | 'info' | 'default';

export default function AutomatedChecksScreen() {
  const r = useRouter();
  const qc = useQueryClient();
  const { colors } = useTheme();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const userId = org?.userId ?? '';
  const canRun = RUN_ROLES.includes(String(org?.role ?? ''));

  const [source, setSource] = useState<AutoSource>('domain');
  const [input, setInput] = useState('');
  const [token, setToken] = useState(''); // memory only
  const [active, setActive] = useState<Scan | null>(null);
  const [error, setError] = useState<string | null>(null);

  const meta = useQuery({ queryKey: ['checkMeta'], queryFn: fetchCheckMeta, staleTime: 10 * 60_000 });
  const recent = useQuery({
    queryKey: ['autoScans', orgId],
    queryFn: () => fetchRecentScans(orgId, meta.data ?? {}),
    enabled: !!orgId && !!meta.data,
  });
  const targets = useQuery({ queryKey: ['checkTargets', orgId], queryFn: () => fetchTargets(orgId), enabled: !!orgId, retry: false });

  const shown = active ?? recent.data?.[0] ?? null;
  const failingKeys = useMemo(
    () => (shown?.outcomes ?? []).filter((o) => o.result === 'fail').map((o) => automationKey(o.checkId, shown!.target)),
    [shown],
  );
  const tasks = useQuery({
    queryKey: ['checkTasks', orgId, shown?.id],
    queryFn: () => fetchOpenTasks(orgId, failingKeys),
    enabled: !!orgId && failingKeys.length > 0,
  });

  const scan = useMutation({
    mutationFn: () => runScan(orgId, source, input, meta.data ?? {}, source === 'github_security' ? token : undefined),
    onSuccess: (s) => {
      setActive(s);
      setError(null);
      qc.invalidateQueries({ queryKey: ['autoScans', orgId] });
      qc.invalidateQueries({ queryKey: ['checkTargets', orgId] });
    },
    onError: (e: any) => setError(e?.message ?? 'Scan failed.'),
  });
  const refreshTargets = () => qc.invalidateQueries({ queryKey: ['checkTargets', orgId] });
  const monitor = useMutation({ mutationFn: (s: Scan) => addTarget(orgId, userId, s.source, s.target), onSuccess: refreshTargets, onError: (e: any) => setError(e?.message ?? 'Could not start monitoring.') });
  const toggle = useMutation({ mutationFn: (t: CheckTarget) => setTargetEnabled(t.id, !t.enabled), onSuccess: refreshTargets });
  const remove = useMutation({ mutationFn: (t: CheckTarget) => removeTarget(t.id), onSuccess: refreshTargets });

  const isMonitored = (s: Scan) => (targets.data ?? []).some((t) => t.source === s.source && t.target === s.target);
  const confirmRemove = (t: CheckTarget) =>
    Alert.alert('Stop monitoring?', `${t.target} will no longer be scanned daily. Saved evidence is kept.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Stop monitoring', style: 'destructive', onPress: () => remove.mutate(t) },
    ]);

  const sc = shown ? score(shown.outcomes) : null;
  const SourceIcon = ({ s, size = 14 }: { s: AutoSource; size?: number }) =>
    s === 'domain' ? <Globe size={size} strokeWidth={1.75} color={colors.navy} /> : <GitBranch size={size} strokeWidth={1.75} color={colors.navy} />;

  return (
    <Screen>
      <SwipeBackContainer onBack={() => r.back()}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingTop: topInset + spacing.sm,
            paddingBottom: Math.max(bottomInset + 40, 60),
            paddingHorizontal: hPad,
            gap: spacing.md,
            maxWidth: maxContent,
            width: '100%',
            alignSelf: 'center',
          }}
        >
          <View style={{ gap: 6 }}>
            <Pressable onPress={() => r.back()} hitSlop={8} style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' }}>
              <ChevronLeftIcon color={colors.primary} size={18} />
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>Workspace</Text>
            </Pressable>
            <Text style={{ fontSize: 26, fontWeight: '800', color: colors.heading, marginTop: 4 }}>Automated checks</Text>
            <Text style={{ fontSize: 13, color: colors.textMuted, lineHeight: 19 }}>
              Scan a domain or GitHub repository. Results are saved as evidence, failures open tasks, and monitored targets are re-scanned daily.
            </Text>
          </View>

          {/* Scan form */}
          <Card style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              {(['domain', 'github_security'] as const).map((s) => (
                <Pressable
                  key={s}
                  onPress={() => { setSource(s); setError(null); }}
                  accessibilityRole="button"
                  accessibilityState={{ selected: source === s }}
                  style={{ flex: 1, minHeight: 44, borderRadius: 10, alignItems: 'center', justifyContent: 'center', flexDirection: 'row', gap: 6,
                    backgroundColor: source === s ? colors.navy : colors.surfaceAlt }}
                >
                  {s === 'domain'
                    ? <Globe size={15} strokeWidth={1.75} color={source === s ? colors.onPrimary : colors.navy} />
                    : <GitBranch size={15} strokeWidth={1.75} color={source === s ? colors.onPrimary : colors.navy} />}
                  <Text style={{ fontWeight: '700', fontSize: 13, color: source === s ? colors.onPrimary : colors.heading }}>
                    {s === 'domain' ? 'Domain' : 'GitHub repo'}
                  </Text>
                </Pressable>
              ))}
            </View>
            <Input
              label={source === 'domain' ? 'Domain' : 'Repository'}
              value={input}
              onChangeText={setInput}
              placeholder={source === 'domain' ? 'yourcompany.com' : 'owner/repo'}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType={source === 'domain' ? 'url' : 'default'}
            />
            {source === 'github_security' ? (
              <Input label="Token (optional, not saved)" value={token} onChangeText={setToken} placeholder="github_pat_…" secureTextEntry autoCapitalize="none" autoCorrect={false} />
            ) : null}
            {canRun ? (
              <Button title={scan.isPending ? 'Scanning…' : 'Run scan'} onPress={() => scan.mutate()} loading={scan.isPending} disabled={!input.trim() || !orgId} />
            ) : (
              <Text style={{ fontSize: 12.5, color: colors.textMuted }}>Your role can view results but not run scans.</Text>
            )}
            {error ? <Text style={{ fontSize: 12.5, color: colors.red }}>{error}</Text> : null}
          </Card>

          {/* Result */}
          {shown && sc ? (
            <Card style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <SourceIcon s={shown.source} size={16} />
                    <Text style={{ fontWeight: '800', fontSize: 16, color: colors.heading, flexShrink: 1 }} numberOfLines={1}>{shown.target}</Text>
                  </View>
                  <Text style={{ fontSize: 12, color: colors.textMuted }}>
                    {new Date(shown.capturedAt).toLocaleString()}{shown.sha256 ? ` · SHA-256 ${shown.sha256.slice(0, 10)}…` : ''}
                  </Text>
                </View>
                <View style={{ alignItems: 'flex-end' }}>
                  <Text style={{ fontSize: 28, fontWeight: '800', color: colors.heading }}>{sc.pct ?? '—'}{sc.pct != null ? '%' : ''}</Text>
                  <Text style={{ fontSize: 11, color: colors.textMuted }}>{sc.pass} pass · {sc.fail} fail · {sc.unknown} unknown</Text>
                </View>
              </View>

              {!targets.isError && canRun ? (
                isMonitored(shown) ? (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <CalendarClock size={14} strokeWidth={1.75} color={colors.success} />
                    <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.success }}>Monitored daily</Text>
                  </View>
                ) : (
                  <Button title="Monitor daily" variant="secondary" size="sm" onPress={() => monitor.mutate(shown)} loading={monitor.isPending} />
                )
              ) : null}

              {shown.outcomes.map((o) => {
                const Icon = o.result === 'pass' ? CircleCheck : o.result === 'fail' ? CircleX : CircleHelp;
                const color = o.result === 'pass' ? colors.success : o.result === 'fail' ? colors.red : colors.amber;
                const taskId = tasks.data?.[automationKey(o.checkId, shown.target)];
                return (
                  <View key={o.checkId} style={{ flexDirection: 'row', gap: 10, paddingTop: 10, borderTopWidth: 1, borderTopColor: colors.border }}>
                    <Icon size={18} strokeWidth={1.75} color={color} style={{ marginTop: 1 }} />
                    <View style={{ flex: 1, gap: 4 }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                        <Text style={{ fontWeight: '700', fontSize: 14, color: colors.heading, flexShrink: 1 }}>{o.title}</Text>
                        {o.result !== 'pass' ? <Badge label={o.severity} tone={severityTone(o.severity)} /> : null}
                      </View>
                      <Text style={{ fontSize: 12.5, color: colors.textMuted, lineHeight: 18 }}>{o.reason}</Text>
                      {taskId ? (
                        <Pressable onPress={() => r.push(`/tasks/${taskId}` as never)} hitSlop={8} accessibilityRole="link">
                          <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.primary }}>Open remediation task →</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                );
              })}
            </Card>
          ) : !recent.isLoading ? (
            <Card style={{ alignItems: 'center', gap: 8, paddingVertical: 24 }}>
              <Radar size={28} strokeWidth={1.75} color={colors.navy} />
              <Text style={{ fontWeight: '700', color: colors.heading }}>No scans yet</Text>
              <Text style={{ fontSize: 12.5, color: colors.textMuted, textAlign: 'center' }}>
                Enter your company's domain above. A scan takes about 10 seconds and needs no setup.
              </Text>
            </Card>
          ) : null}

          {/* Daily monitoring */}
          <View style={{ gap: 8 }}>
            <Text style={{ fontWeight: '800', fontSize: 15, color: colors.heading }}>Daily monitoring</Text>
            {targets.isError ? (
              <Text style={{ fontSize: 12.5, color: colors.amber }}>Daily monitoring needs migration 0020 on the server.</Text>
            ) : (targets.data ?? []).length === 0 ? (
              <Text style={{ fontSize: 12.5, color: colors.textMuted }}>Nothing monitored yet. Run a scan, then tap Monitor daily.</Text>
            ) : (
              (targets.data ?? []).map((t) => (
                <Card key={t.id} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, opacity: t.enabled ? 1 : 0.6 }}>
                  <SourceIcon s={t.source} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ fontWeight: '700', fontSize: 14, color: colors.heading }} numberOfLines={1}>{t.target}</Text>
                    <Text style={{ fontSize: 12, color: t.last_status === 'error' ? colors.red : colors.textMuted }} numberOfLines={2}>
                      {!t.enabled ? 'Paused' : t.last_run_at ? `${t.last_status ?? '—'} · ${new Date(t.last_run_at).toLocaleDateString()}` : 'First run at next schedule'}
                      {t.last_status === 'error' && t.last_error ? ` · ${t.last_error}` : ''}
                    </Text>
                  </View>
                  {canRun ? (
                    <>
                      <Pressable onPress={() => toggle.mutate(t)} hitSlop={6} accessibilityRole="button" accessibilityLabel={t.enabled ? `Pause ${t.target}` : `Resume ${t.target}`}
                        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                        {t.enabled ? <Pause size={18} strokeWidth={1.75} color={colors.textMuted} /> : <Play size={18} strokeWidth={1.75} color={colors.textMuted} />}
                      </Pressable>
                      <Pressable onPress={() => confirmRemove(t)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Stop monitoring ${t.target}`}
                        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
                        <Trash2 size={18} strokeWidth={1.75} color={colors.red} />
                      </Pressable>
                    </>
                  ) : null}
                </Card>
              ))
            )}
          </View>

          {/* Recent scans */}
          {(recent.data ?? []).length > 1 ? (
            <View style={{ gap: 8 }}>
              <Text style={{ fontWeight: '800', fontSize: 15, color: colors.heading }}>Recent scans</Text>
              {(recent.data ?? []).map((s) => {
                const ss = score(s.outcomes);
                const selected = shown?.id === s.id;
                return (
                  <Pressable key={s.id} onPress={() => setActive(s)} accessibilityRole="button" accessibilityState={{ selected }}>
                    <Card style={{ flexDirection: 'row', alignItems: 'center', gap: 10, borderColor: selected ? colors.primary : undefined, borderWidth: selected ? 1.5 : undefined }}>
                      <SourceIcon s={s.source} />
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: '700', fontSize: 14, color: colors.heading }} numberOfLines={1}>{s.target}</Text>
                        <Text style={{ fontSize: 12, color: colors.textMuted }}>{new Date(s.capturedAt).toLocaleString()}</Text>
                      </View>
                      <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.success }}>{ss.pass}</Text>
                      <Text style={{ fontSize: 12.5, color: colors.textMuted }}>/</Text>
                      <Text style={{ fontSize: 12.5, fontWeight: '700', color: colors.red }}>{ss.fail}</Text>
                    </Card>
                  </Pressable>
                );
              })}
            </View>
          ) : null}

          <Text style={{ fontSize: 12, color: colors.textMuted, lineHeight: 17 }}>
            Copy-paste fixes and "Fix with PR" are on the web app's Automated Checks page.
          </Text>
        </ScrollView>
      </SwipeBackContainer>
    </Screen>
  );
}
