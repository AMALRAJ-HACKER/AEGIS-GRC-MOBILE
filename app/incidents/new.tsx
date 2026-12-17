import { useState } from 'react';
import { useRouter } from 'expo-router';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { PressableButton } from '@/components/motion/PressableButton';
import { Chips, ErrorText, Field, Muted, Page, Section, Toggle, fromLocalText, toLocalText } from '@/components/compliance/kit';
import { useCurrentOrg } from '@/hooks/useOrg';
import { INCIDENT_CATEGORIES, isAnnexureCategory } from '@/lib/regulatory';
import { createIncident, type Incident } from '@/services/registers';

export default function NewIncidentScreen() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const [f, setF] = useState({
    title: '', category: 'unauthorised_access', severity: 'high' as Incident['severity'], detected: toLocalText(new Date().toISOString()), occurred: '',
    systems: '', description: '', personal: false, principals: '', dataCategories: '', reportable: true, notReportableReason: '',
  });
  const annexure = isAnnexureCategory(f.category);
  const create = useMutation({
    mutationFn: () => {
      const detectedAt = fromLocalText(f.detected);
      if (!detectedAt) throw new Error('Enter when the incident was detected, e.g. 2026-12-17 14:30.');
      if (f.title.trim().length < 3) throw new Error('Give the incident a short title.');
      if (f.occurred.trim() && !fromLocalText(f.occurred)) throw new Error('Use the format 2026-12-17 14:30 for when it occurred.');
      const reportable = annexure ? true : f.reportable;
      return createIncident(orgId, {
        title: f.title.trim(), category: f.category, severity: f.severity,
        detected_at: detectedAt, occurred_at: fromLocalText(f.occurred),
        systems_affected: f.systems.trim() || null, description: f.description.trim() || null,
        personal_data_involved: f.personal,
        principals_affected: f.personal && f.principals.trim() ? Math.max(0, parseInt(f.principals, 10) || 0) : null,
        data_categories: f.personal ? f.dataCategories.trim() || null : null,
        cert_in_reportable: reportable, not_reportable_reason: reportable ? null : f.notReportableReason.trim(),
      });
    },
    onSuccess: (i) => {
      qc.invalidateQueries({ queryKey: ['incidents', orgId] });
      r.replace(`/incidents/${i.id}`);
    },
  });
  return (
    <Page title="Report an incident" subtitle="Record it now; you can add details as you learn more." backLabel="Incidents">
      <Section>
        <Field label="What happened? *" value={f.title} onChangeText={(v) => setF({ ...f, title: v })} placeholder="e.g. Customer database snapshot was public" />
        <Chips label="Incident type (CERT-In Annexure I)" value={f.category} onChange={(v) => setF({ ...f, category: v })}
          options={INCIDENT_CATEGORIES.map((c) => ({ value: c.value, label: c.label }))} />
        <Chips<Incident['severity']> label="Severity" value={f.severity} onChange={(v) => setF({ ...f, severity: v })}
          options={(['critical', 'high', 'medium', 'low'] as const).map((s) => ({ value: s, label: s[0].toUpperCase() + s.slice(1) }))} />
        <Field label="Detected at *" value={f.detected} onChangeText={(v) => setF({ ...f, detected: v })} placeholder="YYYY-MM-DD HH:mm" autoCapitalize="none"
          hint="When anyone in the company first noticed it. The reporting clocks start here." />
        <Field label="Occurred at (if known)" value={f.occurred} onChangeText={(v) => setF({ ...f, occurred: v })} placeholder="YYYY-MM-DD HH:mm" autoCapitalize="none" />
        <Field label="Systems / locations affected" value={f.systems} onChangeText={(v) => setF({ ...f, systems: v })} />
        <Field label="Description" value={f.description} onChangeText={(v) => setF({ ...f, description: v })} multiline />
      </Section>
      <Section title="Personal data">
        <Toggle label="Personal data may be affected" value={f.personal} onChange={(v) => setF({ ...f, personal: v })}
          help="If yes, the DPDP breach steps apply: tell the Board and affected people without delay, and send the Board a detailed report within 72 hours." />
        {f.personal ? (
          <>
            <Field label="Data Principals affected (estimate)" value={f.principals} onChangeText={(v) => setF({ ...f, principals: v.replace(/[^0-9]/g, '') })} keyboardType="number-pad" />
            <Field label="Categories of personal data" value={f.dataCategories} onChangeText={(v) => setF({ ...f, dataCategories: v })} placeholder="e.g. name, email, phone" />
          </>
        ) : null}
      </Section>
      <Section title="CERT-In">
        {annexure ? (
          <Muted>This type is listed in Annexure I, so it must be reported to CERT-In within 6 hours of detection.</Muted>
        ) : (
          <>
            <Toggle label="Report to CERT-In" value={f.reportable} onChange={(v) => setF({ ...f, reportable: v })} />
            {!f.reportable ? (
              <Field label="Why it is not reportable *" value={f.notReportableReason} onChangeText={(v) => setF({ ...f, notReportableReason: v })} multiline
                hint="At least 10 characters. Auditors read this." />
            ) : null}
          </>
        )}
      </Section>
      <ErrorText error={create.error} />
      <PressableButton title="Log incident" loading={create.isPending} onPress={() => create.mutate()} />
    </Page>
  );
}
