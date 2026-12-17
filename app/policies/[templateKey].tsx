import { useEffect, useMemo, useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Badge } from '@/components/ui/Badge';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { PressableButton } from '@/components/motion/PressableButton';
import { Body, Chips, ErrorText, Field, Loading, Muted, Page, Section } from '@/components/compliance/kit';
import { PolicyText } from '@/components/compliance/PolicyText';
import { POLICY_APPROVER_ROLES, policyStateBadge } from '@/components/compliance/policy';
import { useCurrentOrg } from '@/hooks/useOrg';
import { missingPlaceholders, renderTemplate } from '@/lib/policies/engine';
import { POLICY_CSS, markdownToHtml } from '@/lib/policies/markdown';
import { templateByKey } from '@/lib/policies/templates';
import { fmtDate } from '@/lib/format';
import { fetchMembers } from '@/services/api';
import {
  approveVersion, createPolicyFromTemplate, fetchPolicy, fetchPolicyProfile, policyState, rejectVersion, saveDraft,
  startRevision, submitVersion, withdrawVersion, type PolicyVersion,
} from '@/services/policies';
import { colors, fontFamilies } from '@/lib/design-tokens';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!));

async function sharePdf(title: string, orgName: string, v: PolicyVersion, approverName: string | null) {
  const final = v.status === 'approved' || v.status === 'superseded';
  const footer = final
    ? `<p class="meta">Version ${v.version} · approved by ${esc(approverName ?? 'an approver')} on ${esc(fmtDate(v.approved_at!))}${v.self_approved ? ' (self-approved)' : ''}${v.status === 'superseded' ? ' · <b>superseded</b>' : ''}<br>SHA-256 of the approved text: <code>${v.content_sha256}</code></p>`
    : `<p class="meta"><b>DRAFT — version ${v.version}, not approved.</b></p>`;
  const html = `<!doctype html><html><head><meta charset="utf-8"><style>${POLICY_CSS} body{padding:28px} .meta{margin-top:28px;border-top:1px solid #e2e8f0;padding-top:8px;font-size:10px;color:#475569}</style></head>
<body><p style="font-size:10px;color:#475569">${esc(orgName)}</p><div class="policy-doc"><h1>${esc(title)}</h1>${markdownToHtml(v.content)}</div>${footer}</body></html>`;
  const { uri } = await Print.printToFileAsync({ html });
  if (await Sharing.isAvailableAsync()) await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: `${title} v${v.version}` });
}

export default function PolicyScreen() {
  const { templateKey = '' } = useLocalSearchParams<{ templateKey: string }>();
  const template = templateByKey(templateKey);
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const userId = org?.userId ?? '';
  const role = org?.role ?? 'staff';
  const qc = useQueryClient();

  const policyQ = useQuery({ queryKey: ['policy', orgId, templateKey], queryFn: () => fetchPolicy(orgId, templateKey), enabled: !!orgId && !!template });
  const profileQ = useQuery({ queryKey: ['policyProfile', orgId], queryFn: () => fetchPolicyProfile(orgId), enabled: !!orgId });
  const membersQ = useQuery({ queryKey: ['members', orgId], queryFn: () => fetchMembers(orgId), enabled: !!orgId });
  const nameOf = (id?: string | null) => {
    const m = (membersQ.data ?? []).find((x: any) => x.user_id === id) as any;
    return m ? (m.profile?.full_name || m.profile?.email) : null;
  };
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ['policy', orgId, templateKey] });
    qc.invalidateQueries({ queryKey: ['policies', orgId] });
  };

  const policy = policyQ.data ?? null;
  const latest = policy?.versions?.[0] ?? null;
  const approved = policy?.versions?.find((v) => v.status === 'approved') ?? null;
  const answers = profileQ.data?.answers ?? {};
  const preview = useMemo(() => (template ? renderTemplate(template.body, answers) : ''), [template, answers]);

  const [content, setContent] = useState('');
  const [summary, setSummary] = useState('');
  const [mode, setMode] = useState<'preview' | 'edit'>('preview');
  const [decision, setDecision] = useState<null | 'approve' | 'reject'>(null);
  const [note, setNote] = useState('');
  const [viewVersion, setViewVersion] = useState<PolicyVersion | null>(null);
  useEffect(() => {
    if (latest) { setContent(latest.content); setSummary(latest.change_summary ?? ''); }
  }, [latest?.id, latest?.updated_at]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = useMutation({ mutationFn: () => createPolicyFromTemplate(orgId, template!, answers), onSuccess: refresh });
  const save = useMutation({ mutationFn: () => saveDraft(latest!.id, { content, change_summary: summary.trim() || null }), onSuccess: refresh });
  const regen = useMutation({ mutationFn: () => saveDraft(latest!.id, { content: renderTemplate(template!.body, answers), answers }), onSuccess: refresh });
  const submit = useMutation({
    mutationFn: async () => {
      if (content !== latest!.content || summary !== (latest!.change_summary ?? '')) await saveDraft(latest!.id, { content, change_summary: summary.trim() || null });
      await submitVersion(latest!.id);
    },
    onSuccess: refresh,
  });
  const withdraw = useMutation({ mutationFn: () => withdrawVersion(latest!.id), onSuccess: refresh });
  const revise = useMutation({ mutationFn: () => startRevision(policy!, approved ?? latest!), onSuccess: refresh });
  const decide = useMutation({
    mutationFn: () => (decision === 'approve' ? approveVersion(orgId, policy!, latest!, note) : rejectVersion(latest!.id, note)),
    onSuccess: () => {
      setDecision(null); setNote(''); refresh();
      qc.invalidateQueries({ queryKey: ['evidence'] });
      qc.invalidateQueries({ queryKey: ['controls'] });
      qc.invalidateQueries({ queryKey: ['fwStats'] });
    },
  });
  const pdf = useMutation({
    mutationFn: (v: PolicyVersion) => sharePdf(template!.title, org?.org?.name ?? '', v, nameOf(v.approved_by)),
    onError: (e: any) => Alert.alert('Could not create the PDF', e?.message ?? 'Try again.'),
  });

  if (!template) return <Page title="Policy" backLabel="Policies"><ErrorText error={new Error('Unknown policy.')} /></Page>;
  if (policyQ.isLoading || profileQ.isLoading) return <Page title={template.title} backLabel="Policies"><Loading /></Page>;
  if (policyQ.isError) return <Page title={template.title} backLabel="Policies"><ErrorText error={policyQ.error} /></Page>;

  const state = policyState(policy);
  const badge = policyStateBadge(state);
  const editable = !!latest && (latest.status === 'draft' || latest.status === 'rejected');
  const missing = missingPlaceholders(editable ? content : latest?.content ?? preview);
  const otherApprovers = (membersQ.data ?? []).filter((m: any) => m.user_id !== userId && m.status === 'active' && POLICY_APPROVER_ROLES.has(m.role)).length;
  const isAuthor = latest?.authored_by === userId;
  const canDecide = latest?.status === 'submitted' && POLICY_APPROVER_ROLES.has(role) && (!isAuthor || otherApprovers === 0);
  const failed = [save, regen, submit, withdraw, revise, create].find((m) => m.isError);
  const printable = latest ? (approved && !editable && latest.status !== 'submitted' ? approved : latest) : null;

  return (
    <Page title={template.title} subtitle={template.summary} backLabel="Policies"
      right={printable ? <PressableButton size="sm" variant="secondary" title="PDF" loading={pdf.isPending} onPress={() => pdf.mutate(printable)} /> : undefined}
      onRefresh={() => void policyQ.refetch()} refreshing={policyQ.isRefetching}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
        <Badge label={badge.label} tone={badge.tone} />
        {template.frameworks.map((f) => <Badge key={f} label={f} />)}
        {policy?.review_due && state.kind === 'approved' ? <Muted>Review due {fmtDate(policy.review_due)}</Muted> : null}
      </View>
      {failed ? <ErrorText error={failed.error} /> : null}

      {!policy ? (
        <Section title="Preview">
          <Muted>Filled with your company details. Create a draft to edit it.</Muted>
          {missing.length ? <Muted style={{ color: '#854D0A' }}>Highlighted [[placeholders]] come from missing company details.</Muted> : null}
          <PressableButton title="Create draft" loading={create.isPending} onPress={() => create.mutate()} />
          <PolicyText content={preview} />
        </Section>
      ) : latest ? (
        <Section title={`Version ${latest.version}${editable ? ' — draft' : ''}`}>
          {latest.status === 'rejected' && latest.review_note ? (
            <Section tone="warning"><Body><Text style={{ fontWeight: '700' }}>Changes requested: </Text>{latest.review_note}</Body></Section>
          ) : null}
          {latest.status === 'submitted' ? (
            <Section tone="info">
              <Body>Submitted {latest.submitted_at ? fmtDate(latest.submitted_at) : ''} by {nameOf(latest.authored_by) ?? 'its author'}; waiting for approval{isAuthor && otherApprovers > 0 ? ' by someone else' : ''}.</Body>
            </Section>
          ) : null}
          {editable ? (
            <>
              <Chips<'preview' | 'edit'> value={mode} onChange={setMode} options={[{ value: 'preview', label: 'Preview' }, { value: 'edit', label: 'Edit text' }]} />
              {mode === 'edit' ? (
                <Field label="Policy text (Markdown)" value={content} onChangeText={setContent} multiline
                  style={{ minHeight: 420, fontFamily: fontFamilies.mono, fontSize: 12 }} />
              ) : <PolicyText content={content} />}
              <Field label="What changed (shown in the version history)" value={summary} onChangeText={setSummary} placeholder="e.g. Added our on-call rota" />
              {missing.length ? <Muted style={{ color: '#854D0A' }}>Fill in before submitting: {missing.map((m) => `[[${m}]]`).join(', ')}</Muted> : null}
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <PressableButton size="sm" variant="secondary" title="Save draft" loading={save.isPending}
                  disabled={content === latest.content && summary === (latest.change_summary ?? '')} onPress={() => save.mutate()} />
                <PressableButton size="sm" title="Submit for approval" loading={submit.isPending}
                  disabled={missing.length > 0 || content.trim().length < 50} onPress={() => submit.mutate()} />
                <PressableButton size="sm" variant="ghost" title="Regenerate from template" loading={regen.isPending}
                  onPress={() => Alert.alert('Regenerate from template?', 'This replaces the draft with the template filled with your current company details. Your edits will be lost.', [
                    { text: 'Cancel', style: 'cancel' }, { text: 'Regenerate', style: 'destructive', onPress: () => regen.mutate() },
                  ])} />
              </View>
            </>
          ) : (
            <>
              <PolicyText content={latest.content} />
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                {latest.status === 'submitted' && (isAuthor || POLICY_APPROVER_ROLES.has(role))
                  ? <PressableButton size="sm" variant="secondary" title="Withdraw to edit" loading={withdraw.isPending} onPress={() => withdraw.mutate()} /> : null}
                {canDecide ? (
                  <>
                    <PressableButton size="sm" variant="secondary" title="Send back" onPress={() => setDecision('reject')} />
                    <PressableButton size="sm" title="Approve" onPress={() => setDecision('approve')} />
                  </>
                ) : null}
                {latest.status === 'approved' ? <PressableButton size="sm" variant="secondary" title="Start revision" loading={revise.isPending} onPress={() => revise.mutate()} /> : null}
              </View>
            </>
          )}
        </Section>
      ) : null}

      <Section title="Controls">
        <Muted>Evidence for (linked when approved)</Muted>
        <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.navy }}>{template.satisfies.join('  ')}</Text>
        <Muted>Also supports — auditors also expect records that the policy is followed</Muted>
        <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkSecondary }}>{template.supports.join('  ')}</Text>
      </Section>

      {policy ? (
        <Section title="Versions">
          {(policy.versions ?? []).map((v) => (
            <View key={v.id} style={{ gap: 2, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 }}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text onPress={() => setViewVersion(v)} style={{ fontFamily: fontFamilies.sansSemiBold, color: colors.navy, textDecorationLine: 'underline' }}>Version {v.version}</Text>
                <Badge label={v.status} tone={v.status === 'approved' ? 'success' : v.status === 'rejected' ? 'warning' : v.status === 'submitted' ? 'info' : 'default'} />
              </View>
              <Muted>{v.approved_at ? `Approved ${fmtDate(v.approved_at)} by ${nameOf(v.approved_by) ?? 'an approver'}${v.self_approved ? ' (self-approved)' : ''}` : `Written by ${nameOf(v.authored_by) ?? 'a member'} · ${fmtDate(v.updated_at)}`}</Muted>
              {v.change_summary ? <Body style={{ fontSize: 13 }}>{v.change_summary}</Body> : null}
              {v.content_sha256 && (v.status === 'approved' || v.status === 'superseded') ? <Muted style={{ fontFamily: fontFamilies.mono, fontSize: 10 }}>sha256 {v.content_sha256.slice(0, 16)}…</Muted> : null}
            </View>
          ))}
        </Section>
      ) : null}

      <BottomSheet visible={!!decision} onClose={() => setDecision(null)} title={decision === 'approve' ? `Approve v${latest?.version}` : 'Send back for changes'}>
        <View style={{ gap: 10 }}>
          <Muted>
            {decision === 'approve'
              ? `Approving publishes this version, supersedes any earlier one, and links it as evidence to ${template.satisfies.join(', ')}. The approved text is fingerprinted and can’t be changed afterwards.${isAuthor ? ' You wrote it and nobody else can approve, so it will be marked self-approved.' : ''}`
              : 'Tell the author what needs to change.'}
          </Muted>
          <Field label={decision === 'approve' ? 'Note (optional)' : 'What needs to change *'} value={note} onChangeText={setNote} multiline />
          <ErrorText error={decide.error} />
          <PressableButton title={decision === 'approve' ? 'Approve and publish' : 'Send back'} loading={decide.isPending}
            disabled={decision === 'reject' && note.trim().length < 5} onPress={() => decide.mutate()} />
        </View>
      </BottomSheet>

      <BottomSheet visible={!!viewVersion} onClose={() => setViewVersion(null)} title={`Version ${viewVersion?.version ?? ''}`}>
        {viewVersion ? <PolicyText content={viewVersion.content} /> : null}
      </BottomSheet>
    </Page>
  );
}
