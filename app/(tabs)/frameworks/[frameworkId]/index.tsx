import { useMemo, useState } from 'react';
import { Alert, View, Text, FlatList, Pressable, TextInput } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, ChevronLeft, ChevronRight, Download } from 'lucide-react-native';
import { Badge } from '@/components/ui/Badge';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { PressableButton } from '@/components/motion/PressableButton';
import { MorphIcon } from '@/components/motion/MorphIcon';
import { useResponsive } from '@/lib/responsive';
import { useCurrentOrg } from '@/hooks/useOrg';
import { fetchControls, type ControlRow } from '@/services/api';
import { shareFrameworkEvidencePack } from '@/services/evidencePackExport';
import { READINESS_LABEL, READINESS_TONE, type Readiness } from '@/lib/readiness';
import { toTone } from '@/components/compliance/kit';
import { ScopeSheet } from '@/components/compliance/ScopeSheet';
import { shareAuditReport } from '@/services/auditReport';
import { colors, fontFamilies, radius, spacing, tabularNums, touchTarget } from '@/lib/design-tokens';

const STATUSES = ['all', 'verified', 'needs_evidence', 'awaiting_review', 'failing', 'in_progress', 'not_started', 'not_applicable'] as const;

const STATUS_COLORS: Record<string, string> = {
  verified: colors.emerald,
  needs_evidence: colors.amber,
  awaiting_review: colors.accent,
  failing: colors.red,
  in_progress: '#E2B66B',
  not_started: colors.borderStrong,
  not_applicable: colors.slateRule,
};

export default function FrameworkControls(){
  const { frameworkId } = useLocalSearchParams<{ frameworkId: string }>();
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const [filter, setFilter] = useState<(typeof STATUSES)[number]>('all');
  const [search, setSearch] = useState('');
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [packSheetOpen, setPackSheetOpen] = useState(false);
  const [exportingFormat, setExportingFormat] = useState<'pdf' | 'csv' | null>(null);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [reportFormat, setReportFormat] = useState<'pdf' | 'csv' | null>(null);
  const exportReport = async (format: 'pdf' | 'csv') => {
    if (!org?.orgId || !frameworkId) return;
    setReportFormat(format);
    try {
      await shareAuditReport({ orgId: org.orgId, orgName: org.org?.name ?? 'Workspace', frameworkId, generatedBy: org.profile?.full_name || org.profile?.email || 'AEGIS user', format });
      await qc.invalidateQueries({ queryKey: ['activity'] });
    } catch (e: any) {
      Alert.alert('Report failed', e?.message ?? 'Could not build the readiness report.');
    } finally {
      setReportFormat(null);
    }
  };
  const isAdmin = ['super_admin', 'org_admin', 'grc_analyst'].includes(org?.role ?? '');

  const exportPack = async (format: 'pdf' | 'csv') => {
    if (!org?.orgId || !frameworkId) return;
    setExportingFormat(format);
    try {
      await shareFrameworkEvidencePack({
        orgId: org.orgId,
        orgName: org.org?.name ?? 'Workspace',
        frameworkId,
        format,
      });
      await qc.invalidateQueries({ queryKey: ['activity'] });
      setPackSheetOpen(false);
    } catch (e: any) {
      Alert.alert('Export failed', e?.message ?? 'Could not export evidence pack.');
    } finally {
      setExportingFormat(null);
    }
  };

  const { data, isError, refetch } = useQuery({
    enabled: !!org?.orgId && !!frameworkId,
    queryKey: ['controls', org?.orgId, frameworkId],
    queryFn: () => fetchControls(org!.orgId, frameworkId!),
  });

  const all = data?.controls ?? [];
  const applicable = all.filter(c => c.readiness !== 'not_applicable');
  const verified = applicable.filter(c => c.readiness === 'verified').length;
  const score = applicable.length ? Math.round((verified / applicable.length) * 100) : 0;

  const counts = useMemo(() => {
    const map: Record<string, number> = { all: all.length };
    STATUSES.slice(1).forEach(s => { map[s] = all.filter(c => c.readiness === s).length; });
    return map;
  }, [all]);

  const q = search.trim().toLowerCase();
  const shown = all.filter(c => {
    if (filter !== 'all' && c.readiness !== filter) return false;
    if (!q) return true;
    return [c.controlCode, c.title, c.category, c.ownerName, c.description]
      .some(v => String(v ?? '').toLowerCase().includes(q));
  });

  // group by category (PRD: grouped, collapsible)
  const groups: { category: string; items: ControlRow[] }[] = [];
  shown.forEach(c => {
    const g = groups.find(x => x.category === c.category);
    if (g) g.items.push(c); else groups.push({ category: c.category, items: [c] });
  });
  const flat = groups.flatMap(g => [
    { header: g.category, count: g.items.length },
    ...(collapsed[g.category] ? [] : g.items.map(item => ({ item }))),
  ]) as any[];

  const toggleGroup = (category: string) => {
    setCollapsed(prev => ({ ...prev, [category]: !prev[category] }));
  };

  if (!all.length || !all.some((control) => control.assessmentId)) {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, paddingTop: topInset + spacing.md, paddingHorizontal: hPad, gap: spacing.md }}>
        <Pressable onPress={() => r.replace('/(tabs)/frameworks')} hitSlop={8} style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <ChevronLeft size={18} strokeWidth={1.75} color={colors.navy} />
          <Text style={{ color: colors.navy, fontFamily: fontFamilies.sansSemiBold, fontSize: 14 }}>Frameworks</Text>
        </Pressable>
        {!data && !isError ? (
          <ListSkeleton rows={5} />
        ) : (
          <View style={{ backgroundColor: colors.surface, borderRadius: radius.card, borderWidth: 1, borderColor: colors.border, padding: spacing.md, gap: spacing.sm }}>
            <Text style={{ color: colors.navy, fontWeight: '700', fontSize: 16 }}>
              {isError ? 'Could not load controls'
                : all.length ? 'Activate to load controls' : 'Framework unavailable'}
            </Text>
            {isError ? (
              <PressableButton title="Try again" onPress={() => void refetch()} />
            ) : data ? (
              <Text style={{ color: colors.textMuted, fontSize: 13 }}>
                {all.length ? `An admin can activate ${data.framework.name} in the framework catalog.`
                  : 'Choose a framework with available controls from the catalog.'}
              </Text>
            ) : null}
          </View>
        )}
      </View>
    );
  }

  return (
    <>
    <FlatList
      style={{ flex: 1, backgroundColor: colors.bg }}
      data={flat}
      keyExtractor={(x, i) => x.header ? `h-${x.header}` : `c-${x.item.controlId}-${i}`}
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: topInset + spacing.sm, paddingBottom: bottomInset + 90,
        paddingHorizontal: hPad, gap: 10, width:'100%', maxWidth: maxContent, alignSelf:'center',
      }}
      ListHeaderComponent={
        <View style={{ gap:10, paddingBottom:4 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <Pressable onPress={()=> r.replace('/(tabs)/frameworks')} hitSlop={8} style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <ChevronLeft size={18} strokeWidth={1.75} color={colors.navy} />
              <Text style={{ color: colors.navy, fontFamily: fontFamilies.sansSemiBold, fontSize: 14 }}>Frameworks</Text>
            </Pressable>
            <View style={{ flexDirection: 'row', gap: 6 }}>
            {isAdmin ? <PressableButton title="Scope" size="sm" variant="secondary" onPress={() => setScopeOpen(true)} /> : null}
            <PressableButton
              title="Export"
              size="sm"
              variant="secondary"
              icon={<Download size={14} strokeWidth={1.75} color={colors.navy} />}
              onPress={() => setPackSheetOpen(true)}
            />
            </View>
          </View>
          <Text style={{ fontFamily: fontFamilies.displaySemiBold, fontSize: 24, lineHeight: 30, color: colors.navy }} numberOfLines={2}>{data?.framework?.name ?? 'Framework'}</Text>
          <View style={{ flexDirection:'row', alignItems:'center', gap:10 }}>
            <View style={{ flex:1, height:8, borderRadius:4, backgroundColor: colors.surfaceSubtle, overflow:'hidden', flexDirection:'row' }}>
              {STATUSES.slice(1).map(s => {
                const n = counts[s] ?? 0;
                if (!n) return null;
                return <View key={s} style={{ width: `${(n / Math.max(1, all.length)) * 100}%`, height:'100%', backgroundColor: STATUS_COLORS[s] }} />;
              })}
            </View>
            <Text style={{ fontFamily: fontFamilies.monoSemiBold, fontSize: 13, color: colors.navy, ...tabularNums }}>{score}%</Text>
          </View>
          <Text style={{ fontSize:12, color: colors.textMuted, fontFamily: fontFamilies.mono, ...tabularNums }}>{verified} of {applicable.length} applicable controls verified with evidence · {counts.not_applicable ?? 0} not applicable</Text>

          <TextInput
            value={search} onChangeText={setSearch}
            placeholder="Search controls, control ID or owner…" placeholderTextColor={colors.textMuted}
            style={{ minHeight: 44, borderWidth:1, borderColor: colors.border, borderRadius: radius.control, backgroundColor: colors.surface, paddingHorizontal:12, paddingVertical:10, fontSize:14, color: colors.text }}
          />

          <View style={{ flexDirection:'row', flexWrap:'wrap', gap:6 }}>
            {STATUSES.map(s => (
              <Pressable key={s} onPress={()=> setFilter(s)}
                style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal:12, borderRadius: radius.control, borderWidth:1, borderColor: filter===s? colors.navy: colors.border, backgroundColor: filter===s? colors.navy: colors.white }}>
                <Text style={{ fontSize:12, fontWeight:'600', color: filter===s? 'white': colors.textMuted }}>
                  {s==='all' ? `All (${counts.all ?? 0})` : `${READINESS_LABEL[s]} (${counts[s] ?? 0})`}
                </Text>
              </Pressable>
            ))}
          </View>
        </View>
      }
      renderItem={({ item: row }: any) => row.header ? (
        <Pressable onPress={()=> toggleGroup(row.header)} style={{ minHeight: 44, flexDirection:'row', alignItems:'center', gap:8, marginTop:6 }}>
          <Text style={{ fontFamily: fontFamilies.monoMedium, color: colors.textMuted, fontSize:12, letterSpacing:1, flex:1 }}>{row.header.toUpperCase()} ({row.count})</Text>
          <MorphIcon active={!collapsed[row.header]} icon={ChevronDown} rotateDeg={180} size={16} color={colors.textMuted} />
        </Pressable>
      ) : (
        <Pressable onPress={()=> r.push(`/(tabs)/frameworks/${frameworkId}/${row.item.controlId}`)}>
          <View style={{ minHeight: touchTarget.minSize, backgroundColor: colors.surface, borderRadius: radius.card, borderWidth:1, borderColor: colors.border, padding:12, flexDirection:'row', alignItems:'center', gap:10 }}>
            <View style={{ flex:1, gap:3 }}>
              <Text style={{ fontFamily: fontFamilies.monoSemiBold, color: colors.navy, fontSize:12 }}>{row.item.controlCode}</Text>
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize:14, color: colors.text }}>{row.item.title}</Text>
              <Text style={{ fontSize:12, color: colors.textMuted }} numberOfLines={1}>
                {row.item.ownerName ? `Owner: ${row.item.ownerName}` : 'Unassigned'}
                {row.item.evidenceCount ? ` · ${row.item.evidenceCount} evidence` : ''}
              </Text>
            </View>
            <Badge label={READINESS_LABEL[row.item.readiness as Readiness]} tone={toTone(READINESS_TONE[row.item.readiness as Readiness])} />
            <ChevronRight size={16} strokeWidth={1.75} color={colors.textMuted} />
          </View>
        </Pressable>
      )}
      ListEmptyComponent={
        <View style={{ alignItems:'center', paddingVertical:24, gap:6 }}>
          <Text style={{ fontWeight:'700', fontSize: 15, color: colors.navy }}>No controls match these filters</Text>
          <Text style={{ color: colors.textMuted, fontSize:12, textAlign:'center' }}>
            Clear the search or status filter.
          </Text>
        </View>
      }
      ListFooterComponent={
        <Pressable onPress={()=> org?.orgId && r.push({ pathname:'/(tabs)/ai', params:{ context: `${data?.framework?.name ?? 'framework'} compliance` } })}
          style={{ marginTop:16, minHeight: 44, justifyContent: 'center', backgroundColor: colors.accent, borderRadius:8, paddingVertical:12, alignItems:'center' }}>
          <Text style={{ color:'white', fontWeight:'700', fontSize: 14 }}>Ask AI about this framework</Text>
        </Pressable>
      }
    />
    <BottomSheet
      visible={packSheetOpen}
      onClose={() => (exportingFormat ? null : setPackSheetOpen(false))}
      title="Export for auditors"
    >
      <View style={{ gap: spacing.md }}>
        <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>Auditor readiness report</Text>
        <Text style={{ fontFamily: fontFamilies.sans, fontSize: 13, color: colors.inkSecondary, lineHeight: 19 }}>
          Scope and exclusions with reasons, the verified score, every control with owner, evidence, reviewers and check results, registers for DPDP / CERT-In, and a SHA-256 fingerprint recorded in your audit log.
        </Text>
        <PressableButton title={reportFormat === 'pdf' ? 'Building report…' : 'Readiness report (PDF)'} loading={reportFormat === 'pdf'}
          disabled={!!reportFormat || !!exportingFormat} onPress={() => exportReport('pdf')} />
        <PressableButton title={reportFormat === 'csv' ? 'Building matrix…' : 'Control matrix (CSV)'} variant="secondary" loading={reportFormat === 'csv'}
          disabled={!!reportFormat || !!exportingFormat} onPress={() => exportReport('csv')} />
        <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy, marginTop: spacing.sm }}>Evidence pack</Text>
        <Text style={{ fontFamily: fontFamilies.sans, fontSize: 13, color: colors.inkSecondary, lineHeight: 19 }}>
          Generates an auditor-ready package for {data?.framework?.name ?? 'this framework'} (<Text style={{ fontFamily: fontFamilies.mono, ...tabularNums }}>{all.length}</Text> controls) with check results, rule versions, captured timestamps, sources, targets, SHA-256 hashes, evidence IDs, an auditor hash-verification guide, and a "Not checked automatically" section.
        </Text>
        <PressableButton
          title={exportingFormat === 'pdf' ? 'Building PDF…' : 'Export PDF Pack'}
          loading={exportingFormat === 'pdf'}
          disabled={!!exportingFormat || !all.length}
          icon={<Download size={16} strokeWidth={1.75} color={colors.white} />}
          onPress={() => exportPack('pdf')}
        />
        <PressableButton
          title={exportingFormat === 'csv' ? 'Building CSV…' : 'Export CSV Pack'}
          variant="secondary"
          loading={exportingFormat === 'csv'}
          disabled={!!exportingFormat || !all.length}
          icon={<Download size={16} strokeWidth={1.75} color={colors.navy} />}
          onPress={() => exportPack('csv')}
        />
      </View>
    </BottomSheet>
    {isAdmin && org?.orgId && frameworkId ? (
      <ScopeSheet visible={scopeOpen} onClose={() => setScopeOpen(false)} orgId={org.orgId} frameworkId={frameworkId} />
    ) : null}
    </>
  );
}
