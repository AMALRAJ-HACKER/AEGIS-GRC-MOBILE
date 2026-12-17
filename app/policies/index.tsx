import { useMemo } from 'react';
import { View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { PressableButton } from '@/components/motion/PressableButton';
import { ErrorText, Loading, Muted, Page, Row, Section, Stat } from '@/components/compliance/kit';
import { policyStateBadge } from '@/components/compliance/policy';
import { useCurrentOrg } from '@/hooks/useOrg';
import { PROFILE_FIELDS, withDefaults } from '@/lib/policies/engine';
import { POLICY_TEMPLATES } from '@/lib/policies/templates';
import { fmtDate } from '@/lib/format';
import { fetchPolicies, fetchPolicyProfile, policyState } from '@/services/policies';

export default function PoliciesScreen() {
  const r = useRouter();
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const policies = useQuery({ queryKey: ['policies', orgId], queryFn: () => fetchPolicies(orgId), enabled: !!orgId });
  const profile = useQuery({ queryKey: ['policyProfile', orgId], queryFn: () => fetchPolicyProfile(orgId), enabled: !!orgId });
  const byKey = useMemo(() => new Map((policies.data ?? []).map((p) => [p.template_key, p])), [policies.data]);
  const states = POLICY_TEMPLATES.map((t) => policyState(byKey.get(t.key)));
  const answers = withDefaults(profile.data?.answers ?? {});
  const fillable = PROFILE_FIELDS.filter((f) => f.type !== 'boolean');
  const filled = fillable.filter((f) => String(answers[f.key] ?? '').trim()).length;
  const error = policies.error ?? profile.error;

  return (
    <Page title="Policies" backLabel="Dashboard"
      subtitle="Ready-to-adopt policies for SOC 2, the DPDP Act and CERT-In. Fill in your company details once, adapt the text, and send it for approval — an approved policy becomes evidence on the controls it covers."
      right={<PressableButton size="sm" variant="secondary" title="Company details" onPress={() => r.push('/policies/profile')} />}
      onRefresh={() => { void policies.refetch(); void profile.refetch(); }} refreshing={policies.isRefetching}>
      {error ? <ErrorText error={error} /> : policies.isLoading || profile.isLoading ? <Loading /> : (
        <>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            <Stat label="Approved" value={`${states.filter((s) => s.kind === 'approved').length}/${POLICY_TEMPLATES.length}`} />
            <Stat label="Awaiting approval" value={states.filter((s) => s.kind === 'awaiting_approval').length} />
            <Stat label="Company details" value={`${filled}/${fillable.length}`} tone={filled < fillable.length ? 'warning' : undefined} />
          </View>
          {filled < fillable.length ? (
            <Section tone="warning">
              <Muted style={{ color: '#854D0A' }}>Fill in your company details first — templates use them, and gaps show as [[placeholders]] that must be completed before approval.</Muted>
              <PressableButton size="sm" variant="secondary" title="Company details" onPress={() => r.push('/policies/profile')} />
            </Section>
          ) : null}
          {POLICY_TEMPLATES.map((t, i) => {
            const b = policyStateBadge(states[i]);
            const p = byKey.get(t.key);
            return (
              <Row key={t.key} code={t.frameworks.join(' · ')} title={t.title}
                meta={states[i].kind === 'approved' && p?.review_due ? `Review due ${fmtDate(p.review_due)}` : t.summary}
                badge={b.label} tone={b.tone} onPress={() => r.push(`/policies/${t.key}`)} />
            );
          })}
          <Muted>Templates are a starting point written for Indian SaaS companies. Adapt them to how you actually work and have your legal adviser review them.</Muted>
        </>
      )}
    </Page>
  );
}
