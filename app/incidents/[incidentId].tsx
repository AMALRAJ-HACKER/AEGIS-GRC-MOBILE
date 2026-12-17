import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/Badge';
import { PressableButton } from '@/components/motion/PressableButton';
import { Body, Chips, ErrorText, Field, Loading, Muted, Page, Section, Toggle, useNow } from '@/components/compliance/kit';
import { DocumentSheet, ObligationBadge, RecordTime, RegisterHistory } from '@/components/compliance/registers';
import { useCurrentOrg } from '@/hooks/useOrg';
import {
  CERT_IN_HOURS, DPB_REPORT_HOURS, INCIDENT_CATEGORIES, boardDetailedReport, boardIntimation, categoryLabel, certInReport,
  fmtIST, incidentObligations, principalNotice, type ObligationState, type ReportOrg,
} from '@/lib/regulatory';
import { fetchMembers } from '@/services/api';
import { fetchIncident, updateIncident, type Incident, type IncidentInput } from '@/services/registers';
import { colors } from '@/lib/design-tokens';

type DocKind = 'certin' | 'intimation' | 'report' | 'notice';

function DueLine({ state }: { state: ObligationState }) {
  if ((state.kind !== 'due' && state.kind !== 'overdue' && state.kind !== 'done') || !state.dueAt) return null;
  return <Muted>Deadline {fmtIST(state.dueAt)}</Muted>;
}

export default function IncidentDetailScreen() {
  const { incidentId = '' } = useLocalSearchParams<{ incidentId: string }>();
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const userId = org?.userId ?? '';
  const qc = useQueryClient();
  const now = useNow();
  const [doc, setDoc] = useState<DocKind | null>(null);
  const q = useQuery({ queryKey: ['incident', incidentId], queryFn: () => fetchIncident(orgId, incidentId), enabled: !!orgId && !!incidentId });
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => fetchMembers(orgId), enabled: !!orgId });
  const save = useMutation({
    mutationFn: (fields: IncidentInput) => updateIncident(incidentId, fields),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['incident', incidentId] });
      qc.invalidateQueries({ queryKey: ['incidents', orgId] });
      qc.invalidateQueries({ queryKey: ['registerEvents', incidentId] });
    },
  });

  if (q.isLoading) return <Page title="Incident" backLabel="Incidents"><Loading /></Page>;
  const i = q.data;
  if (!i) return <Page title="Incident" backLabel="Incidents"><ErrorText error={q.error ?? new Error('Incident not found.')} /></Page>;

  const o = incidentObligations(i, now);
  const closed = i.status === 'closed';
  const busy = closed || save.isPending;
  const reportOrg: ReportOrg = {
    name: org?.org?.name ?? 'Your organisation',
    contactName: org?.profile?.full_name ?? null, contactEmail: org?.profile?.email ?? null, contactPhone: org?.profile?.phone ?? null,
  };
  const docs: Record<DocKind, { title: string; text: string; control: string; file: string; ev: string }> = {
    certin: { title: 'CERT-In incident report', text: certInReport(i, reportOrg), control: 'CI-1', file: `${i.reference}-cert-in-report.txt`, ev: `${i.reference} — CERT-In incident report` },
    intimation: { title: 'Intimation to the Data Protection Board', text: boardIntimation(i, reportOrg), control: 'DPDP-S8(6)', file: `${i.reference}-dpb-intimation.txt`, ev: `${i.reference} — Board intimation` },
    report: { title: 'Detailed report to the Board', text: boardDetailedReport(i, reportOrg), control: 'DPDP-S8(6)', file: `${i.reference}-dpb-72h-report.txt`, ev: `${i.reference} — Board 72-hour report` },
    notice: { title: 'Notice to affected Data Principals', text: principalNotice(i, reportOrg), control: 'DPDP-S8(6)', file: `${i.reference}-principal-notice.txt`, ev: `${i.reference} — Data Principal notice` },
  };

  const Step = ({ title, hint, state, value, field, kind }: { title: string; hint: string; state: ObligationState; value: string | null; field: keyof IncidentInput; kind: DocKind }) => (
    <View style={{ gap: 8, borderWidth: 1, borderColor: colors.line, borderRadius: 10, padding: 10 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
        <View style={{ flex: 1 }}><Body style={{ fontWeight: '600' }}>{title}</Body><Muted>{hint}</Muted></View>
        <ObligationBadge state={state} />
      </View>
      <DueLine state={state} />
      <RecordTime label="Done at" value={value} disabled={busy} onSave={(v) => save.mutate({ [field]: v } as IncidentInput)} />
      <PressableButton size="sm" variant="ghost" title="Draft document" onPress={() => setDoc(kind)} />
    </View>
  );

  return (
    <Page title={i.title} subtitle={`${i.reference} · ${categoryLabel(i.category)} · detected ${fmtIST(i.detected_at)}`} backLabel="Incidents"
      onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      <Chips<Incident['status']> label="Status" value={i.status} disabled={save.isPending} onChange={(v) => save.mutate({ status: v })}
        options={[{ value: 'open', label: 'Open' }, { value: 'contained', label: 'Contained' }, { value: 'resolved', label: 'Resolved' }, { value: 'closed', label: 'Closed' }]} />
      <ErrorText error={save.error} />

      <Section title="CERT-In report" right={<ObligationBadge state={o.certIn} />}>
        <Muted>Within {CERT_IN_HOURS} hours of detection · CERT-In Directions 2022 (ii)</Muted>
        {i.cert_in_reportable ? (
          <>
            <DueLine state={o.certIn} />
            <RecordTime label="Reported to CERT-In at" value={i.cert_in_reported_at} disabled={busy} onSave={(v) => save.mutate({ cert_in_reported_at: v })} />
            <RefField value={i.cert_in_reference} disabled={busy} onSave={(v) => save.mutate({ cert_in_reference: v })} />
            <PressableButton size="sm" variant="secondary" title="Draft CERT-In report" onPress={() => setDoc('certin')} />
          </>
        ) : <Muted>Not reportable: {i.not_reportable_reason}</Muted>}
      </Section>

      <Section title="DPDP personal data breach">
        <Muted>DPDP Act s.8(6) · DPDP Rules 2025, Rule 7</Muted>
        <Toggle label="Personal data involved" value={i.personal_data_involved} disabled={busy} onChange={(v) => save.mutate({ personal_data_involved: v })} />
        {i.personal_data_involved ? (
          <>
            <Step title="1. Intimate the Data Protection Board" hint="Without delay" state={o.dpbIntimation} value={i.dpb_intimated_at} field="dpb_intimated_at" kind="intimation" />
            <Step title="2. Notify each affected Data Principal" hint="Without delay" state={o.principals} value={i.principals_notified_at} field="principals_notified_at" kind="notice" />
            <Step title="3. Detailed report to the Board" hint={`Within ${DPB_REPORT_HOURS} hours of detection`} state={o.dpbReport} value={i.dpb_report_submitted_at} field="dpb_report_submitted_at" kind="report" />
          </>
        ) : <Muted>No personal data recorded as affected. Tick the box if that changes.</Muted>}
      </Section>

      <Details incident={i} members={members.data ?? []} saving={save.isPending} onSave={(f) => save.mutate(f)} />

      <Section title="History">
        <RegisterHistory orgId={orgId} userId={userId} register="incident" recordId={i.id} />
      </Section>

      {doc ? (
        <DocumentSheet visible onClose={() => setDoc(null)} title={docs[doc].title} text={docs[doc].text} fileName={docs[doc].file}
          orgId={orgId} userId={userId} controlCode={docs[doc].control} evidenceTitle={docs[doc].ev} />
      ) : null}
    </Page>
  );
}

function RefField({ value, disabled, onSave }: { value: string | null; disabled: boolean; onSave: (v: string | null) => void }) {
  const [v, setV] = useState(value ?? '');
  useEffect(() => setV(value ?? ''), [value]);
  return (
    <View style={{ gap: 6 }}>
      <Field label="CERT-In acknowledgement / reference" value={v} editable={!disabled} onChangeText={setV} />
      {v !== (value ?? '') ? <PressableButton size="sm" title="Save reference" disabled={disabled} onPress={() => onSave(v.trim() || null)} /> : null}
    </View>
  );
}

function Details({ incident: i, members, saving, onSave }: { incident: Incident; members: any[]; saving: boolean; onSave: (f: IncidentInput) => void }) {
  const initial = () => ({
    title: i.title, category: i.category, severity: i.severity, systems: i.systems_affected ?? '', description: i.description ?? '',
    principals: i.principals_affected?.toString() ?? '', dataCategories: i.data_categories ?? '',
    containment: i.containment_actions ?? '', rootCause: i.root_cause ?? '', lessons: i.lessons_learned ?? '', owner: i.owner_id ?? '',
  });
  const [f, setF] = useState(initial);
  useEffect(() => setF(initial()), [i.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps
  const disabled = i.status === 'closed' || saving;
  return (
    <Section title="Investigation and response" right={<Badge label={i.severity} tone={i.severity === 'critical' ? 'critical' : i.severity === 'high' ? 'warning' : 'default'} />}>
      <Field label="Title" value={f.title} editable={!disabled} onChangeText={(v) => setF({ ...f, title: v })} />
      <Chips label="Type" value={f.category} disabled={disabled} onChange={(v) => setF({ ...f, category: v })} options={INCIDENT_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))} />
      <Chips<Incident['severity']> label="Severity" value={f.severity} disabled={disabled} onChange={(v) => setF({ ...f, severity: v })}
        options={(['critical', 'high', 'medium', 'low'] as const).map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))} />
      <Chips label="Owner" value={f.owner} disabled={disabled} onChange={(v) => setF({ ...f, owner: v })}
        options={[{ value: '', label: 'Unassigned' }, ...members.filter((m) => m.status !== 'inactive').map((m) => ({ value: m.user_id, label: m.profile?.full_name || m.profile?.email || 'Member' }))]} />
      <Field label="Systems / locations affected" value={f.systems} editable={!disabled} onChangeText={(v) => setF({ ...f, systems: v })} />
      <Field label="Description" value={f.description} editable={!disabled} multiline onChangeText={(v) => setF({ ...f, description: v })} />
      {i.personal_data_involved ? (
        <>
          <Field label="Data Principals affected" value={f.principals} editable={!disabled} keyboardType="number-pad" onChangeText={(v) => setF({ ...f, principals: v.replace(/[^0-9]/g, '') })} />
          <Field label="Categories of personal data" value={f.dataCategories} editable={!disabled} onChangeText={(v) => setF({ ...f, dataCategories: v })} />
        </>
      ) : null}
      <Field label="Containment and mitigation actions" value={f.containment} editable={!disabled} multiline onChangeText={(v) => setF({ ...f, containment: v })} />
      <Field label="Root cause (required to close)" value={f.rootCause} editable={!disabled} multiline onChangeText={(v) => setF({ ...f, rootCause: v })} />
      <Field label="Lessons learned / measures to prevent recurrence" value={f.lessons} editable={!disabled} multiline onChangeText={(v) => setF({ ...f, lessons: v })} />
      <PressableButton size="sm" title="Save details" loading={saving} disabled={disabled} onPress={() => onSave({
        title: f.title.trim(), category: f.category, severity: f.severity, systems_affected: f.systems.trim() || null,
        description: f.description.trim() || null,
        principals_affected: f.principals.trim() ? Math.max(0, parseInt(f.principals, 10) || 0) : null,
        data_categories: f.dataCategories.trim() || null, containment_actions: f.containment.trim() || null,
        root_cause: f.rootCause.trim() || null, lessons_learned: f.lessons.trim() || null, owner_id: f.owner || null,
      })} />
      {i.status === 'closed' ? <Text style={{ fontSize: 12, color: colors.inkMuted }}>Closed {fmtIST(i.closed_at)}. Reopen it to edit.</Text> : null}
    </Section>
  );
}
