import { useEffect, useState } from 'react';
import { View, Text, ScrollView, Pressable, Alert, TextInput, KeyboardAvoidingView, Platform } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, FileText, User } from 'lucide-react-native';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { Screen } from '@/components/ui/Screen';
import { useCurrentOrg } from '@/hooks/useOrg';
import { useResponsive } from '@/lib/responsive';
import { fetchControls, setAssessmentStatus, setAssessmentOwner, fetchMembers, fetchControlActivity } from '@/services/api';
import { ControlReviewPanel, NaReasonSheet, ReadinessPanel } from '@/components/compliance/controlPanels';
import { fetchCheckResultsForOrg, type StoredCheckResult } from '@/services/checkEngine';
import { cleanTaskText } from '@/lib/taskMessages';
import { checkMetadata, describeCheck, hasFetchError, isAutomatedEvidence } from '@/lib/checkEngine/presentation';
import { detectFailedSinceYesterday, getChecksForControl, stripSensitiveFields } from '@/lib/checkEngine';
import { evidenceHealth, healthTone, controlLabel, controlTone, taskLabel, taskTone, fmtDate, logActivity, timeAgo } from '@/lib/format';
import { supabase } from '@/lib/supabase';
import { colors, fontFamilies, radius, spacing, tabularNums, touchTarget, typography } from '@/lib/design-tokens';

const STATUSES = ['not_started', 'in_progress', 'implemented', 'needs_review', 'non_compliant', 'not_applicable'] as const;

export default function ControlDetail() {
  const { frameworkId, controlId } = useLocalSearchParams<{ frameworkId: string; controlId: string }>();
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const [saving, setSaving] = useState(false);
  const [savingNote, setSavingNote] = useState(false);
  const [notes, setNotes] = useState('');
  const [notesDirty, setNotesDirty] = useState(false);
  const [rawEvidenceModal, setRawEvidenceModal] = useState<StoredCheckResult | null>(null);
  const [ownerSheetOpen, setOwnerSheetOpen] = useState(false);

  const { data, isLoading } = useQuery({
    enabled: !!org?.orgId && !!frameworkId,
    queryKey: ['controls', org?.orgId, frameworkId],
    queryFn: () => fetchControls(org!.orgId, frameworkId!),
  });
  const control = data?.controls.find((c) => c.controlId === controlId);

  useEffect(() => {
    if (control && !notesDirty) {
      setNotes(control.notes ?? '');
    }
  }, [control?.controlId, control?.notes, notesDirty]);

  const { data: history } = useQuery({
    enabled: !!control?.assessmentId,
    queryKey: ['controlHistory', control?.assessmentId],
    queryFn: () => fetchControlActivity(control!.assessmentId!),
  });

  const { data: linked } = useQuery({
    enabled: !!control?.assessmentId,
    queryKey: ['controlLinked', control?.assessmentId],
    queryFn: async () => {
      const [{ data: links }, { data: tasks }] = await Promise.all([
        supabase
          .from('evidence_control_links')
          .select('evidence_id, evidence:evidence(id, title, expiry_date, type, source, raw_payload, status)')
          .eq('control_assessment_id', control!.assessmentId),
        supabase
          .from('tasks')
          .select('id, title, status, due_date')
          .eq('linked_control_id', control!.assessmentId)
          .order('created_at', { ascending: false }),
      ]);
      return {
        evidence: (links ?? []).map((l: any) => l.evidence).filter(Boolean),
        tasks: tasks ?? [],
      };
    },
  });

  const { data: linkedRisks } = useQuery({
    enabled: !!control?.assessmentId,
    queryKey: ['controlRisks', control?.assessmentId],
    queryFn: async () => {
      const { data: riskRows, error } = await supabase
        .from('risk_control_links')
        .select('risk_id, risk:risks(id, title, severity, status)')
        .eq('control_assessment_id', control!.assessmentId);
      if (error) throw error;
      return (riskRows ?? []).map((x: any) => x.risk).filter(Boolean);
    },
  });

  const { data: members } = useQuery({
    enabled: !!org?.orgId,
    queryKey: ['members', org?.orgId],
    queryFn: () => fetchMembers(org!.orgId),
  });

  const { data: checkResults } = useQuery({
    enabled: !!org?.orgId && !!control?.controlCode,
    queryKey: ['checkResults', org?.orgId, control?.controlCode],
    queryFn: () => fetchCheckResultsForOrg(org!.orgId, control!.controlCode),
  });

  const registeredChecks = control ? getChecksForControl(control.controlCode) : [];
  const rawSummary = rawEvidenceModal && describeCheck(
    rawEvidenceModal, rawEvidenceModal.evidence?.source, hasFetchError(rawEvidenceModal.evidence?.raw_payload),
  );
  const latestByCheck = new Map<string, StoredCheckResult>();
  (checkResults ?? []).forEach((res) => {
    if (!latestByCheck.has(res.check_id)) latestByCheck.set(res.check_id, res);
  });

  // Detect any scan history entry that regressed pass -> fail compared to the prior scan
  const scanHistory = checkResults ?? [];
  const regressedRowIds = new Set<string>();
  for (let i = 0; i < scanHistory.length; i += 1) {
    const cur = scanHistory[i];
    const prior = scanHistory.slice(i + 1);
    const alerts = detectFailedSinceYesterday(prior, [cur]);
    if (alerts.length > 0) regressedRowIds.add(cur.id);
  }

  const [naOpen, setNaOpen] = useState(false);
  const changeStatus = async (status: string, naReason?: string) => {
    if (!control?.assessmentId || !org?.orgId) {
      Alert.alert('Framework not activated', 'Activate this framework first to track control status.');
      return;
    }
    if (status === 'not_applicable' && !naReason) { setNaOpen(true); return; }
    setSaving(true);
    try {
      await setAssessmentStatus(control.assessmentId, status, undefined, naReason ?? null);
      setNaOpen(false);
      await logActivity(org.orgId, 'status_changed', 'control', control.assessmentId, {
        from: control.status,
        to: status,
        control: control.controlCode,
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['controls'] }),
        qc.invalidateQueries({ queryKey: ['fwStats'] }),
        qc.invalidateQueries({ queryKey: ['controlHistory', control.assessmentId] }),
      ]);
    } catch (e: any) {
      Alert.alert('Update failed', e?.message ?? 'Try again.');
    } finally {
      setSaving(false);
    }
  };

  const saveNotes = async () => {
    if (!control?.assessmentId || !org?.orgId) {
      Alert.alert('Framework not activated', 'Activate this framework first to save control notes.');
      return;
    }
    setSavingNote(true);
    try {
      const trimmed = notes.trim() ? notes.trim() : null;
      await setAssessmentStatus(control.assessmentId, control.status, trimmed);
      await logActivity(org.orgId, 'control_notes_updated', 'control', control.assessmentId, {
        control: control.controlCode,
      });
      setNotesDirty(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['controls'] }),
        qc.invalidateQueries({ queryKey: ['controlHistory', control.assessmentId] }),
      ]);
      Alert.alert('Saved', 'Control implementation notes updated.');
    } catch (e: any) {
      Alert.alert('Save failed', e?.message ?? 'Try again.');
    } finally {
      setSavingNote(false);
    }
  };

  const assignOwner = async (ownerId: string | null) => {
    if (!control?.assessmentId || !org?.orgId) return;
    setSaving(true);
    try {
      await setAssessmentOwner(control.assessmentId, ownerId);
      await logActivity(org.orgId, 'control_owner_updated', 'control', control.assessmentId, {
        control: control.controlCode,
        owner_id: ownerId,
      });
      setOwnerSheetOpen(false);
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['controls'] }),
        qc.invalidateQueries({ queryKey: ['controlHistory', control.assessmentId] }),
      ]);
    } catch (e: any) {
      Alert.alert('Assignment failed', e?.message ?? 'Try again.');
    } finally {
      setSaving(false);
    }
  };

  if (isLoading) {
    return (
      <Screen>
        <View style={{ paddingTop: spacing.md, gap: spacing.md }}>
          <Pressable onPress={() => r.back()} style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <ChevronLeft size={18} strokeWidth={1.75} color={colors.navy} />
            <Text style={{ color: colors.navy, fontFamily: fontFamilies.sansSemiBold, fontSize: 14 }}>Back to controls</Text>
          </Pressable>
          <ListSkeleton rows={5} />
        </View>
      </Screen>
    );
  }

  if (!control) {
    return (
      <Screen>
        <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', gap: spacing.md }}>
          <Text style={{ ...typography.h3, color: colors.navy }}>Control not found</Text>
          <Button title="Back to controls" variant="secondary" onPress={() => r.back()} />
        </View>
      </Screen>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.bg }}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingTop: topInset + spacing.sm,
            paddingBottom: bottomInset + 96,
            paddingHorizontal: hPad,
            gap: spacing.md,
            maxWidth: maxContent ?? 760,
            width: '100%',
            alignSelf: 'center',
          }}
        >
          <Pressable
            onPress={() => r.back()}
            hitSlop={8}
            style={{ alignSelf: 'flex-start', minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: 4 }}
          >
            <ChevronLeft size={18} strokeWidth={1.75} color={colors.navy} />
            <Text style={{ color: colors.navy, fontFamily: fontFamilies.sansSemiBold, fontSize: 14 }}>Back to controls</Text>
          </Pressable>

          <View style={{ gap: spacing.xs }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
              <Text style={{ fontFamily: fontFamilies.monoSemiBold, fontSize: 13, color: colors.accent }}>
                {control.controlCode}
              </Text>
              <Badge label={controlLabel(control.status)} tone={controlTone(control.status)} />
            </View>
            <Text style={{ ...typography.h2, color: colors.navy }}>{control.title}</Text>
            {control.category ? (
              <Text style={{ fontSize: 12, color: colors.inkMuted }}>{control.category}</Text>
            ) : null}
          </View>

          {!control.assessmentId ? (
            <Card style={{ backgroundColor: colors.amberLight, borderColor: colors.amber }}>
              <Text style={{ fontSize: 13, color: colors.amberText }}>
                Activate this framework to record control assessments, owners, notes, and linked evidence.
              </Text>
            </Card>
          ) : null}

          <Card style={{ gap: spacing.sm }}>
            <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>Status</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
              {STATUSES.map((s) => {
                const active = control.status === s;
                return (
                  <Pressable
                    key={s}
                    disabled={saving || !control.assessmentId}
                    onPress={() => changeStatus(s)}
                    style={{
                      minHeight: touchTarget.minSize,
                      justifyContent: 'center',
                      paddingHorizontal: 12,
                      borderRadius: radius.control,
                      borderWidth: 1,
                      borderColor: active ? colors.navy : colors.border,
                      backgroundColor: active ? colors.navy : colors.white,
                      opacity: !control.assessmentId ? 0.55 : 1,
                    }}
                  >
                    <Text style={{ fontSize: 12, fontWeight: '600', color: active ? colors.white : colors.textMuted }}>
                      {controlLabel(s)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </Card>

          {control.assessmentId ? <ReadinessPanel control={control} /> : null}
          {control.assessmentId && control.readiness !== 'not_applicable' ? <ControlReviewPanel control={control} /> : null}
          <NaReasonSheet visible={naOpen} onClose={() => setNaOpen(false)} saving={saving} onConfirm={(reason) => void changeStatus('not_applicable', reason)} />

          <Card style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
              <User size={18} strokeWidth={1.75} color={colors.navy} />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 12, color: colors.inkMuted }}>Control Owner</Text>
                <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>
                  {control.ownerName ?? 'Unassigned'}
                </Text>
              </View>
            </View>
            {control.assessmentId ? (
              <Button title="Assign" size="sm" variant="secondary" disabled={saving} onPress={() => setOwnerSheetOpen(true)} />
            ) : null}
          </Card>

          <Card style={{ gap: spacing.xs }}>
            <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>Description</Text>
            <Text style={{ fontSize: 14, color: colors.text, lineHeight: 21 }}>
              {control.description || 'No description provided.'}
            </Text>
          </Card>

          <Card style={{ gap: spacing.xs }}>
            <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>Implementation Guidance</Text>
            <Text style={{ fontSize: 14, color: colors.textMuted, lineHeight: 21 }}>
              {control.guidance || 'No guidance provided.'}
            </Text>
          </Card>

          {registeredChecks.length > 0 || (checkResults?.length ?? 0) > 0 ? (
            <Card style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8 }}>
                <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>
                  Automated Checks ({registeredChecks.length})
                </Text>
                <Pressable
                  onPress={() => r.push('/settings')}
                  style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: 2 }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>Run scan</Text>
                  <ChevronRight size={14} strokeWidth={1.75} color={colors.accent} />
                </Pressable>
              </View>
              <Text style={{ fontSize: 12, color: colors.textMuted, lineHeight: 18 }}>
                Deterministic pass/fail/unknown checks never overwrite human compliance status. Unknown is never treated as pass.
              </Text>
              {registeredChecks.map((chk) => {
                const latest = latestByCheck.get(chk.id);
                const summary = latest && describeCheck(latest, latest.evidence?.source, hasFetchError(latest.evidence?.raw_payload));
                return (
                  <View key={chk.id} style={{ borderWidth: 1, borderColor: colors.border, borderRadius: radius.control, padding: 10, gap: 6 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                      <View style={{ flex: 1 }}>
                        <Text style={{ fontWeight: '700', fontSize: 13, color: colors.navy }}>{summary?.title ?? chk.title}</Text>
                        <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.textMuted, ...tabularNums }}>
                          {chk.id} · rule v{latest?.rule_version ?? chk.version}
                        </Text>
                      </View>
                      <Badge label={summary?.label ?? 'Unknown'} tone={summary?.tone ?? 'warning'} />
                    </View>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>
                      {summary?.reason ?? 'Run a scan in Settings → Integrations to check this control.'}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>
                      {summary?.metadata ?? checkMetadata(chk.source)}
                    </Text>
                    {latest ? (
                      <Pressable onPress={() => latest.evidence?.source === 'aws_live' ? r.push(`/evidence/${latest.evidence_id}`) : setRawEvidenceModal(latest)} style={{ minHeight: touchTarget.minSize, justifyContent: 'center' }}>
                        <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>View raw evidence</Text>
                      </Pressable>
                    ) : null}
                  </View>
                );
              })}
            </Card>
          ) : null}

          {scanHistory.length > 0 ? (
            <Card style={{ gap: 10 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>
                  Scan History ({scanHistory.length})
                </Text>
                <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.textMuted }}>
                  Newest first
                </Text>
              </View>
              {scanHistory.slice(0, 20).map((entry) => {
                const summary = describeCheck(
                  entry,
                  entry.evidence?.source,
                  hasFetchError(entry.evidence?.raw_payload),
                );
                const regressed = regressedRowIds.has(entry.id);
                return (
                  <View
                    key={entry.id}
                    style={{
                      borderTopWidth: 1,
                      borderTopColor: colors.line,
                      paddingTop: 8,
                      gap: 4,
                    }}
                  >
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                      <Text style={{ flex: 1, fontFamily: fontFamilies.monoSemiBold, fontSize: 12, color: colors.navy }}>
                        {entry.check_id} (v{entry.rule_version})
                      </Text>
                      {regressed ? <Badge label="Failed since yesterday" tone="critical" /> : null}
                      <Badge label={summary.label} tone={summary.tone} />
                    </View>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>
                      {summary.reason}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>{summary.metadata}</Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.textMuted, flex: 1 }} numberOfLines={1}>
                        {fmtDate(entry.evaluated_at)} · {entry.evidence?.account_repo_id ?? entry.evidence?.source ?? 'manual'}
                      </Text>
                      <Pressable
                        onPress={() => entry.evidence?.source === 'aws_live' ? r.push(`/evidence/${entry.evidence_id}`) : setRawEvidenceModal(entry)}
                        style={{ minHeight: touchTarget.minSize, justifyContent: 'center' }}
                      >
                        <Text style={{ fontSize: 12, fontWeight: '700', color: colors.accent }}>View evidence</Text>
                      </Pressable>
                    </View>
                  </View>
                );
              })}
            </Card>
          ) : null}

          <Card style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>
                Linked Evidence ({linked?.evidence.length ?? 0})
              </Text>
              {control.assessmentId ? (
                <Button
                  title="+ Upload"
                  size="sm"
                  variant="secondary"
                  onPress={() => r.push({ pathname: '/evidence/upload', params: { assessmentId: control.assessmentId } })}
                />
              ) : null}
            </View>
            {linked?.evidence.length ? (
              linked.evidence.map((e: any) => {
                const h = evidenceHealth(e.expiry_date);
                return (
                  <Pressable
                    key={e.id}
                    onPress={() => r.push(`/evidence/${e.id}`)}
                    style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: 8 }}
                  >
                    <FileText size={16} strokeWidth={1.75} color={colors.navy} />
                    <Text style={{ flex: 1, fontSize: 13, color: colors.text }}>{e.title}</Text>
                    {isAutomatedEvidence(e) ? (
                      hasFetchError(e.raw_payload) ? <Badge label="FETCH FAILED" tone="critical" /> : <Badge label="Automated" tone="info" />
                    ) : e.source === 'policy' ? (
                      <Badge label="Approved policy" tone="success" />
                    ) : (
                      <>
                        <Badge label={e.status === 'approved' ? 'Approved' : e.status === 'rejected' ? 'Rejected' : 'Awaiting review'}
                          tone={e.status === 'approved' ? 'success' : e.status === 'rejected' ? 'critical' : 'warning'} />
                        {h === 'expired' || h === 'expiring' ? <Badge label={h === 'expired' ? 'Expired' : 'Expiring'} tone={healthTone(h)} /> : null}
                      </>
                    )}
                  </Pressable>
                );
              })
            ) : (
              <Text style={{ color: colors.textMuted, fontSize: 13 }}>No evidence linked yet.</Text>
            )}
          </Card>

          <Card style={{ gap: 8 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>
                Linked Tasks ({linked?.tasks.length ?? 0})
              </Text>
              {control.assessmentId ? (
                <Button
                  title="+ Task"
                  size="sm"
                  variant="secondary"
                  onPress={() => r.push({ pathname: '/(tabs)/tasks/new', params: { assessmentId: control.assessmentId } })}
                />
              ) : null}
            </View>
            {linked?.tasks.length ? (
              linked.tasks.map((t: any) => (
                <Pressable
                  key={t.id}
                  onPress={() => r.push(`/(tabs)/tasks/${t.id}`)}
                  style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: 8 }}
                >
                  <Text style={{ flex: 1, fontSize: 13, color: colors.text }}>{cleanTaskText(t.title) || 'Untitled task'}</Text>
                  <Text style={{ fontSize: 12, color: colors.textMuted, fontFamily: fontFamilies.mono }}>{t.due_date ? fmtDate(t.due_date) : ''}</Text>
                  <Badge label={taskLabel(t.status)} tone={taskTone(t.status)} />
                </Pressable>
              ))
            ) : (
              <Text style={{ color: colors.textMuted, fontSize: 13 }}>No tasks linked yet.</Text>
            )}
          </Card>

          <Card style={{ gap: 8 }}>
            <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>
              Linked Risks ({linkedRisks?.length ?? 0})
            </Text>
            {linkedRisks?.length ? (
              linkedRisks.map((riskItem: any) => (
                <Pressable
                  key={riskItem.id}
                  onPress={() => r.push(`/(tabs)/risks/${riskItem.id}`)}
                  style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: 8 }}
                >
                  <Text style={{ flex: 1, fontSize: 13, color: colors.navy }}>{riskItem.title}</Text>
                  <Badge
                    label={riskItem.severity}
                    tone={
                      riskItem.severity === 'critical'
                        ? 'critical'
                        : riskItem.severity === 'high'
                          ? 'warning'
                          : riskItem.severity === 'medium'
                            ? 'info'
                            : 'default'
                    }
                  />
                </Pressable>
              ))
            ) : (
              <Text style={{ color: colors.textMuted, fontSize: 13 }}>No risks linked to this control yet.</Text>
            )}
          </Card>

          <Card style={{ gap: 10 }}>
            <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>Notes & History</Text>

            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.text }}>Implementation Notes</Text>
              <TextInput
                value={notes}
                onChangeText={(v: string) => {
                  setNotes(v);
                  setNotesDirty(true);
                }}
                editable={!!control.assessmentId && !savingNote}
                multiline
                placeholder="Add implementation notes, scope boundaries, or reviewer observations…"
                placeholderTextColor={colors.textMuted}
                style={{
                  minHeight: 84,
                  borderWidth: 1,
                  borderColor: colors.border,
                  borderRadius: radius.control,
                  backgroundColor: colors.surfaceSubtle,
                  paddingHorizontal: spacing.md,
                  paddingVertical: spacing.sm,
                  fontFamily: fontFamilies.sans,
                  fontSize: 13,
                  lineHeight: 19,
                  color: colors.text,
                  textAlignVertical: 'top',
                }}
              />
              {control.assessmentId ? (
                <Button title="Save notes" size="sm" variant="secondary" loading={savingNote} onPress={saveNotes} />
              ) : null}
            </View>

            <View style={{ gap: 4, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 }}>
              <Text style={{ fontSize: 12, fontWeight: '600', color: colors.textMuted }}>Activity History</Text>
              {(history ?? []).length > 0 ? (
                history?.map((h: any) => (
                  <Text key={h.id} style={{ fontSize: 12, color: colors.textMuted, marginBottom: 4 }}>
                    {h.actor?.full_name ?? 'Someone'} {h.action.replace(/_/g, ' ')} {h.resource_type ? `· ${h.resource_type}` : ''} · {timeAgo(h.created_at)}
                  </Text>
                ))
              ) : (
                <Text style={{ color: colors.textMuted, fontSize: 13 }}>No activity recorded.</Text>
              )}
            </View>
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>

      <BottomSheet
        visible={ownerSheetOpen}
        onClose={() => setOwnerSheetOpen(false)}
        title="Assign Control Owner"
      >
        <ScrollView style={{ maxHeight: 360 }}>
          <View style={{ gap: spacing.xs }}>
            <Pressable
              onPress={() => assignOwner(null)}
              style={{
                minHeight: touchTarget.minSize,
                justifyContent: 'center',
                paddingHorizontal: spacing.md,
                borderRadius: radius.control,
                borderWidth: 1,
                borderColor: !control.ownerId ? colors.accent : colors.line,
                backgroundColor: !control.ownerId ? colors.accentLight : colors.surface,
              }}
            >
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>Unassigned</Text>
            </Pressable>
            {(members ?? []).map((m: any) => {
              const selected = control.ownerId === m.user_id;
              return (
                <Pressable
                  key={m.id}
                  onPress={() => assignOwner(m.user_id)}
                  style={{
                    minHeight: touchTarget.minSize,
                    justifyContent: 'center',
                    paddingHorizontal: spacing.md,
                    paddingVertical: spacing.xs,
                    borderRadius: radius.control,
                    borderWidth: 1,
                    borderColor: selected ? colors.accent : colors.line,
                    backgroundColor: selected ? colors.accentLight : colors.surface,
                  }}
                >
                  <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>
                    {m.profile?.full_name ?? m.profile?.email ?? 'Member'}
                  </Text>
                  <Text style={{ fontSize: 12, color: colors.textMuted }}>
                    {(m.role ?? 'staff').replace('_', ' ')}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </ScrollView>
      </BottomSheet>

      <BottomSheet
        visible={!!rawEvidenceModal}
        onClose={() => setRawEvidenceModal(null)}
        title="Raw check evidence"
      >
        {rawEvidenceModal ? (
          <ScrollView style={{ maxHeight: 420 }}>
            <View style={{ gap: 6 }}>
              <Text style={{ fontSize: 12, color: colors.textMuted }}>
                Check: {rawEvidenceModal.check_id} (v{rawEvidenceModal.rule_version}) · Result: {rawSummary?.label}
              </Text>
              <Text style={{ fontSize: 12, color: colors.textMuted }}>
                {rawSummary?.metadata}
              </Text>
              <Text style={{ fontSize: 12, color: colors.textMuted }}>
                Target: {rawEvidenceModal.evidence?.account_repo_id ?? '—'}
              </Text>
              <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.textMuted }} selectable>
                SHA-256: {rawEvidenceModal.evidence?.sha256_hash ?? '—'}
              </Text>
              <View style={{ backgroundColor: colors.lightBlue2, borderWidth: 1, borderColor: colors.border, borderRadius: 8, padding: 10 }}>
                <Text style={{ fontSize: 12, color: colors.text, fontFamily: fontFamilies.mono }} selectable>
                  {JSON.stringify(stripSensitiveFields(rawEvidenceModal.evidence?.raw_payload ?? {}), null, 2)}
                </Text>
              </View>
            </View>
          </ScrollView>
        ) : null}
      </BottomSheet>
    </View>
  );
}
