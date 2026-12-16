import { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import {
  BarChart3,
  CalendarCheck,
  ChevronLeft,
  Download,
  ScrollText,
} from 'lucide-react-native';
import { Card } from '@/components/ui/Card';
import { PressableButton } from '@/components/motion/PressableButton';
import { TabIndicator } from '@/components/motion/TabIndicator';
import { useResponsive } from '@/lib/responsive';
import { useCurrentOrg } from '@/hooks/useOrg';
import { fetchFrameworkStats, fetchTasks, fetchRisks, fetchEvidence, updateOrg } from '@/services/api';
import { shareFrameworkEvidencePack } from '@/services/evidencePackExport';
import { fmtDate, evidenceHealth } from '@/lib/format';
import {
  colors,
  fontFamilies,
  radius,
  spacing,
  tabularNums,
  touchTarget,
  typography,
} from '@/lib/design-tokens';

type ReportType = 'control' | 'evidence' | 'risk' | 'task' | 'health';

const REPORTS: { key: ReportType; label: string }[] = [
  { key: 'health', label: 'Compliance health' },
  { key: 'control', label: 'Controls' },
  { key: 'evidence', label: 'Evidence' },
  { key: 'risk', label: 'Risks' },
  { key: 'task', label: 'Tasks' },
];

const Row = ({ label, value, tone }: { label: string; value: string | number; tone?: string }) => (
  <View
    style={{
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingVertical: spacing.sm,
      borderBottomWidth: 1,
      borderColor: colors.line,
    }}
  >
    <Text style={{ flex: 1, fontFamily: fontFamilies.sans, fontSize: 13, color: colors.ink }}>{label}</Text>
    <Text style={{ fontFamily: fontFamilies.monoSemiBold, fontSize: 13, color: tone ?? colors.navy, ...tabularNums }}>
      {value}
    </Text>
  </View>
);

export default function Reports() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const [type, setType] = useState<ReportType>('health');
  const [busy, setBusy] = useState(false);
  const [packFrameworkId, setPackFrameworkId] = useState<string>('');
  const [packBusy, setPackBusy] = useState<'pdf' | 'csv' | null>(null);

  const orgId = org?.orgId;
  const { data: stats } = useQuery({ enabled: !!orgId, queryKey: ['fwStats', orgId], queryFn: () => fetchFrameworkStats(orgId!) });
  const { data: tasks } = useQuery({ enabled: !!orgId, queryKey: ['tasks', orgId], queryFn: () => fetchTasks(orgId!) });
  const { data: risks } = useQuery({ enabled: !!orgId, queryKey: ['risks', orgId], queryFn: () => fetchRisks(orgId!) });
  const { data: evidence } = useQuery({ enabled: !!orgId, queryKey: ['evidence', orgId], queryFn: () => fetchEvidence(orgId!) });

  const activated = (stats ?? []).filter((s) => s.activated);
  const selectedPackFramework = activated.find((s) => s.id === packFrameworkId) ?? activated[0] ?? null;

  const exportEvidencePack = async (format: 'pdf' | 'csv') => {
    if (!orgId || !selectedPackFramework) return;
    setPackBusy(format);
    try {
      await shareFrameworkEvidencePack({
        orgId,
        orgName: org?.org?.name ?? 'Workspace',
        frameworkId: selectedPackFramework.id,
        format,
      });
      await qc.invalidateQueries({ queryKey: ['activity'] });
    } catch (err: any) {
      Alert.alert('Export failed', err?.message ?? 'Could not export evidence pack.');
    } finally {
      setPackBusy(null);
    }
  };
  const t = tasks ?? [];
  const k = risks ?? [];
  const e = evidence ?? [];

  const controlTotals = activated.reduce(
    (a, s) => ({
      total: a.total + s.total,
      implemented: a.implemented + s.implemented,
      inProgress: a.inProgress + s.inProgress,
      notStarted: a.notStarted + s.notStarted,
      needsReview: a.needsReview + s.needsReview,
      nonCompliant: a.nonCompliant + s.nonCompliant,
    }),
    { total: 0, implemented: 0, inProgress: 0, notStarted: 0, needsReview: 0, nonCompliant: 0 },
  );

  const evHealth = { valid: 0, expiring: 0, expired: 0, none: 0 };
  e.forEach((x: any) => {
    evHealth[evidenceHealth(x.expiry_date)]++;
  });

  const openRisks = k.filter((x: any) => x.status !== 'closed');
  const sevCounts = { critical: 0, high: 0, medium: 0, low: 0 };
  openRisks.forEach((x: any) => {
    sevCounts[x.severity as keyof typeof sevCounts]++;
  });

  const doneTasks = t.filter((x: any) => ['done', 'approved'].includes(x.status)).length;
  const overdueTasks = t.filter(
    (x: any) => x.due_date && !['done', 'approved'].includes(x.status) && new Date(x.due_date).getTime() < Date.now(),
  ).length;
  const taskStatusCounts = (['todo', 'in_progress', 'pending_review', 'approved', 'done', 'blocked'] as const).map(
    (s) => ({ s, n: t.filter((x: any) => x.status === s).length }),
  );

  const report = ((): { title: string; rows: { label: string; value: string | number; tone?: string }[] } => {
    if (type === 'control') {
      return {
        title: 'Control Status Summary',
        rows: [
          { label: 'Controls assessed', value: controlTotals.total },
          { label: 'Implemented', value: controlTotals.implemented },
          { label: 'In progress', value: controlTotals.inProgress },
          { label: 'Not started', value: controlTotals.notStarted },
          { label: 'Under review', value: controlTotals.needsReview },
          { label: 'Non-compliant', value: controlTotals.nonCompliant, tone: colors.crimson },
          {
            label: 'Implementation rate',
            value: `${controlTotals.total ? Math.round((controlTotals.implemented / controlTotals.total) * 100) : 0}%`,
          },
        ],
      };
    }
    if (type === 'evidence') {
      return {
        title: 'Evidence Coverage',
        rows: [
          { label: 'Evidence items', value: e.length },
          { label: 'Valid', value: evHealth.valid },
          { label: 'Expiring within 30 days', value: evHealth.expiring, tone: colors.amberText },
          { label: 'Expired', value: evHealth.expired, tone: colors.crimson },
          { label: 'No expiry date', value: evHealth.none },
          { label: 'Linked to controls', value: e.filter((x: any) => (x.links?.length ?? 0) > 0).length },
          { label: 'Pending review', value: e.filter((x: any) => x.status === 'pending').length },
        ],
      };
    }
    if (type === 'risk') {
      return {
        title: 'Risk Summary',
        rows: [
          { label: 'Open risks', value: openRisks.length },
          { label: 'Critical', value: sevCounts.critical, tone: colors.crimson },
          { label: 'High', value: sevCounts.high, tone: colors.amberText },
          { label: 'Medium', value: sevCounts.medium, tone: colors.accent },
          { label: 'Low', value: sevCounts.low, tone: colors.emerald },
          {
            label: 'Average inherent score',
            value: openRisks.length
              ? (openRisks.reduce((a: number, x: any) => a + x.inherent_score, 0) / openRisks.length).toFixed(1)
              : '0',
          },
          { label: 'Mitigation plans recorded', value: openRisks.filter((x: any) => x.mitigation_plan).length },
        ],
      };
    }
    if (type === 'task') {
      return {
        title: 'Task Progress',
        rows: [
          { label: 'Total tasks', value: t.length },
          { label: 'Completion rate', value: `${t.length ? Math.round((doneTasks / t.length) * 100) : 0}%` },
          ...taskStatusCounts.map((x) => ({ label: x.s.replace('_', ' '), value: x.n })),
          { label: 'Overdue', value: overdueTasks, tone: overdueTasks ? colors.crimson : colors.emerald },
        ],
      };
    }
    return {
      title: 'Compliance Health (Audit Readiness)',
      rows: [
        ...activated.map((s) => ({
          label: s.name,
          value: `${s.score}%`,
          tone: s.score >= 80 ? colors.emerald : s.score >= 50 ? colors.amberText : colors.crimson,
        })),
        { label: 'Frameworks activated', value: activated.length },
        { label: 'Risks open', value: openRisks.length },
        { label: 'Tasks overdue', value: overdueTasks, tone: overdueTasks ? colors.crimson : colors.emerald },
      ],
    };
  })();

  const scope = `${org?.org?.name ?? 'Workspace'} · ${fmtDate(new Date().toISOString())}`;

  const csv = async () => {
    setBusy(true);
    try {
      const content = [
        `AEGIS GRC — ${report.title}`,
        `Scope,${scope}`,
        '',
        'item,value',
        ...report.rows.map((x) => `${x.label},${x.value}`),
      ].join('\n');
      const uri = `${FileSystem.cacheDirectory}aegis-report.csv`;
      await FileSystem.writeAsStringAsync(uri, content, { encoding: FileSystem.EncodingType.UTF8 });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: report.title });
      }
    } catch (err: any) {
      Alert.alert('Export failed', err?.message ?? 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  const pdf = async () => {
    setBusy(true);
    try {
      const html = `<!doctype html><html><head><meta charset="utf-8"><style>
        body{font-family:-apple-system,Roboto,sans-serif;padding:32px;color:#111827}
        h1{font-size:22px;margin:0 0 4px} .meta{color:#5B6678;font-size:12px;margin-bottom:24px}
        h2{font-size:16px;margin-top:24px;border-bottom:2px solid ${colors.navy};padding-bottom:6px}
        table{width:100%;border-collapse:collapse} td{padding:8px 4px;border-bottom:1px solid ${colors.line};font-size:14px}
        td:last-child{text-align:right;font-weight:700}.foot{margin-top:32px;font-size:12px;color:#5B6678}
      </style></head><body>
        <h1>AEGIS GRC — ${report.title}</h1>
        <div class="meta">Scope: ${scope} · Generated by ${org?.profile?.full_name ?? 'AEGIS user'}</div>
        <h2>${report.title}</h2>
        <table>${report.rows.map((x) => `<tr><td>${x.label}</td><td>${x.value}</td></tr>`).join('')}</table>
        <div class="foot">This report is generated from live workspace data. Verify findings with a qualified compliance professional before external submission.</div>
      </body></html>`;
      const { uri } = await Print.printToFileAsync({ html });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'application/pdf', dialogTitle: report.title });
      }
    } catch (err: any) {
      Alert.alert('Export failed', err?.message ?? 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  const setSchedule = async (frequency: 'off' | 'weekly' | 'monthly') => {
    if (!orgId) return;
    try {
      await updateOrg(orgId, { report_schedule: { frequency } });
      qc.invalidateQueries({ queryKey: ['currentOrg'] });
      Alert.alert(
        'Schedule saved',
        frequency === 'off' ? 'Scheduled reports disabled.' : `Report summary will be prepared ${frequency}.`,
      );
    } catch (err: any) {
      Alert.alert('Could not save', err?.message ?? 'Try again.');
    }
  };

  const schedule = (org?.org?.report_schedule?.frequency ?? 'off') as string;

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <ScrollView
        contentContainerStyle={{
          paddingTop: topInset + spacing.sm,
          paddingBottom: bottomInset + spacing.xl,
          paddingHorizontal: hPad,
          gap: spacing.lg,
          width: '100%',
          maxWidth: maxContent,
          alignSelf: 'center',
        }}
      >
        <View style={{ borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: spacing.md, gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
            <Pressable
              onPress={() => r.back()}
              accessibilityRole="button"
              style={{
                minHeight: touchTarget.minSize,
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.xs,
              }}
            >
              <ChevronLeft size={18} strokeWidth={1.75} color={colors.navy} />
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>Back</Text>
            </Pressable>
            <View style={{ flexDirection: 'row', gap: spacing.xs }}>
              <PressableButton
                title="Audit log"
                size="sm"
                variant="secondary"
                icon={<ScrollText size={15} strokeWidth={1.75} color={colors.navy} />}
                onPress={() => r.push('/audit-log')}
              />
              <PressableButton
                title="Audits"
                size="sm"
                variant="secondary"
                icon={<CalendarCheck size={15} strokeWidth={1.75} color={colors.navy} />}
                onPress={() => r.push('/audits')}
              />
            </View>
          </View>

          <Text style={{ ...typography.h1, color: colors.navy }}>Reports & analytics</Text>
          <Text style={{ ...typography.small, color: colors.inkSecondary }}>
            Generate audit-ready exports from live workspace data.
          </Text>

          <TabIndicator activeKey={type} onChange={(k) => setType(k as ReportType)} items={REPORTS} />
        </View>

        <Card style={{ gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
            <BarChart3 size={18} strokeWidth={1.75} color={colors.navy} />
            <Text style={{ ...typography.h3, color: colors.navy }}>{report.title}</Text>
          </View>
          <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkMuted }}>Scope: {scope}</Text>
          <View style={{ marginTop: spacing.xs }}>
            {report.rows.map((x, i) => (
              <Row key={i} label={x.label} value={x.value} tone={x.tone} />
            ))}
          </View>
        </Card>

        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1 }}>
            <PressableButton
              title={busy ? 'Exporting…' : 'Export CSV'}
              loading={busy}
              icon={<Download size={16} strokeWidth={1.75} color={colors.white} />}
              onPress={csv}
            />
          </View>
          <View style={{ flex: 1 }}>
            <PressableButton
              title={busy ? 'Exporting…' : 'Export PDF'}
              variant="secondary"
              loading={busy}
              icon={<Download size={16} strokeWidth={1.75} color={colors.navy} />}
              onPress={pdf}
            />
          </View>
        </View>

        <Card style={{ gap: spacing.sm }}>
          <Text style={{ ...typography.h3, color: colors.navy }}>Export evidence pack</Text>
          <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted, lineHeight: 18 }}>
            Auditor package per framework with check results, rule versions, SHA-256 hashes, hash verification guide, and "Not checked automatically" controls.
          </Text>
          {activated.length === 0 ? (
            <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted }}>
              Activate a framework first to export an evidence pack.
            </Text>
          ) : (
            <>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                {activated.map((fw) => {
                  const active = selectedPackFramework?.id === fw.id;
                  return (
                    <Pressable
                      key={fw.id}
                      onPress={() => setPackFrameworkId(fw.id)}
                      accessibilityRole="button"
                      style={{
                        minHeight: touchTarget.minSize,
                        paddingHorizontal: spacing.md,
                        borderRadius: radius.control,
                        borderWidth: 1,
                        borderColor: active ? colors.accent : colors.line,
                        backgroundColor: active ? colors.accentLight : colors.surface,
                        justifyContent: 'center',
                      }}
                    >
                      <Text
                        style={{
                          fontFamily: active ? fontFamilies.sansSemiBold : fontFamilies.sansMedium,
                          fontSize: 12,
                          color: active ? colors.accentDark : colors.inkSecondary,
                        }}
                      >
                        {fw.name}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
              <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs }}>
                <View style={{ flex: 1 }}>
                  <PressableButton
                    title={packBusy === 'pdf' ? 'Building PDF…' : 'Evidence Pack PDF'}
                    loading={packBusy === 'pdf'}
                    disabled={!!packBusy}
                    icon={<Download size={16} strokeWidth={1.75} color={colors.white} />}
                    onPress={() => exportEvidencePack('pdf')}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <PressableButton
                    title={packBusy === 'csv' ? 'Building CSV…' : 'Evidence Pack CSV'}
                    variant="secondary"
                    loading={packBusy === 'csv'}
                    disabled={!!packBusy}
                    icon={<Download size={16} strokeWidth={1.75} color={colors.navy} />}
                    onPress={() => exportEvidencePack('csv')}
                  />
                </View>
              </View>
            </>
          )}
        </Card>

        <Card style={{ gap: spacing.sm }}>
          <Text style={{ ...typography.h3, color: colors.navy }}>Scheduled report</Text>
          <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted }}>
            Currently: {schedule === 'off' ? 'Off' : schedule}
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {(['off', 'weekly', 'monthly'] as const).map((f) => {
              const active = schedule === f;
              return (
                <Pressable
                  key={f}
                  onPress={() => setSchedule(f)}
                  accessibilityRole="button"
                  style={{
                    flex: 1,
                    minHeight: touchTarget.minSize,
                    borderRadius: radius.control,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 1,
                    borderColor: active ? colors.accent : colors.line,
                    backgroundColor: active ? colors.accentLight : colors.surface,
                  }}
                >
                  <Text
                    style={{
                      fontFamily: active ? fontFamilies.sansSemiBold : fontFamilies.sansMedium,
                      fontSize: 13,
                      color: active ? colors.accentDark : colors.inkSecondary,
                    }}
                  >
                    {f[0].toUpperCase() + f.slice(1)}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </Card>
      </ScrollView>
    </View>
  );
}
