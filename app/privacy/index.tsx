import { useState } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { PressableButton } from '@/components/motion/PressableButton';
import { Chips, Empty, ErrorText, Loading, Page, Row, Stat, toTone, useNow } from '@/components/compliance/kit';
import { useCurrentOrg } from '@/hooks/useOrg';
import { fmtIST, requestState, requestTypeLabel, stateText, stateTone } from '@/lib/regulatory';
import { fetchPrivacyRequests } from '@/services/registers';
import { REQUEST_STATUS_LABEL } from '@/components/compliance/registers';


type Tab = 'open' | 'closed' | 'all';
const isClosed = (s: string) => s === 'completed' || s === 'rejected';

export default function PrivacyRequestsScreen() {
  const r = useRouter();
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const now = useNow(60_000);
  const [tab, setTab] = useState<Tab>('open');
  const q = useQuery({ queryKey: ['privacyRequests', orgId], queryFn: () => fetchPrivacyRequests(orgId), enabled: !!orgId });
  const list = q.data ?? [];
  const open = list.filter((x) => !isClosed(x.status));
  const overdue = open.filter((x) => requestState(x, now).kind === 'overdue').length;
  const closed = list.filter((x) => isClosed(x.status));
  const onTime = closed.filter((x) => x.completed_at && new Date(x.completed_at) <= new Date(x.due_at)).length;
  const visible = list.filter((x) => (tab === 'all' ? true : tab === 'open' ? !isClosed(x.status) : isClosed(x.status)));
  return (
    <Page title="Data Principal Requests"
      subtitle="Access, correction, erasure, grievances, nominations and consent withdrawals under the DPDP Act, each with a response deadline (90 days at most)."
      backLabel="Dashboard"
      right={<PressableButton size="sm" title="Log request" onPress={() => r.push('/privacy/new')} />}
      onRefresh={() => void q.refetch()} refreshing={q.isRefetching}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        <Stat label="Open" value={open.length} />
        <Stat label="Overdue" value={overdue} tone={overdue ? 'critical' : undefined} />
        <Stat label="Closed on time" value={closed.length ? `${Math.round((onTime / closed.length) * 100)}%` : '—'} />
      </View>
      <Chips<Tab> value={tab} onChange={setTab} options={[
        { value: 'open', label: `Open (${open.length})` }, { value: 'closed', label: `Closed (${closed.length})` }, { value: 'all', label: `All (${list.length})` },
      ]} />
      {q.isLoading ? <Loading /> : q.isError ? <ErrorText error={q.error} /> : visible.length === 0 ? (
        <Empty title="No requests here" body="Log every request or grievance the day it arrives — the deadline runs from then." />
      ) : visible.map((x) => {
        const st = requestState(x, now);
        return (
          <Row key={x.id} code={`${x.reference} · ${REQUEST_STATUS_LABEL[x.status] ?? x.status}`}
            title={`${requestTypeLabel(x.request_type)} — ${x.principal_name}`}
            meta={`Received ${fmtIST(x.received_at)} · due ${fmtIST(x.due_at)}`}
            badge={stateText(st)} tone={toTone(stateTone(st))}
            onPress={() => r.push(`/privacy/${x.id}`)} />
        );
      })}
    </Page>
  );
}
