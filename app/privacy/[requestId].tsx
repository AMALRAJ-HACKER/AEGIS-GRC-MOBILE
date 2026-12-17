import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/Badge';
import { PressableButton } from '@/components/motion/PressableButton';
import { Body, Chips, ErrorText, Field, Loading, Muted, Page, Section, Toggle, fromLocalText, toLocalText, useNow } from '@/components/compliance/kit';
import { DocumentSheet, ObligationBadge, REQUEST_STATUS_LABEL, RegisterHistory } from '@/components/compliance/registers';
import { useCurrentOrg } from '@/hooks/useOrg';
import { REQUEST_TYPES, channelLabel, fmtIST, requestResponseLetter, requestState, requestTypeLabel, type ReportOrg } from '@/lib/regulatory';
import { fetchMembers } from '@/services/api';
import { fetchPrivacyRequest, updatePrivacyRequest, type PrivacyRequest, type PrivacyRequestInput } from '@/services/registers';

export default function PrivacyRequestScreen() {
  const { requestId = '' } = useLocalSearchParams<{ requestId: string }>();
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const userId = org?.userId ?? '';
  const qc = useQueryClient();
  const now = useNow(60_000);
  const [letter, setLetter] = useState(false);
  const q = useQuery({ queryKey: ['privacyRequest', requestId], queryFn: () => fetchPrivacyRequest(orgId, requestId), enabled: !!orgId && !!requestId });
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => fetchMembers(orgId), enabled: !!orgId });
  const save = useMutation({
    mutationFn: (fields: PrivacyRequestInput) => updatePrivacyRequest(requestId, fields),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['privacyRequest', requestId] });
      qc.invalidateQueries({ queryKey: ['privacyRequests', orgId] });
      qc.invalidateQueries({ queryKey: ['registerEvents', requestId] });
    },
  });
  const r = q.data;
  const [outcome, setOutcome] = useState('');
  const [due, setDue] = useState('');
  useEffect(() => { if (r) { setOutcome(r.outcome ?? ''); setDue(toLocalText(r.due_at)); } }, [r?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  if (q.isLoading) return <Page title="Request" backLabel="Requests"><Loading /></Page>;
  if (!r) return <Page title="Request" backLabel="Requests"><ErrorText error={q.error ?? new Error('Request not found.')} /></Page>;

  const closed = r.status === 'completed' || r.status === 'rejected';
  const type = REQUEST_TYPES.find((t) => t.value === r.request_type);
  const reportOrg: ReportOrg = { name: org?.org?.name ?? 'Your organisation', contactName: org?.profile?.full_name ?? null, contactEmail: org?.profile?.email ?? null };
  const needsProcessors = r.request_type === 'erasure' || r.request_type === 'correction' || r.request_type === 'consent_withdrawal';
  const close = (status: 'completed' | 'rejected') => save.mutate({ status, outcome: outcome.trim() || null });

  return (
    <Page title={`${requestTypeLabel(r.request_type)} — ${r.principal_name}`}
      subtitle={`${r.reference} · DPDP Act ${type?.section ?? ''} · ${channelLabel(r.channel)} · received ${fmtIST(r.received_at)}`}
      backLabel="Requests" onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
        <Badge label={REQUEST_STATUS_LABEL[r.status] ?? r.status} tone={r.status === 'completed' ? 'success' : 'default'} />
        <ObligationBadge state={requestState(r, now)} />
      </View>
      <ErrorText error={save.error} />

      <Section title="Request">
        <Muted>Contact</Muted><Body>{r.principal_contact}</Body>
        <Muted>Respond by</Muted><Body>{fmtIST(r.due_at)}</Body>
        {r.details ? <Body>{r.details}</Body> : null}
        {!closed ? (
          <>
            <Field label="Change due date" value={due} onChangeText={setDue} placeholder="YYYY-MM-DD HH:mm" autoCapitalize="none" />
            {due !== toLocalText(r.due_at) ? (
              <PressableButton size="sm" title="Save due date" loading={save.isPending} disabled={!fromLocalText(due)} onPress={() => save.mutate({ due_at: fromLocalText(due) ?? r.due_at })} />
            ) : null}
          </>
        ) : null}
      </Section>

      <Section title="Handling">
        <Toggle label="Identity of the Data Principal verified" value={!!r.identity_verified_at} disabled={closed || save.isPending}
          help="Confirm the request comes from the person (or their nominee) before disclosing or changing data."
          onChange={(v) => save.mutate({ identity_verified_at: v ? new Date().toISOString() : null, ...(v && r.status === 'received' ? { status: 'in_progress' as const } : {}) })} />
        {needsProcessors ? (
          <Toggle label="Data Processors told to act on it" value={!!r.processors_notified_at} disabled={closed || save.isPending}
            help="Corrections, erasure and consent withdrawal must also be carried out by processors holding the data."
            onChange={(v) => save.mutate({ processors_notified_at: v ? new Date().toISOString() : null })} />
        ) : null}
        <Chips<PrivacyRequest['status']> label="Status" value={r.status} disabled={save.isPending}
          onChange={(s) => (s === 'completed' || s === 'rejected' ? close(s) : save.mutate({ status: s }))}
          options={Object.entries(REQUEST_STATUS_LABEL).map(([value, label]) => ({ value: value as PrivacyRequest['status'], label }))} />
        <Chips label="Owner" value={r.owner_id ?? ''} disabled={closed || save.isPending} onChange={(v) => save.mutate({ owner_id: v || null })}
          options={[{ value: '', label: 'Unassigned' }, ...(members.data ?? []).filter((m: any) => m.status !== 'inactive').map((m: any) => ({ value: m.user_id, label: m.profile?.full_name || m.profile?.email || 'Member' }))]} />
        <Field label="Outcome (required to close)" value={outcome} editable={!closed} multiline onChangeText={setOutcome}
          placeholder="What was done — or, if refused, the reason (e.g. data must be kept under a law)." />
        {!closed ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {outcome !== (r.outcome ?? '') ? <PressableButton size="sm" variant="secondary" title="Save outcome" loading={save.isPending} onPress={() => save.mutate({ outcome: outcome.trim() || null })} /> : null}
            <PressableButton size="sm" variant="secondary" title="Refuse request" disabled={save.isPending} onPress={() => close('rejected')} />
            <PressableButton size="sm" title="Mark completed" disabled={save.isPending} onPress={() => close('completed')} />
          </View>
        ) : <Muted>Closed {fmtIST(r.completed_at)}. Change the status to reopen it.</Muted>}
        <PressableButton size="sm" variant="ghost" title="Draft reply to the Data Principal" onPress={() => setLetter(true)} />
      </Section>

      <Section title="History">
        <RegisterHistory orgId={orgId} userId={userId} register="privacy_request" recordId={r.id} />
      </Section>

      {letter ? (
        <DocumentSheet visible onClose={() => setLetter(false)} title="Reply to the Data Principal"
          text={requestResponseLetter({ ...r, outcome }, reportOrg)} fileName={`${r.reference}-response.txt`}
          orgId={orgId} userId={userId} controlCode={type?.control ?? 'DPDP-S13'}
          evidenceTitle={`${r.reference} — response to ${requestTypeLabel(r.request_type).toLowerCase()} request`} />
      ) : null}
    </Page>
  );
}
