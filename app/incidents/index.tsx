import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { PressableButton } from '@/components/motion/PressableButton';
import { Chips, Empty, ErrorText, Loading, Page, Row, Stat, toTone, useNow } from '@/components/compliance/kit';
import { useCurrentOrg } from '@/hooks/useOrg';
import { categoryLabel, fmtIST, incidentObligations, nextIncidentDeadline, stateTone } from '@/lib/regulatory';
import { fetchIncidents } from '@/services/registers';

type Tab = 'open' | 'closed' | 'all';

export default function IncidentsScreen() {
  const r = useRouter();
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const now = useNow();
  const [tab, setTab] = useState<Tab>('open');
  const q = useQuery({ queryKey: ['incidents', orgId], queryFn: () => fetchIncidents(orgId), enabled: !!orgId, refetchInterval: 60_000 });
  const list = q.data ?? [];
  const s = useMemo(() => {
    const open = list.filter((i) => i.status !== 'closed');
    const o = open.map((i) => incidentObligations(i, now));
    return {
      open: open.length,
      certInDue: o.filter((x) => x.certIn.kind === 'due').length,
      certInOverdue: o.filter((x) => x.certIn.kind === 'overdue').length,
      boardDue: o.filter((x) => x.dpbReport.kind === 'due' || x.dpbReport.kind === 'overdue').length,
    };
  }, [list, now]);
  const visible = list.filter((i) => (tab === 'all' ? true : tab === 'open' ? i.status !== 'closed' : i.status === 'closed'));

  return (
    <Page
      title="Incident Register"
      subtitle="Log incidents and personal data breaches the moment they’re noticed. The CERT-In 6-hour and DPDP 72-hour clocks start at detection."
      backLabel="Dashboard"
      right={<PressableButton size="sm" title="Report incident" onPress={() => r.push('/incidents/new')} />}
      onRefresh={() => void q.refetch()}
      refreshing={q.isRefetching}
    >
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Stat label="Open" value={s.open} />
        <Stat label="CERT-In due" value={s.certInDue} tone={s.certInDue ? 'warning' : undefined} />
        <Stat label="CERT-In overdue" value={s.certInOverdue} tone={s.certInOverdue ? 'critical' : undefined} />
        <Stat label="Board reports" value={s.boardDue} tone={s.boardDue ? 'warning' : undefined} />
      </View>
      <Chips<Tab> value={tab} onChange={setTab} options={[
        { value: 'open', label: `Open (${list.filter((i) => i.status !== 'closed').length})` },
        { value: 'closed', label: `Closed (${list.filter((i) => i.status === 'closed').length})` },
        { value: 'all', label: `All (${list.length})` },
      ]} />
      {q.isLoading ? <Loading /> : q.isError ? <ErrorText error={q.error} /> : visible.length === 0 ? (
        <Empty title={tab === 'closed' ? 'No closed incidents' : 'No open incidents'} body="Report an incident as soon as it is noticed — the regulatory clocks start then." />
      ) : visible.map((i) => {
        const next = i.status === 'closed' ? null : nextIncidentDeadline(i, now);
        return (
          <Row key={i.id} code={`${i.reference} · ${i.severity.toUpperCase()}${i.personal_data_involved ? ' · PERSONAL DATA' : ''}`}
            title={i.title}
            meta={`${categoryLabel(i.category)} · detected ${fmtIST(i.detected_at)}`}
            badge={next ? next.label : i.status}
            tone={next ? toTone(stateTone(next.state)) : 'default'}
            onPress={() => r.push(`/incidents/${i.id}`)} />
        );
      })}
    </Page>
  );
}
