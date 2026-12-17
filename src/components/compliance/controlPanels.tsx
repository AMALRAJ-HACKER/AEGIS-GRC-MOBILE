// Control and evidence trust panels — the mobile counterparts of the web
// app's readiness explanation, periodic review card and evidence review panel.

import { useState } from 'react';
import { Text, View } from 'react-native';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/Badge';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { PressableButton } from '@/components/motion/PressableButton';
import { useCurrentOrg } from '@/hooks/useOrg';
import { READINESS_LABEL, READINESS_TONE, REVIEW_FREQUENCY_LABEL } from '@/lib/readiness';
import { fmtDate } from '@/lib/format';
import { fetchControlReviews, fetchMembers, recordControlReview, reviewEvidence, type ControlRow } from '@/services/api';
import { colors, fontFamilies } from '@/lib/design-tokens';
import { Body, Chips, ErrorText, Field, Muted, Section, toTone } from './kit';
import { REVIEWER_ROLES, reviewDueState } from './policy';

const READINESS_HELP: Record<string, string> = {
  verified: 'Counts towards the score: marked implemented and backed by approved, current evidence (or fully covered by passing automated checks).',
  needs_evidence: 'Marked implemented, but no current evidence is linked. It does not count until evidence is uploaded.',
  awaiting_review: 'Evidence is linked but nobody has approved it yet. It counts once a reviewer approves it.',
  failing: 'Marked non-compliant, or an automated check linked to it is failing.',
  in_progress: 'Work has started but it is not implemented yet.',
  not_started: 'Nothing recorded yet.',
  not_applicable: 'Out of scope, with a recorded reason. Excluded from the score.',
};

/** Readiness, what an auditor expects, cadence and N/A reason. */
export function ReadinessPanel({ control }: { control: ControlRow }) {
  return (
    <Section title="Audit readiness" right={<Badge label={READINESS_LABEL[control.readiness]} tone={toTone(READINESS_TONE[control.readiness])} />}>
      <Muted>{READINESS_HELP[control.readiness]}</Muted>
      {control.readiness === 'not_applicable' && control.naReason ? <Body>Reason: {control.naReason}</Body> : null}
      {control.evidenceGuidance ? (
        <View style={{ gap: 4, marginTop: 4 }}>
          <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 13, color: colors.navy }}>What an auditor expects to see</Text>
          <Body style={{ fontSize: 13 }}>{control.evidenceGuidance}</Body>
        </View>
      ) : null}
      {control.automationCoverage === 'partial' ? (
        <Muted>Automated checks support this control but can’t prove it alone — upload a document as well.</Muted>
      ) : null}
      {control.automatedStatus ? <Muted>Automated checks: {control.automatedStatus}</Muted> : null}
    </Section>
  );
}

/** Asks for the reason before a control is marked Not applicable. */
export function NaReasonSheet({ visible, onClose, onConfirm, saving }: { visible: boolean; onClose: () => void; onConfirm: (reason: string) => void; saving: boolean }) {
  const [reason, setReason] = useState('');
  return (
    <BottomSheet visible={visible} onClose={onClose} title="Why is it not applicable?">
      <View style={{ gap: 10 }}>
        <Muted>Auditors ask for the reason a control is out of scope. It is shown in the readiness report.</Muted>
        <Field label="Reason *" value={reason} onChangeText={setReason} multiline placeholder="e.g. We don’t process card payments; PCI scope is handled by Razorpay." />
        <PressableButton title="Mark not applicable" loading={saving} disabled={reason.trim().length < 5} onPress={() => onConfirm(reason.trim())} />
      </View>
    </BottomSheet>
  );
}

/** Periodic review on the control's cadence. */
export function ControlReviewPanel({ control }: { control: ControlRow }) {
  const { data: org } = useCurrentOrg();
  const userId = org?.userId ?? '';
  const role = org?.role ?? 'staff';
  const qc = useQueryClient();
  const id = control.assessmentId!;
  const [open, setOpen] = useState(false);
  const [outcome, setOutcome] = useState<'effective' | 'needs_work'>('effective');
  const [note, setNote] = useState('');
  const reviews = useQuery({ queryKey: ['controlReviews', id], queryFn: () => fetchControlReviews(id), enabled: !!id });
  const record = useMutation({
    mutationFn: () => recordControlReview(id, outcome, note),
    onSuccess: () => {
      setOpen(false); setNote(''); setOutcome('effective');
      qc.invalidateQueries({ queryKey: ['controlReviews', id] });
      qc.invalidateQueries({ queryKey: ['controls'] });
      qc.invalidateQueries({ queryKey: ['tasks'] });
      qc.invalidateQueries({ queryKey: ['fwStats'] });
      qc.invalidateQueries({ queryKey: ['controlHistory', id] });
    },
  });
  const canRecord = REVIEWER_ROLES.has(role) || control.ownerId === userId;
  const due = reviewDueState(control.nextReviewDue);
  return (
    <Section title="Periodic review" right={due === 'overdue' ? <Badge label="Overdue" tone="critical" /> : due === 'soon' ? <Badge label="Due soon" tone="warning" /> : undefined}>
      <Muted>
        {control.reviewFrequency ? `${REVIEW_FREQUENCY_LABEL[control.reviewFrequency] ?? control.reviewFrequency} · ` : ''}
        Last reviewed {control.lastReviewedAt ? fmtDate(control.lastReviewedAt) : 'never'} · next{' '}
        {control.nextReviewDue ? fmtDate(control.nextReviewDue) : control.status === 'implemented' ? 'not scheduled' : 'set when implemented'}
      </Muted>
      {(reviews.data ?? []).slice(0, 5).map((rv) => (
        <View key={rv.id} style={{ borderLeftWidth: 2, borderLeftColor: rv.outcome === 'effective' ? colors.emerald : colors.amber, paddingLeft: 10, gap: 2 }}>
          <Body style={{ fontSize: 13 }}><Text style={{ fontWeight: '700' }}>{rv.outcome === 'effective' ? 'Working as described' : 'Needs work'}</Text> — {rv.note}</Body>
          <Muted style={{ fontFamily: fontFamilies.mono, fontSize: 11 }}>{fmtDate(rv.reviewed_at)}{rv.reviewer?.full_name ? ` · ${rv.reviewer.full_name}` : ''} · {rv.evidence_count} approved evidence</Muted>
        </View>
      ))}
      {canRecord ? <PressableButton size="sm" variant="secondary" title="Record review" onPress={() => setOpen(true)} /> : null}
      <BottomSheet visible={open} onClose={() => setOpen(false)} title={`Review ${control.controlCode}`}>
        <View style={{ gap: 10 }}>
          <Muted>Confirm the control still works as described and its evidence is current. The review is recorded permanently and sets the next due date.</Muted>
          <Chips<'effective' | 'needs_work'> value={outcome} onChange={setOutcome}
            options={[{ value: 'effective', label: 'Working as described' }, { value: 'needs_work', label: 'Needs work' }]} />
          {outcome === 'needs_work' && control.status === 'implemented' ? <Muted style={{ color: colors.amberText }}>The control will move to Needs review until it is fixed.</Muted> : null}
          <Field label="What did you check? *" value={note} onChangeText={setNote} multiline
            placeholder="e.g. Compared the user list with HR leavers for Oct–Dec; all access removed within 24 hours." />
          <ErrorText error={record.error} />
          <PressableButton title="Record review" loading={record.isPending} disabled={note.trim().length < 10} onPress={() => record.mutate()} />
        </View>
      </BottomSheet>
    </Section>
  );
}

/** Approve / reject uploaded evidence; the database enforces the same rules. */
export function EvidenceReviewPanel({ item }: { item: any }) {
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const userId = org?.userId ?? '';
  const role = org?.role ?? 'staff';
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => fetchMembers(orgId), enabled: !!orgId });
  const nameOf = (id?: string | null) => {
    const m = (members.data ?? []).find((x: any) => x.user_id === id) as any;
    return m?.profile?.full_name || m?.profile?.email || 'a reviewer';
  };
  const otherReviewers = (members.data ?? []).filter((m: any) => m.user_id !== userId && m.status === 'active' && REVIEWER_ROLES.has(m.role)).length;
  const review = useMutation({
    mutationFn: (d: 'approved' | 'rejected') => reviewEvidence(item.id, d, note),
    onSuccess: () => {
      setNote('');
      qc.invalidateQueries({ queryKey: ['evidence'] });
      qc.invalidateQueries({ queryKey: ['controls'] });
      qc.invalidateQueries({ queryKey: ['fwStats'] });
      qc.invalidateQueries({ queryKey: ['pendingEvidence'] });
      qc.invalidateQueries({ queryKey: ['controlEvidence'] });
    },
  });
  const isUploader = item.owner_id === userId;
  const canReview = REVIEWER_ROLES.has(role);
  const blocked = isUploader && otherReviewers > 0;
  const status = item.status as string;
  return (
    <Section title="Review" tone={status === 'approved' ? undefined : status === 'rejected' ? 'critical' : 'warning'}>
      {status === 'approved' || status === 'rejected' ? (
        <>
          <Body style={{ fontWeight: '600', color: status === 'approved' ? colors.emerald : colors.crimson }}>
            {status === 'approved' ? 'Approved' : 'Rejected'} by {item.reviewed_by ? nameOf(item.reviewed_by) : 'a reviewer'}
            {item.reviewed_at ? ` on ${fmtDate(item.reviewed_at)}` : ''}{item.self_reviewed ? ' (self-reviewed)' : ''}
          </Body>
          {item.review_note ? <Body style={{ fontSize: 13 }}>{item.review_note}</Body> : null}
        </>
      ) : (
        <Muted>Waiting for review. It counts as proof only after an administrator, GRC analyst or auditor — other than the uploader — approves it.</Muted>
      )}
      {canReview && !blocked && status !== 'expired' ? (
        <>
          <Field label={status === 'pending' ? 'Review note (required to reject)' : 'Change the decision — note'} value={note} onChangeText={setNote} multiline
            placeholder="What you checked, e.g. “Matches the Q4 access review export.”" />
          {isUploader ? <Muted style={{ color: colors.amberText }}>You uploaded this and nobody else can review, so it will be marked self-reviewed.</Muted> : null}
          <ErrorText error={review.error} />
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            {status !== 'rejected' ? <PressableButton size="sm" variant="secondary" title="Reject" disabled={review.isPending} loading={review.isPending && review.variables === 'rejected'} onPress={() => review.mutate('rejected')} /> : null}
            {status !== 'approved' ? <PressableButton size="sm" title="Approve" disabled={review.isPending} loading={review.isPending && review.variables === 'approved'} onPress={() => review.mutate('approved')} /> : null}
          </View>
        </>
      ) : null}
      {canReview && blocked && status === 'pending' ? <Muted>You uploaded this, so another reviewer needs to approve it.</Muted> : null}
    </Section>
  );
}
