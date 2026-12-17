import { useEffect, useMemo } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query';
import { Empty, Loading, Muted, Page, Row, Section, Stat, toTone, type Tone } from '@/components/compliance/kit';
import { POLICY_APPROVER_ROLES, REVIEWER_ROLES, reviewDueState } from '@/components/compliance/policy';
import { useCurrentOrg } from '@/hooks/useOrg';
import { READINESS_LABEL, READINESS_TONE } from '@/lib/readiness';
import { fmtDate } from '@/lib/format';
import { fetchControls, fetchFrameworkStats, fetchMembers, fetchPendingEvidence, fetchTasks, syncReviewTasks, type ControlRow } from '@/services/api';
import { fetchPolicies } from '@/services/policies';

type Owned = ControlRow & { frameworkId: string; frameworkName: string };
type Action = { control: Owned; reason: string; rank: number; tone: Tone | null };

/** What the compliance programme needs from this person next. */
export default function MyWorkScreen() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const userId = org?.userId ?? '';
  const role = org?.role ?? 'staff';
  const isReviewer = REVIEWER_ROLES.has(role);
  const isApprover = POLICY_APPROVER_ROLES.has(role);
  const isAdmin = ['super_admin', 'org_admin', 'grc_analyst'].includes(role);

  useEffect(() => {
    if (!orgId) return;
    void syncReviewTasks(orgId).then((n) => { if (n > 0) qc.invalidateQueries({ queryKey: ['tasks', orgId] }); });
  }, [orgId, qc]);

  const stats = useQuery({ queryKey: ['fwStats', orgId], queryFn: () => fetchFrameworkStats(orgId), enabled: !!orgId });
  const activated = (stats.data ?? []).filter((f) => f.activated);
  const controlQs = useQueries({ queries: activated.map((f) => ({ queryKey: ['controls', orgId, f.id], queryFn: () => fetchControls(orgId, f.id), enabled: !!orgId })) });
  const tasks = useQuery({ queryKey: ['tasks', orgId], queryFn: () => fetchTasks(orgId), enabled: !!orgId });
  const pending = useQuery({ queryKey: ['pendingEvidence', orgId], queryFn: () => fetchPendingEvidence(orgId), enabled: !!orgId && isReviewer });
  const members = useQuery({ queryKey: ['members', orgId], queryFn: () => fetchMembers(orgId), enabled: !!orgId && (isReviewer || isApprover) });
  const policies = useQuery({ queryKey: ['policies', orgId], queryFn: () => fetchPolicies(orgId).catch(() => []), enabled: !!orgId && isApprover });

  const all: Owned[] = useMemo(() => controlQs.flatMap((q, i) =>
    ((q.data?.controls ?? []) as ControlRow[]).map((c) => ({ ...c, frameworkId: activated[i].id, frameworkName: activated[i].name }))),
  [controlQs, activated]);
  const mine = all.filter((c) => c.ownerId === userId && c.readiness !== 'not_applicable');
  const actions = useMemo(() => {
    const out: Action[] = [];
    for (const c of mine) {
      const due = reviewDueState(c.nextReviewDue);
      if (c.readiness === 'failing') out.push({ control: c, reason: 'Failing — fix the issue or its automated check', rank: 0, tone: 'critical' });
      else if (due === 'overdue') out.push({ control: c, reason: `Review overdue (was due ${fmtDate(c.nextReviewDue!)})`, rank: 1, tone: 'critical' });
      else if (c.readiness === 'needs_evidence') out.push({ control: c, reason: 'Marked implemented — upload evidence that proves it', rank: 2, tone: 'warning' });
      else if (due === 'soon') out.push({ control: c, reason: `Review due ${fmtDate(c.nextReviewDue!)}`, rank: 3, tone: 'warning' });
      else if (c.readiness === 'in_progress') out.push({ control: c, reason: 'In progress — finish implementing it', rank: 4, tone: 'info' });
      else if (c.readiness === 'not_started') out.push({ control: c, reason: 'Not started', rank: 5, tone: null });
    }
    return out.sort((a, b) => a.rank - b.rank || a.control.controlCode.localeCompare(b.control.controlCode, undefined, { numeric: true }));
  }, [mine]);

  const active = (m: any) => m.status === 'active';
  const otherReviewers = ((members.data ?? []) as any[]).filter((m) => m.user_id !== userId && active(m) && REVIEWER_ROLES.has(m.role)).length;
  const otherApprovers = ((members.data ?? []) as any[]).filter((m) => m.user_id !== userId && active(m) && POLICY_APPROVER_ROLES.has(m.role)).length;
  const toReview = (pending.data ?? []).filter((e) => e.owner_id !== userId || otherReviewers === 0);
  const policiesToApprove = (policies.data ?? []).filter((p) => {
    const v = p.versions?.[0] as any;
    return v?.status === 'submitted' && (v.authored_by !== userId || otherApprovers === 0);
  });
  const myTasks = ((tasks.data ?? []) as any[]).filter((t) => t.assigned_to === userId && !['done', 'approved'].includes(t.status))
    .sort((a, b) => (a.due_date ?? '9999').localeCompare(b.due_date ?? '9999'));
  const unowned = activated.map((f, i) => ({ id: f.id, name: f.name,
    count: ((controlQs[i]?.data?.controls ?? []) as ControlRow[]).filter((c) => !c.ownerId && c.readiness !== 'not_applicable').length }))
    .filter((f) => f.count > 0);
  const awaiting = mine.filter((c) => c.readiness === 'awaiting_review').length;
  const loading = stats.isLoading || controlQs.some((q) => q.isLoading);

  return (
    <Page title="My Work" subtitle="What the compliance programme needs from you next, across every activated framework." backLabel="Dashboard"
      onRefresh={() => { void stats.refetch(); controlQs.forEach((q) => void q.refetch()); void tasks.refetch(); void pending.refetch(); }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Stat label="Controls you own" value={mine.length} />
        <Stat label="Need action" value={actions.filter((a) => a.rank <= 3).length} tone={actions.some((a) => a.rank <= 1) ? 'critical' : actions.some((a) => a.rank <= 3) ? 'warning' : undefined} />
        <Stat label="Evidence to review" value={isReviewer ? toReview.length : '—'} tone={isReviewer && toReview.length ? 'warning' : undefined} />
        <Stat label="Open tasks" value={myTasks.length} />
      </View>
      {loading ? <Loading /> : (
        <>
          <Section title="Your controls">
            {awaiting ? <Muted>{awaiting} more {awaiting === 1 ? 'is' : 'are'} waiting for a reviewer to approve the evidence.</Muted> : null}
            {actions.length === 0 ? (
              <Empty title={mine.length ? 'Nothing needs your attention' : 'You don’t own any controls yet'}
                body={mine.length ? 'Every control you own is verified and its reviews are up to date.' : 'An administrator can assign owners from a framework’s controls page.'} />
            ) : actions.slice(0, 40).map((a) => (
              <Row key={`${a.control.frameworkId}-${a.control.controlId}`} code={`${a.control.controlCode} · ${a.control.frameworkName}`}
                title={a.control.title} meta={a.reason} badge={READINESS_LABEL[a.control.readiness]}
                tone={a.tone ?? toTone(READINESS_TONE[a.control.readiness])}
                onPress={() => r.push(`/(tabs)/frameworks/${a.control.frameworkId}/${a.control.controlId}` as any)} />
            ))}
          </Section>
          {isReviewer ? (
            <Section title="Evidence waiting for your review">
              {toReview.length === 0 ? <Muted>No uploaded evidence is waiting for review.</Muted> : toReview.slice(0, 30).map((e) => (
                <Row key={e.id} title={e.title} meta={`Uploaded ${fmtDate(e.created_at)}${e.uploader?.full_name ? ` by ${e.uploader.full_name}` : ''} · ${e.links?.length ?? 0} control(s)`}
                  badge="Review" tone="warning" onPress={() => r.push(`/evidence/${e.id}` as any)} />
              ))}
            </Section>
          ) : null}
          {policiesToApprove.length ? (
            <Section title="Policies waiting for your approval">
              {policiesToApprove.map((p) => (
                <Row key={p.id} title={p.title} meta={`Version ${p.versions?.[0]?.version}`} badge="Approve" tone="warning" onPress={() => r.push(`/policies/${p.template_key}` as any)} />
              ))}
            </Section>
          ) : null}
          <Section title="Your tasks">
            {myTasks.length === 0 ? <Muted>No open tasks assigned to you.</Muted> : myTasks.slice(0, 20).map((t) => (
              <Row key={t.id} title={t.title} meta={t.due_date ? `Due ${fmtDate(t.due_date)}` : 'No due date'} badge={t.priority} tone={t.priority === 'critical' ? 'critical' : t.priority === 'high' ? 'warning' : 'default'}
                onPress={() => r.push(`/(tabs)/tasks/${t.id}` as any)} />
            ))}
          </Section>
          {isAdmin && unowned.length ? (
            <Section title="Controls with no owner" tone="warning">
              <Muted style={{ color: '#854D0A' }}>Every applicable control needs an owner — auditors ask who is accountable.</Muted>
              {unowned.map((f) => <Row key={f.id} title={f.name} meta={`${f.count} unowned`} onPress={() => r.push(`/(tabs)/frameworks/${f.id}` as any)} />)}
            </Section>
          ) : null}
        </>
      )}
    </Page>
  );
}
