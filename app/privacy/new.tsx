import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PressableButton } from '@/components/motion/PressableButton';
import { Chips, ErrorText, Field, Page, Section, fromLocalText, toLocalText } from '@/components/compliance/kit';
import { useCurrentOrg } from '@/hooks/useOrg';
import { REQUEST_CHANNELS, REQUEST_TYPES, channelLabel } from '@/lib/regulatory';
import { createPrivacyRequest, type PrivacyRequest } from '@/services/registers';

const DAY = 86_400_000;

export default function NewPrivacyRequestScreen() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const now = new Date();
  const [f, setF] = useState({
    type: 'access', name: '', contact: '', channel: 'email', details: '',
    received: toLocalText(now.toISOString()), due: toLocalText(new Date(now.getTime() + 90 * DAY).toISOString()),
  });
  const onReceived = (v: string) => {
    const d = fromLocalText(v);
    setF({ ...f, received: v, due: d ? toLocalText(new Date(new Date(d).getTime() + 90 * DAY).toISOString()) : f.due });
  };
  const create = useMutation({
    mutationFn: () => {
      const receivedAt = fromLocalText(f.received);
      const dueAt = fromLocalText(f.due);
      if (!f.name.trim()) throw new Error('Enter the name of the Data Principal.');
      if (f.contact.trim().length < 3) throw new Error('Enter how to reach them (email or phone).');
      if (!receivedAt || !dueAt) throw new Error('Enter the received and due dates as 2026-12-17 14:30.');
      return createPrivacyRequest(orgId, {
        request_type: f.type as PrivacyRequest['request_type'], principal_name: f.name.trim(), principal_contact: f.contact.trim(),
        channel: f.channel, details: f.details.trim() || null, received_at: receivedAt, due_at: dueAt,
      });
    },
    onSuccess: (x) => {
      qc.invalidateQueries({ queryKey: ['privacyRequests', orgId] });
      r.replace(`/privacy/${x.id}`);
    },
  });
  return (
    <Page title="Log a request" subtitle="Record it the day it arrives." backLabel="Requests">
      <Section>
        <Chips label="Type of request" value={f.type} onChange={(v) => setF({ ...f, type: v })}
          options={REQUEST_TYPES.map((t) => ({ value: t.value, label: `${t.label} (${t.section})` }))} />
        <Field label="Data Principal’s name *" value={f.name} onChangeText={(v) => setF({ ...f, name: v })} />
        <Field label="Email or phone *" value={f.contact} onChangeText={(v) => setF({ ...f, contact: v })} autoCapitalize="none" />
        <Chips label="Received through" value={f.channel} onChange={(v) => setF({ ...f, channel: v })}
          options={REQUEST_CHANNELS.map((c) => ({ value: c, label: channelLabel(c) }))} />
        <Field label="Received at" value={f.received} onChangeText={onReceived} placeholder="YYYY-MM-DD HH:mm" autoCapitalize="none" />
        <Field label="Respond by" value={f.due} onChangeText={(v) => setF({ ...f, due: v })} placeholder="YYYY-MM-DD HH:mm" autoCapitalize="none"
          hint="Defaults to 90 days, the longest the DPDP Rules allow. Set your published, shorter period if you have one." />
        <Field label="What they asked for" value={f.details} onChangeText={(v) => setF({ ...f, details: v })} multiline />
      </Section>
      <ErrorText error={create.error} />
      <PressableButton title="Log request" loading={create.isPending} onPress={() => create.mutate()} />
    </Page>
  );
}
