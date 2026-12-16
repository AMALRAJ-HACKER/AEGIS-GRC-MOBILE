import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { SwipeBackContainer } from '@/components/navigation/SwipeBackContainer';
import { useCurrentOrg } from '@/hooks/useOrg';
import { useResponsive } from '@/lib/responsive';
import { spacing, colors as tokens } from '@/lib/design-tokens';
import { useTheme } from '@/theme/ThemeProvider';
import { fetchTwinSnapshot, saveScenario, simulateTwin, type TwinAssumptions } from '@/services/simulator';
import { ChevronLeftIcon } from '@/components/icons/ActionIcons';

const EMPTY: TwinAssumptions = {
  failedAssessmentIds: [],
  expiredEvidenceIds: [],
  adoptFrameworkId: null,
  newCriticalFindings: 0,
};

const Metric = ({ label, value, suffix = '', color }: { label: string; value: number; suffix?: string; color: string }) => (
  <View style={{ flex: 1, gap: 2 }}>
    <Text style={{ fontSize: 22, fontWeight: '800', color }}>{value}{suffix}</Text>
    <Text style={{ fontSize: 12, color: tokens.inkMuted }}>{label}</Text>
  </View>
);

export default function Simulator() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const { colors } = useTheme();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const orgId = org?.orgId;

  const [assumptions, setAssumptions] = useState<TwinAssumptions>(EMPTY);
  const [scenarioName, setScenarioName] = useState('Board scenario');
  const [saving, setSaving] = useState(false);

  const { data: snapshot, isLoading } = useQuery({
    enabled: !!orgId,
    queryKey: ['twinSnapshot', orgId],
    queryFn: () => fetchTwinSnapshot(orgId!),
  });

  const result = useMemo(
    () => (snapshot ? simulateTwin(snapshot, assumptions) : null),
    [snapshot, assumptions],
  );

  const toggle = (key: 'failedAssessmentIds' | 'expiredEvidenceIds', id: string) => {
    setAssumptions((prev) => {
      const set = new Set(prev[key]);
      if (set.has(id)) set.delete(id);
      else set.add(id);
      return { ...prev, [key]: Array.from(set) };
    });
  };

  const reset = () => setAssumptions(EMPTY);

  const save = async () => {
    if (!orgId || !org?.userId || !result) return;
    if (!scenarioName.trim()) {
      Alert.alert('Name required', 'Give the scenario a short name.');
      return;
    }
    setSaving(true);
    try {
      await saveScenario(orgId, org.userId, scenarioName.trim(), assumptions, result);
      qc.invalidateQueries({ queryKey: ['twinSnapshot'] });
      Alert.alert('Scenario saved', 'The assumptions and result were stored for the workspace.');
    } catch (e: any) {
      Alert.alert('Could not save', e?.message ?? 'Try again.');
    } finally {
      setSaving(false);
    }
  };

  const implementedControls = (snapshot?.controls ?? [])
    .filter((c) => c.status === 'implemented')
    .slice(0, 12);
  const evidenceOptions = (snapshot?.evidence ?? []).slice(0, 10);
  const inactiveFrameworks = (snapshot?.frameworks ?? [])
    .filter((f) => !f.activated && f.controlCount > 0)
    .slice(0, 8);

  const active = assumptions.failedAssessmentIds.length + assumptions.expiredEvidenceIds.length + (assumptions.adoptFrameworkId ? 1 : 0) + assumptions.newCriticalFindings;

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
            <Text style={{ fontSize: 26, fontWeight: '800', color: colors.heading, marginTop: 4 }}>Compliance Digital Twin</Text>
            <Text style={{ fontSize: 13, color: colors.textMuted, lineHeight: 19 }}>
              Simulate a control failure, expired evidence, a new framework, or a critical pentest finding before it happens. The scoring engine is deterministic; the narrative is generated from the same numbers.
            </Text>
          </View>

          {isLoading || !snapshot || !result ? (
            <Card><Text style={{ color: colors.textMuted, fontSize: 13 }}>Loading your workspace model…</Text></Card>
          ) : (
            <>
              <View style={{ flexDirection: 'row', gap: 8 }}>
                <Card style={{ flex: 1, padding: spacing.md }}>
                  <Metric label="Compliance" value={result.before.complianceScore} suffix="%" color={colors.teal} />
                </Card>
                <Card style={{ flex: 1, padding: spacing.md }}>
                  <Metric label="Audit readiness" value={result.before.auditReadiness} suffix="%" color={colors.primary} />
                </Card>
                <Card style={{ flex: 1, padding: spacing.md }}>
                  <Metric label="Risk exposure" value={result.before.riskExposure} color={colors.red} />
                </Card>
              </View>

              <Card style={{ gap: 10 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center' }}>
                  <Text style={{ fontWeight: '800', fontSize: 15, color: colors.heading, flex: 1 }}>Scenario assumptions</Text>
                  <Badge label={`${active} active`} tone={active ? 'warning' : 'default'} />
                </View>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>
                  Toggle what-if conditions. The result updates immediately.
                </Text>

                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.heading, marginTop: 2 }}>Controls that fail</Text>
                {implementedControls.length ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {implementedControls.map((control) => {
                      const on = assumptions.failedAssessmentIds.includes(control.assessmentId);
                      return (
                        <Pressable
                          key={control.assessmentId}
                          onPress={() => toggle('failedAssessmentIds', control.assessmentId)}
                          style={{
                            minHeight: 44,
                            justifyContent: 'center',
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: on ? colors.red : colors.border,
                            backgroundColor: on ? colors.criticalBg : colors.surface,
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: '700', color: on ? colors.red : colors.textMuted }} numberOfLines={1}>
                            {on ? 'Active · ' : ''}{control.controlCode} {control.title.slice(0, 28)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : (
                  <Text style={{ fontSize: 12, color: colors.textMuted }}>No implemented controls yet. Implement a control first.</Text>
                )}

                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.heading, marginTop: 4 }}>Evidence that expires</Text>
                {evidenceOptions.length ? (
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                    {evidenceOptions.map((item) => {
                      const on = assumptions.expiredEvidenceIds.includes(item.id);
                      return (
                        <Pressable
                          key={item.id}
                          onPress={() => toggle('expiredEvidenceIds', item.id)}
                          style={{
                            minHeight: 44,
                            justifyContent: 'center',
                            paddingHorizontal: 10,
                            paddingVertical: 6,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: on ? colors.amber : colors.border,
                            backgroundColor: on ? colors.warningBg : colors.surface,
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: '700', color: on ? tokens.amberText : colors.textMuted }} numberOfLines={1}>
                            {on ? 'Active · ' : ''}{item.title.slice(0, 30)}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                ) : (
                  <Text style={{ fontSize: 12, color: colors.textMuted }}>No evidence in the workspace yet.</Text>
                )}

                <Text style={{ fontSize: 12, fontWeight: '700', color: colors.heading, marginTop: 4 }}>Adopt a new framework</Text>
                {inactiveFrameworks.length ? (
                  <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
                    {inactiveFrameworks.map((framework) => {
                      const on = assumptions.adoptFrameworkId === framework.id;
                      return (
                        <Pressable
                          key={framework.id}
                          onPress={() => setAssumptions((prev) => ({ ...prev, adoptFrameworkId: on ? null : framework.id }))}
                          style={{
                            minHeight: 44,
                            justifyContent: 'center',
                            paddingHorizontal: 12,
                            paddingVertical: 7,
                            borderRadius: 8,
                            borderWidth: 1,
                            borderColor: on ? colors.primary : colors.border,
                            backgroundColor: on ? colors.primary : colors.surface,
                          }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: '700', color: on ? colors.onPrimary : colors.textMuted }}>
                            {framework.name} ({framework.controlCount})
                          </Text>
                        </Pressable>
                      );
                    })}
                  </ScrollView>
                ) : (
                  <Text style={{ fontSize: 12, color: colors.textMuted }}>Every catalogue framework is already activated.</Text>
                )}

                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 }}>
                  <Text style={{ flex: 1, fontSize: 12, fontWeight: '700', color: colors.heading }}>New critical pentest findings</Text>
                  <Pressable
                    onPress={() => setAssumptions((prev) => ({ ...prev, newCriticalFindings: Math.max(0, prev.newCriticalFindings - 1) }))}
                    style={{ width: 44, height: 44, borderRadius: 8, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Text style={{ fontSize: 17, fontWeight: '800', color: colors.heading }}>−</Text>
                  </Pressable>
                  <Text style={{ minWidth: 24, textAlign: 'center', fontWeight: '800', color: colors.heading }}>{assumptions.newCriticalFindings}</Text>
                  <Pressable
                    onPress={() => setAssumptions((prev) => ({ ...prev, newCriticalFindings: prev.newCriticalFindings + 1 }))}
                    style={{ width: 44, height: 44, borderRadius: 8, backgroundColor: colors.surfaceAlt, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <Text style={{ fontSize: 17, fontWeight: '800', color: colors.heading }}>+</Text>
                  </Pressable>
                </View>

                <Button title="Reset scenario" variant="secondary" onPress={reset} style={{ paddingVertical: 9 }} />
              </Card>

              <Card style={{ gap: 10 }}>
                <Text style={{ fontWeight: '800', fontSize: 15, color: colors.heading }}>Simulated outcome</Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>Before</Text>
                    <Text style={{ fontSize: 15, fontWeight: '800', color: colors.heading }}>
                      {result.before.complianceScore}% · {result.before.auditReadiness}% readiness
                    </Text>
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>After</Text>
                    <Text style={{ fontSize: 15, fontWeight: '800', color: result.deltas.complianceScore < 0 ? colors.red : colors.teal }}>
                      {result.after.complianceScore}% · {result.after.auditReadiness}% readiness
                    </Text>
                  </View>
                </View>

                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: 10, padding: 10 }}>
                    <Text style={{ fontSize: 18, fontWeight: '800', color: result.deltas.complianceScore < 0 ? colors.red : colors.teal }}>
                      {result.deltas.complianceScore > 0 ? '+' : ''}{result.deltas.complianceScore}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>Compliance pts</Text>
                  </View>
                  <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: 10, padding: 10 }}>
                    <Text style={{ fontSize: 18, fontWeight: '800', color: result.deltas.auditReadiness < 0 ? colors.red : colors.teal }}>
                      {result.deltas.auditReadiness > 0 ? '+' : ''}{result.deltas.auditReadiness}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>Readiness pts</Text>
                  </View>
                  <View style={{ flex: 1, backgroundColor: colors.surfaceAlt, borderRadius: 10, padding: 10 }}>
                    <Text style={{ fontSize: 18, fontWeight: '800', color: result.deltas.riskExposure > 0 ? colors.red : colors.teal }}>
                      {result.deltas.riskExposure > 0 ? '+' : ''}{result.deltas.riskExposure}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>Risk exposure</Text>
                  </View>
                </View>

                <View style={{ gap: 5 }}>
                  {result.narrative.map((line, index) => (
                    <Text key={index} style={{ fontSize: 12, color: colors.text, lineHeight: 18 }}>• {line}</Text>
                  ))}
                </View>
              </Card>

              <Card style={{ gap: 8 }}>
                <Text style={{ fontWeight: '800', fontSize: 15, color: colors.heading }}>Blast radius</Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>
                  Frameworks affected: {result.blastRadius.frameworks.length ? result.blastRadius.frameworks.join(', ') : 'none'}
                </Text>
                <Text style={{ fontSize: 12, color: colors.textMuted }}>
                  Controls failed: {result.blastRadius.controls.length || 0}
                  {result.blastRadius.addedControls ? ` · New controls added: ${result.blastRadius.addedControls}` : ''}
                </Text>
                {result.blastRadius.controls.slice(0, 6).map((control, index) => (
                  <Text key={index} style={{ fontSize: 12, color: colors.text }}>• {control}</Text>
                ))}
                {result.blastRadius.evidence.length ? (
                  <Text style={{ fontSize: 12, color: colors.textMuted }}>
                    Evidence removed: {result.blastRadius.evidence.slice(0, 4).join(', ')}{result.blastRadius.evidence.length > 4 ? '…' : ''}
                  </Text>
                ) : null}
              </Card>

              <Card style={{ gap: 8 }}>
                <Text style={{ fontWeight: '800', fontSize: 15, color: colors.heading }}>Save this scenario</Text>
                <Input label="Scenario name" value={scenarioName} onChangeText={setScenarioName} placeholder="e.g. Board risk scenario — Q1" />
                <Button title={saving ? 'Saving…' : 'Save scenario'} loading={saving} onPress={save} />
              </Card>
            </>
          )}
        </ScrollView>
      </SwipeBackContainer>
    </Screen>
  );
}
