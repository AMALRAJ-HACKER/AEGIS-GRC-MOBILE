import { useEffect, useState } from 'react';
import { useRouter } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PressableButton } from '@/components/motion/PressableButton';
import { ErrorText, Field, Loading, Muted, Page, Section, Toggle } from '@/components/compliance/kit';
import { useCurrentOrg } from '@/hooks/useOrg';
import { PROFILE_FIELDS, validateAnswers, withDefaults, type Answers } from '@/lib/policies/engine';
import { fetchPolicyProfile, savePolicyProfile } from '@/services/policies';

export default function PolicyProfileScreen() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const profile = useQuery({ queryKey: ['policyProfile', orgId], queryFn: () => fetchPolicyProfile(orgId), enabled: !!orgId });
  const [a, setA] = useState<Answers>({});
  useEffect(() => {
    if (profile.data) setA(withDefaults({ company_name: org?.org?.name, ...profile.data.answers }));
  }, [profile.data, org?.org?.name]);
  const save = useMutation({
    mutationFn: async () => {
      const errors = validateAnswers(a);
      if (errors.length) throw new Error(errors.join(' '));
      await savePolicyProfile(orgId, org?.userId ?? '', a);
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['policyProfile', orgId] }); r.back(); },
  });
  const groups = [...new Set(PROFILE_FIELDS.map((f) => f.group))];
  return (
    <Page title="Company details" backLabel="Policies" subtitle="Used to fill every template. Changing them later doesn’t alter approved policies — regenerate a draft to pick them up.">
      {profile.isLoading ? <Loading /> : profile.isError ? <ErrorText error={profile.error} /> : (
        <>
          {groups.map((g) => (
            <Section key={g} title={g}>
              {PROFILE_FIELDS.filter((f) => f.group === g).map((f) => {
                const v = a[f.key];
                if (f.type === 'boolean') return <Toggle key={f.key} label={f.label} help={f.help} value={v === true} onChange={(x) => setA({ ...a, [f.key]: x })} />;
                return (
                  <Field key={f.key} label={f.label} hint={f.help} placeholder={f.placeholder} value={String(v ?? '')}
                    multiline={f.type === 'textarea'} autoCapitalize={f.type === 'email' ? 'none' : undefined}
                    keyboardType={f.type === 'number' ? 'number-pad' : f.type === 'email' ? 'email-address' : 'default'}
                    onChangeText={(x) => setA({ ...a, [f.key]: f.type === 'number' ? (x === '' ? '' : Number(x.replace(/[^0-9]/g, ''))) : x })} />
                );
              })}
            </Section>
          ))}
          <ErrorText error={save.error} />
          <PressableButton title="Save details" loading={save.isPending} onPress={() => save.mutate()} />
          <Muted>These details appear in the policies you publish.</Muted>
        </>
      )}
    </Page>
  );
}
