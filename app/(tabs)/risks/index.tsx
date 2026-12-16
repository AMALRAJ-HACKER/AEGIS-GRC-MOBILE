import { useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import {
  Archive,
  Download,
  ExternalLink,
  Plus,
  Search,
  ShieldAlert,
  SlidersHorizontal,
  X,
} from 'lucide-react-native';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { AnimatedNumber } from '@/components/motion/AnimatedNumber';
import { ExpandableCard } from '@/components/motion/ExpandableCard';
import { ExpandingActionButton } from '@/components/motion/ExpandingActionButton';
import { PressableButton } from '@/components/motion/PressableButton';
import { SortableList } from '@/components/motion/SortableList';
import { TabIndicator } from '@/components/motion/TabIndicator';
import { UndoToast } from '@/components/motion/UndoToast';
import { useUndoableAction } from '@/components/motion/useUndoableAction';
import { RiskMatrix } from '@/components/risks/RiskMatrix';
import { useResponsive } from '@/lib/responsive';
import { useCurrentOrg } from '@/hooks/useOrg';
import { canAddRisk } from '@/lib/permissions';
import { archiveRisk, fetchRisks } from '@/services/api';
import { fmtDate, logActivity, riskStatusLabel } from '@/lib/format';
import {
  colors,
  elevation,
  fontFamilies,
  radius,
  spacing,
  tabularNums,
  touchTarget,
  typography,
} from '@/lib/design-tokens';

const STATUSES = ['all', 'open', 'mitigating', 'accepted', 'closed'] as const;
const SORTS = [
  { key: 'score', label: 'Highest score' },
  { key: 'recent', label: 'Recently added' },
  { key: 'due', label: 'Earliest target date' },
] as const;

const riskCode = (id: string) => `RSK-${String(id).slice(0, 8).toUpperCase()}`;

export default function Risks() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const canEdit = canAddRisk(org?.role);

  const [view, setView] = useState<'list' | 'matrix'>('list');
  const [severity, setSeverity] = useState<'all' | 'critical' | 'high' | 'medium' | 'low'>('all');
  const [status, setStatus] = useState<(typeof STATUSES)[number]>('all');
  const [category, setCategory] = useState('all');
  const [sortBy, setSortBy] = useState<(typeof SORTS)[number]['key']>('score');
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [hiddenIds, setHiddenIds] = useState<string[]>([]);

  const undoMgr = useUndoableAction<any>();

  const { data: risks, isLoading } = useQuery({
    enabled: !!org?.orgId,
    queryKey: ['risks', org?.orgId],
    queryFn: () => fetchRisks(org!.orgId),
  });

  const all = useMemo(
    () => (risks ?? []).filter((k: any) => !hiddenIds.includes(k.id)),
    [risks, hiddenIds],
  );

  const counts = useMemo(() => {
    const c = { critical: 0, high: 0, medium: 0, low: 0 };
    all.forEach((k: any) => {
      if (k.status !== 'closed' && c[k.severity as keyof typeof c] !== undefined) {
        c[k.severity as keyof typeof c]++;
      }
    });
    return c;
  }, [all]);

  const categories = useMemo(
    () => Array.from(new Set(all.map((k: any) => k.category).filter(Boolean))).sort(),
    [all],
  );

  const q = search.trim().toLowerCase();
  const shown = useMemo(() => {
    const filtered = all.filter((k: any) => {
      if (severity !== 'all' && k.severity !== severity) return false;
      if (status !== 'all' && k.status !== status) return false;
      if (category !== 'all' && k.category !== category) return false;
      if (!q) return true;
      return [k.title, k.description, k.category, k.owner?.full_name, riskCode(k.id)].some((v: any) =>
        String(v ?? '').toLowerCase().includes(q),
      );
    });

    return [...filtered].sort((a: any, b: any) => {
      if (sortBy === 'score') return (b.inherent_score ?? 0) - (a.inherent_score ?? 0);
      if (sortBy === 'due') {
        const da = a.target_date ? new Date(a.target_date).getTime() : Number.MAX_SAFE_INTEGER;
        const db = b.target_date ? new Date(b.target_date).getTime() : Number.MAX_SAFE_INTEGER;
        return da - db;
      }
      return String(b.created_at ?? '').localeCompare(String(a.created_at ?? ''));
    });
  }, [all, severity, status, category, q, sortBy]);

  const exportCsv = async () => {
    setBusy(true);
    try {
      const header =
        'risk_id,title,category,owner,status,inherent_score,likelihood,impact,residual_score,severity,target_date\n';
      const rows = shown
        .map((k: any) =>
          [
            riskCode(k.id),
            k.title,
            k.category ?? '',
            k.owner?.full_name ?? '',
            riskStatusLabel(k.status),
            k.inherent_score,
            k.likelihood,
            k.impact,
            k.residual_score ?? '',
            k.severity,
            k.target_date ?? '',
          ]
            .map((v: any) => `"${String(v ?? '').replace(/"/g, '""')}"`)
            .join(','),
        )
        .join('\n');
      const uri = `${FileSystem.cacheDirectory}aegis-risk-register.csv`;
      await FileSystem.writeAsStringAsync(uri, header + rows, { encoding: FileSystem.EncodingType.UTF8 });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'AEGIS risk register' });
      }
    } catch (e: any) {
      Alert.alert('Export failed', e?.message ?? 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  const handleAddRisk = () => {
    try {
      r.navigate('/(tabs)/risks/new' as any);
    } catch {
      r.push('/(tabs)/risks/new' as any);
    }
  };

  const handleArchiveWithUndo = (item: any, index: number) => {
    setHiddenIds((prev) => (prev.includes(item.id) ? prev : [...prev, item.id]));
    undoMgr.scheduleAction({
      id: item.id,
      item,
      index,
      label: `Archived ${riskCode(item.id)}`,
      onCommit: async (committedItem) => {
        await archiveRisk(committedItem.id, true);
        if (org?.orgId) {
          await logActivity(org.orgId, 'archived_risk', 'risk', committedItem.id, {
            title: committedItem.title,
          });
        }
        qc.invalidateQueries({ queryKey: ['risks', org?.orgId] });
      },
    });
  };

  const handleUndo = (id: string) => {
    const restored = undoMgr.undo(id);
    if (restored) {
      setHiddenIds((prev) => prev.filter((x) => x !== restored.id));
    }
  };

  const sevColor = (sev: string) =>
    sev === 'critical'
      ? colors.crimson
      : sev === 'high'
        ? colors.amber
        : sev === 'medium'
          ? colors.accent
          : colors.emerald;

  const activeFiltersCount = (status !== 'all' ? 1 : 0) + (category !== 'all' ? 1 : 0) + (sortBy !== 'score' ? 1 : 0);

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <ScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={{
          paddingTop: topInset + spacing.sm,
          paddingBottom: Math.max(bottomInset + 120, 160),
          paddingHorizontal: hPad,
          gap: spacing.lg,
          width: '100%',
          maxWidth: maxContent,
          alignSelf: 'center',
        }}
      >
        {/* Header */}
        <View style={{ borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: spacing.md, gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
            <View style={{ flex: 1 }}>
              <Text style={{ ...typography.h1, color: colors.navy }}>Risk register</Text>
              <Text style={{ ...typography.small, color: colors.inkSecondary, marginTop: 2 }}>
                Likelihood × Impact scoring & mitigation ledger.
              </Text>
            </View>
            <View style={{ flexDirection: 'row', gap: spacing.xs, alignItems: 'center' }}>
              <ExpandingActionButton
                icon={Download}
                label={busy ? 'Exporting' : 'Export CSV'}
                isPrimary={false}
                disabled={busy}
                onPress={exportCsv}
              />
              {canEdit ? (
                <PressableButton
                  title="Add risk"
                  size="sm"
                  icon={<Plus size={16} strokeWidth={1.75} color={colors.white} />}
                  onPress={handleAddRisk}
                />
              ) : null}
            </View>
          </View>

          {/* Summary hairline strip with AnimatedNumber */}
          <View
            style={{
              backgroundColor: colors.surface,
              borderRadius: radius.card,
              borderWidth: 1,
              borderColor: colors.line,
              flexDirection: 'row',
              overflow: 'hidden',
              ...elevation.card,
            }}
          >
            {[
              { label: 'Total open', value: all.filter((k: any) => k.status !== 'closed').length, color: colors.navy },
              { label: 'Critical', value: counts.critical, color: colors.crimson },
              { label: 'High', value: counts.high, color: colors.amberText },
              { label: 'Shown', value: shown.length, color: colors.accent },
            ].map((s, idx) => (
              <View
                key={s.label}
                style={{
                  flex: 1,
                  paddingVertical: spacing.sm,
                  alignItems: 'center',
                  borderRightWidth: idx < 3 ? 1 : 0,
                  borderColor: colors.line,
                }}
              >
                <AnimatedNumber
                  value={s.value}
                  style={{ fontFamily: fontFamilies.displayMedium, fontSize: 20, lineHeight: 24, color: s.color }}
                />
                <Text style={{ fontFamily: fontFamilies.sansMedium, fontSize: 12, color: colors.inkMuted }}>
                  {s.label}
                </Text>
              </View>
            ))}
          </View>
        </View>

        {/* Sliding TabIndicator switcher: List vs Matrix */}
        <TabIndicator
          scrollable={false}
          activeKey={view}
          onChange={(k) => setView(k as 'list' | 'matrix')}
          items={[
            { key: 'list', label: 'Register', count: shown.length },
            { key: 'matrix', label: '5×5 Matrix', count: all.filter((k: any) => k.status !== 'closed').length },
          ]}
        />

        {view === 'list' ? (
          <View style={{ gap: spacing.md }}>
            {/* Search & BottomSheet Filters trigger */}
            <View style={{ flexDirection: 'row', gap: spacing.sm, alignItems: 'center' }}>
              <View
                style={{
                  flex: 1,
                  minHeight: touchTarget.minSize,
                  borderWidth: 1,
                  borderColor: colors.line,
                  borderRadius: radius.control,
                  backgroundColor: colors.surface,
                  flexDirection: 'row',
                  alignItems: 'center',
                  paddingHorizontal: spacing.md,
                  gap: spacing.sm,
                }}
              >
                <Search size={17} strokeWidth={1.75} color={colors.inkMuted} />
                <TextInput
                  value={search}
                  onChangeText={setSearch}
                  placeholder="Search risks, owners or ID…"
                  placeholderTextColor={colors.inkMuted}
                  style={{
                    flex: 1,
                    fontFamily: fontFamilies.sans,
                    fontSize: 14,
                    color: colors.ink,
                    paddingVertical: spacing.sm,
                  }}
                />
                {search.length > 0 ? (
                  <Pressable
                    onPress={() => setSearch('')}
                    accessibilityLabel="Clear search"
                    style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}
                  >
                    <X size={16} strokeWidth={1.75} color={colors.inkMuted} />
                  </Pressable>
                ) : null}
              </View>

              <Pressable
                onPress={() => setFilterOpen(true)}
                accessibilityRole="button"
                accessibilityLabel="Filter and sort risks"
                style={({ pressed }) => ({
                  minWidth: touchTarget.minSize,
                  minHeight: touchTarget.minSize,
                  paddingHorizontal: spacing.md,
                  borderRadius: radius.control,
                  borderWidth: 1,
                  borderColor: activeFiltersCount > 0 ? colors.accent : colors.line,
                  backgroundColor: pressed
                    ? colors.surfaceSubtle
                    : activeFiltersCount > 0
                      ? colors.accentLight
                      : colors.surface,
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: spacing.xs,
                })}
              >
                <SlidersHorizontal size={17} strokeWidth={1.75} color={activeFiltersCount > 0 ? colors.accentDark : colors.navy} />
                <Text
                  style={{
                    fontFamily: fontFamilies.sansSemiBold,
                    fontSize: 13,
                    color: activeFiltersCount > 0 ? colors.accentDark : colors.navy,
                  }}
                >
                  Filter{activeFiltersCount > 0 ? ` (${activeFiltersCount})` : ''}
                </Text>
              </Pressable>
            </View>

            {/* Severity TabIndicator */}
            <TabIndicator
              variant="underline"
              activeKey={severity}
              onChange={(k) => setSeverity(k as any)}
              items={[
                { key: 'all', label: 'All', count: all.length },
                { key: 'critical', label: 'Critical', count: counts.critical },
                { key: 'high', label: 'High', count: counts.high },
                { key: 'medium', label: 'Medium', count: counts.medium },
                { key: 'low', label: 'Low', count: counts.low },
              ]}
            />

            {/* Content: Skeleton / Empty / SortableList of ExpandableCards */}
            {isLoading && !risks ? (
              <ListSkeleton rows={5} />
            ) : shown.length === 0 ? (
              <Card style={{ alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.sm }}>
                <ShieldAlert size={26} strokeWidth={1.75} color={colors.navy} />
                <Text style={{ ...typography.h3, color: colors.navy }}>
                  {all.length ? 'No risks match filters' : 'No risks recorded'}
                </Text>
                <Text style={{ ...typography.small, color: colors.inkMuted, textAlign: 'center', maxWidth: 290 }}>
                  {all.length
                    ? 'Clear search or adjust filters to see the full register.'
                    : 'Add your first risk to calculate inherent and residual severity.'}
                </Text>
              </Card>
            ) : (
              <SortableList
                items={shown}
                keyExtractor={(item: any) => item.id}
                gap={spacing.md}
                renderItem={(item: any, index: number) => (
                  <ExpandableCard
                    accessibilityLabel={`${riskCode(item.id)} ${item.title}`}
                    style={{ borderLeftWidth: 3, borderLeftColor: sevColor(item.severity) }}
                    header={
                      <View style={{ gap: spacing.xs }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap' }}>
                          <Text style={{ fontFamily: fontFamilies.monoMedium, fontSize: 12, color: colors.navy }}>
                            {riskCode(item.id)}
                          </Text>
                          <Badge
                            label={item.severity}
                            tone={
                              item.severity === 'critical'
                                ? 'critical'
                                : item.severity === 'high'
                                  ? 'warning'
                                  : item.severity === 'medium'
                                    ? 'info'
                                    : 'default'
                            }
                          />
                          <Badge
                            label={riskStatusLabel(item.status)}
                            tone={
                              item.status === 'open'
                                ? 'critical'
                                : item.status === 'mitigating'
                                  ? 'warning'
                                  : item.status === 'accepted'
                                    ? 'info'
                                    : 'success'
                            }
                          />
                          <Text
                            style={{
                              marginLeft: 'auto',
                              fontFamily: fontFamilies.monoMedium,
                              fontSize: 12,
                              color: colors.navy,
                              ...tabularNums,
                            }}
                          >
                            Score {item.inherent_score}
                          </Text>
                        </View>
                        <Text style={{ ...typography.bodyMedium, fontFamily: fontFamilies.sansSemiBold, color: colors.ink }}>
                          {item.title}
                        </Text>
                        <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted }}>
                          {item.category ?? 'Uncategorised'} · {item.owner?.full_name ?? 'Unassigned'}
                        </Text>
                      </View>
                    }
                  >
                    {item.description ? (
                      <Text style={{ ...typography.small, color: colors.inkSecondary }}>{item.description}</Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
                      <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkSecondary, ...tabularNums }}>
                        Inherent: L{item.likelihood} × I{item.impact} = {item.inherent_score}
                      </Text>
                      {item.residual_score ? (
                        <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.emerald, ...tabularNums }}>
                          Residual: {item.residual_score}
                        </Text>
                      ) : null}
                      {item.target_date ? (
                        <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkMuted, ...tabularNums }}>
                          Target: {fmtDate(item.target_date)}
                        </Text>
                      ) : null}
                    </View>
                    {item.mitigation_plan ? (
                      <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted }}>
                        Mitigation: {item.mitigation_plan}
                      </Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end', marginTop: spacing.xs }}>
                      {canEdit ? (
                        <PressableButton
                          title="Archive"
                          size="sm"
                          variant="secondary"
                          icon={<Archive size={15} strokeWidth={1.75} color={colors.navy} />}
                          onPress={() => handleArchiveWithUndo(item, index)}
                        />
                      ) : null}
                      <PressableButton
                        title="Open & edit"
                        size="sm"
                        variant="primary"
                        icon={<ExternalLink size={15} strokeWidth={1.75} color={colors.white} />}
                        onPress={() => r.push(`/(tabs)/risks/${item.id}` as any)}
                      />
                    </View>
                  </ExpandableCard>
                )}
              />
            )}
          </View>
        ) : (
          <RiskMatrix
            risks={shown}
            allRisksCount={all.length}
            onAddRisk={handleAddRisk}
            canAdd={canEdit}
          />
        )}
      </ScrollView>

      {/* Reversible archive toast with 6s countdown and flush-on-blur/background safety */}
      <UndoToast toast={undoMgr.activeToast} onUndo={handleUndo} />

      {/* Drag-to-dismiss Filter & Sort BottomSheet */}
      <BottomSheet visible={filterOpen} onClose={() => setFilterOpen(false)} title="Filter & sort register">
        <View style={{ gap: spacing.md }}>
          <View style={{ gap: spacing.xs }}>
            <Text style={{ ...typography.eyebrow, color: colors.inkMuted }}>SORT ORDER</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
              {SORTS.map((s) => {
                const active = sortBy === s.key;
                return (
                  <Pressable
                    key={s.key}
                    onPress={() => setSortBy(s.key)}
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
                        fontSize: 13,
                        color: active ? colors.accentDark : colors.ink,
                      }}
                    >
                      {s.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={{ gap: spacing.xs }}>
            <Text style={{ ...typography.eyebrow, color: colors.inkMuted }}>STATUS</Text>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
              {STATUSES.map((s) => {
                const active = status === s;
                return (
                  <Pressable
                    key={s}
                    onPress={() => setStatus(s)}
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
                        fontSize: 13,
                        color: active ? colors.accentDark : colors.ink,
                      }}
                    >
                      {s === 'all' ? 'Any status' : riskStatusLabel(s)}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          {categories.length > 0 ? (
            <View style={{ gap: spacing.xs }}>
              <Text style={{ ...typography.eyebrow, color: colors.inkMuted }}>CATEGORY</Text>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs }}>
                {['all', ...categories].map((c) => {
                  const active = category === c;
                  return (
                    <Pressable
                      key={c}
                      onPress={() => setCategory(c)}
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
                          fontSize: 13,
                          color: active ? colors.accentDark : colors.ink,
                        }}
                      >
                        {c === 'all' ? 'All categories' : c}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ) : null}

          <View style={{ flexDirection: 'row', gap: spacing.sm, marginTop: spacing.xs }}>
            <View style={{ flex: 1 }}>
              <PressableButton
                title="Reset"
                variant="secondary"
                onPress={() => {
                  setStatus('all');
                  setCategory('all');
                  setSortBy('score');
                  setFilterOpen(false);
                }}
              />
            </View>
            <View style={{ flex: 1 }}>
              <PressableButton title="Apply" variant="primary" onPress={() => setFilterOpen(false)} />
            </View>
          </View>
        </View>
      </BottomSheet>
    </View>
  );
}
