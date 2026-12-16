import { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { SwipeBackContainer } from '@/components/navigation/SwipeBackContainer';
import { useCurrentOrg } from '@/hooks/useOrg';
import { useResponsive } from '@/lib/responsive';
import { spacing } from '@/lib/design-tokens';
import { useTheme } from '@/theme/ThemeProvider';
import { fmtDate, timeAgo } from '@/lib/format';
import {
  approveAgentAction,
  fetchAgentActions,
  fetchAgentRuns,
  rejectAgentAction,
  runAgent,
} from '@/services/agents';
import { fetchOrgFindings } from '@/services/pentest';
import { ChevronLeftIcon } from '@/components/icons/ActionIcons';

const actionLabel = (type: string) =>
  ({
    create_task: 'Evidence request task',
    update_risk: 'Risk triage',
    link_evidence: 'Evidence link',
    set_evidence_status: 'Evidence status',
    triage_pentest_finding: 'Pentest triage',
  } as any)[type] ?? type;

const actionTone = (type: string): 'info' | 'warning' | 'critical' | 'success' | 'default' =>
  type === 'triage_pentest_finding'
    ? 'critical'
    : type === 'create_task'
    ? 'warning'
    : type === 'update_risk'
    ? 'info'
    : 'success';

const statusTone = (status: string): 'success' | 'warning' | 'critical' | 'info' | 'default' =>
  status === 'completed' || status === 'applied'
    ? 'success'
    : status === 'failed'
    ? 'critical'
    : status === 'pending' || status === 'running'
    ? 'warning'
    : 'default';

export default function AgentCenter() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const { colors } = useTheme();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const [busy, setBusy] = useState<string | null>(null);

  const orgId = org?.orgId;
  const userId = org?.userId;

  const { data: runs } = useQuery({
    enabled: !!orgId,
    queryKey: ['agentRuns', orgId],
    queryFn: () => fetchAgentRuns(orgId!),
  });

  const { data: actions } = useQuery({
    enabled: !!orgId,
    queryKey: ['agentActions', orgId],
    queryFn: () => fetchAgentActions(orgId!),
  });

  const { data: findings } = useQuery({
    enabled: !!orgId,
    queryKey: ['pentestFindings', orgId],
    queryFn: () => fetchOrgFindings(orgId!),
  });

  const pending = (actions ?? []).filter((a) => a.status === 'pending');
  const applied = (actions ?? []).filter((a) => a.status === 'applied');
  const rejected = (actions ?? []).filter((a) => a.status === 'rejected');

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['agentRuns'] });
    qc.invalidateQueries({ queryKey: ['agentActions'] });
    qc.invalidateQueries({ queryKey: ['risks'] });
    qc.invalidateQueries({ queryKey: ['tasks'] });
    qc.invalidateQueries({ queryKey: ['evidence'] });
    qc.invalidateQueries({ queryKey: ['pentestFindings'] });
    qc.invalidateQueries({ queryKey: ['twinSnapshot'] });
  };

  const run = async (type: 'evidence' | 'risk' | 'pentest') => {
    if (!orgId || !userId) return;
    setBusy(type);
    try {
      const findingIds = (findings ?? []).filter((f) => f.status === 'open').map((f) => f.id);
      if (type === 'pentest' && !findingIds.length) {
        Alert.alert('No open findings', 'Import pentest findings first, then run the mapping agent.');
        return;
      }
      const input = type === 'pentest' ? { finding_ids: findingIds } : {};
      const result = await runAgent(orgId, userId, type, input);
      refresh();
      Alert.alert(
        'Agent completed',
        `${result.summary}\n\n${result.actionCount} proposal${result.actionCount === 1 ? '' : 's'} added to the inbox.`,
      );
    } catch (error: any) {
      Alert.alert('Agent failed', error?.message ?? 'Try again.');
    } finally {
      setBusy(null);
    }
  };

  const approve = async (id: string) => {
    setBusy(id);
    try {
      await approveAgentAction(id);
      refresh();
    } catch (error: any) {
      Alert.alert('Could not apply', error?.message ?? 'Try again.');
    } finally {
      setBusy(null);
    }
  };

  const reject = async (id: string) => {
    setBusy(id);
    try {
      await rejectAgentAction(id, 'Rejected by reviewer');
      refresh();
    } catch (error: any) {
      Alert.alert('Could not reject', error?.message ?? 'Try again.');
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen>
      <SwipeBackContainer onBack={() => r.back()}>
        <ScrollView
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
            <Text style={{ fontSize: 26, fontWeight: '800', color: colors.heading, marginTop: 4 }}>Agent Control Room</Text>
            <Text style={{ fontSize: 13, color: colors.textMuted, lineHeight: 19 }}>
              Agents inspect your workspace, prepare proposals, and wait for a human approval before changing anything.
            </Text>
          </View>

          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Card style={{ padding: spacing.md, gap: 4 }}>
                <Text style={{ fontSize: 24, fontWeight: '800', color: colors.heading }}>{pending.length}</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>Awaiting approval</Text>
              </Card>
            </View>
            <View style={{ flex: 1 }}>
              <Card style={{ padding: spacing.md, gap: 4 }}>
                <Text style={{ fontSize: 24, fontWeight: '800', color: colors.teal }}>{applied.length}</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>Applied changes</Text>
              </Card>
            </View>
            <View style={{ flex: 1 }}>
              <Card style={{ padding: spacing.md, gap: 4 }}>
                <Text style={{ fontSize: 24, fontWeight: '800', color: colors.textMuted }}>{rejected.length}</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>Rejected</Text>
              </Card>
            </View>
          </View>

          <Card style={{ gap: 12 }}>
            <Text style={{ fontWeight: '800', fontSize: 15, color: colors.heading }}>Run an agent</Text>
            <Text style={{ fontSize: 12, color: colors.textMuted, lineHeight: 18 }}>
              Each run is logged with its proposals, confidence and rationale. Nothing is written to risks, tasks or evidence until you approve it.
            </Text>
            <View style={{ gap: 8 }}>
              <Button
                title={busy === 'evidence' ? 'Scanning evidence…' : 'Scan evidence gaps'}
                loading={busy === 'evidence'}
                disabled={!!busy}
                onPress={() => run('evidence')}
              />
              <Button
                title={busy === 'risk' ? 'Triaging risks…' : 'Triage risk register'}
                variant="secondary"
                loading={busy === 'risk'}
                disabled={!!busy}
                onPress={() => run('risk')}
              />
              <Button
                title={busy === 'pentest' ? 'Mapping findings…' : 'Map pentest findings'}
                variant="secondary"
                loading={busy === 'pentest'}
                disabled={!!busy}
                onPress={() => run('pentest')}
              />
            </View>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <Pressable onPress={() => r.push('/pentest' as any)} style={{ flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: colors.surfaceAlt, alignItems: 'center' }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.heading }}>Pentest module →</Text>
              </Pressable>
              <Pressable onPress={() => r.push('/simulator' as any)} style={{ flex: 1, paddingVertical: 10, borderRadius: 10, backgroundColor: colors.surfaceAlt, alignItems: 'center' }}>
                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.heading }}>What-If simulator →</Text>
              </Pressable>
            </View>
          </Card>

          <View style={{ gap: 8 }}>
            <Text style={{ fontWeight: '800', fontSize: 15, color: colors.heading }}>Approval inbox</Text>
            {!pending.length ? (
              <Card style={{ gap: 6 }}>
                <Text style={{ fontSize: 13, color: colors.textMuted }}>
                  No pending proposals. Run an agent above to generate some.
                </Text>
              </Card>
            ) : null}
            {pending.map((action) => (
              <Card key={action.id} style={{ gap: 8 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                  <Badge label={actionLabel(action.action_type)} tone={actionTone(action.action_type)} />
                  <Badge label={`${Math.round(Number(action.confidence) * 100)}% confidence`} tone="default" />
                </View>
                <Text style={{ fontWeight: '700', fontSize: 14, color: colors.heading }}>{action.title}</Text>
                {action.rationale ? (
                  <Text style={{ fontSize: 12, color: colors.textMuted, lineHeight: 18 }}>{action.rationale}</Text>
                ) : null}
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 2 }}>
                  <View style={{ flex: 1 }}>
                    <Button
                      title={busy === action.id ? 'Applying…' : 'Approve'}
                      loading={busy === action.id}
                      disabled={!!busy}
                      onPress={() => approve(action.id)}
                      style={{ paddingVertical: 10 }}
                    />
                  </View>
                  <View style={{ flex: 1 }}>
                    <Button
                      title="Reject"
                      variant="secondary"
                      disabled={!!busy}
                      onPress={() => reject(action.id)}
                      style={{ paddingVertical: 10 }}
                    />
                  </View>
                </View>
              </Card>
            ))}
          </View>

          <View style={{ gap: 8 }}>
            <Text style={{ fontWeight: '800', fontSize: 15, color: colors.heading }}>Recent runs</Text>
            {(runs ?? []).slice(0, 8).map((run) => (
              <Card key={run.id} style={{ gap: 5 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Badge label={run.agent_type} tone="info" />
                  <Badge label={run.status} tone={statusTone(run.status)} />
                  <Text style={{ flex: 1 }} />
                  <Text style={{ fontSize: 12, color: colors.textMuted }}>{timeAgo(run.created_at)}</Text>
                </View>
                <Text style={{ fontSize: 13, color: colors.text, lineHeight: 18 }}>
                  {run.summary ?? run.error ?? 'Running…'}
                </Text>
                {run.model ? (
                  <Text style={{ fontSize: 12, color: colors.textMuted }}>
                    Model: {run.model} · {fmtDate(run.created_at)}
                  </Text>
                ) : null}
              </Card>
            ))}
            {!runs?.length ? (
              <Card>
                <Text style={{ fontSize: 13, color: colors.textMuted }}>No agent runs yet.</Text>
              </Card>
            ) : null}
          </View>
        </ScrollView>
      </SwipeBackContainer>
    </Screen>
  );
}
