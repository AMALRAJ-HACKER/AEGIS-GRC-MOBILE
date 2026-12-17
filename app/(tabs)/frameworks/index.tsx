import { useMemo, useState } from 'react';
import { View, Text, FlatList, Pressable, TextInput } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useResponsive } from '@/lib/responsive';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { BottomSheet } from '@/components/ui/BottomSheet';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { FadeIn } from '@/components/motion/FadeIn';
import { TabIndicator } from '@/components/motion/TabIndicator';
import { useCurrentOrg } from '@/hooks/useOrg';
import { fetchFrameworkStats, fetchFrameworkCatalog, activateFramework, type FrameworkStat } from '@/services/api';
import { canActivateFramework } from '@/lib/permissions';
import { fmtDate, logActivity } from '@/lib/format';
import { colors, fontFamilies, radius, spacing, tabularNums, touchTarget, typography } from '@/lib/design-tokens';
import { ShieldCheckIcon, SearchIcon, XIcon, AlertTriangleIcon, ChevronRightIcon } from '@/components/icons/ActionIcons';

function ProgressBar({ pct, track, fill }: { pct: number; track: string; fill: string }) {
  return (
    <View style={{ height: 6, borderRadius: 3, backgroundColor: track, overflow: 'hidden', marginTop: 8 }}>
      <View style={{ width: `${Math.min(Math.max(pct, 0), 100)}%`, height: '100%', backgroundColor: fill, borderRadius: 3 }} />
    </View>
  );
}

type TabMode = 'all' | 'active';
type SortMode = 'name' | 'score' | 'updated';

export default function Frameworks() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org, isLoading: orgLoading } = useCurrentOrg();
  const orgId = org?.orgId ?? '';
  const role = org?.role ?? 'staff';
  const canActivate = canActivateFramework(role);

  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const accent = colors.accent;

  const [tab, setTab] = useState<TabMode>('all');
  const [sort, setSort] = useState<SortMode>('name');
  const [search, setSearch] = useState('');
  const [pendingFw, setPendingFw] = useState<any | null>(null);
  const [activating, setActivating] = useState(false);
  const [activateError, setActivateError] = useState<string | null>(null);

  const handleAddFramework = () => {
    try {
      r.navigate('/(tabs)/frameworks/add' as any);
    } catch {
      setTab('all');
    }
  };

  // 1. Fetch Framework Catalog
  const catalog = useQuery({
    queryKey: ['frameworkCatalog'],
    queryFn: fetchFrameworkCatalog,
  });

  // 2. Fetch Organization Framework Stats
  const stats = useQuery({
    enabled: !!orgId,
    queryKey: ['fwStats', orgId],
    queryFn: () => fetchFrameworkStats(orgId),
  });

  const statById = useMemo(() => {
    const map = new Map<string, FrameworkStat>();
    (stats.data ?? []).forEach((s) => map.set(s.id, s));
    return map;
  }, [stats.data]);

  const activeCount = useMemo(
    () => (stats.data ?? []).filter((s) => s.activated).length,
    [stats.data],
  );

  const catalogItems = (catalog.data ?? []) as any[];

  // Merge catalog with stats
  const mergedList = useMemo(() => {
    let list = catalogItems.map((c) => {
      const s = statById.get(c.id);
      return {
        ...c,
        isActivated: !!s?.activated,
        score: s?.score ?? 0,
        implemented: s?.implemented ?? 0,
        applicable: s?.applicable ?? (c.controlCount ?? 0),
        notApplicable: s?.notApplicable ?? 0,
        lastAssessed: s?.lastAssessed ?? null,
      };
    });

    // Tab filter
    if (tab === 'active') {
      list = list.filter((item) => item.isActivated);
    }

    // Search filter
    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((item) =>
        `${item.name} ${item.category ?? ''} ${item.version ?? ''} ${item.description ?? ''}`
          .toLowerCase()
          .includes(q),
      );
    }

    // Sort
    return list.slice().sort((a, b) => {
      if (sort === 'score') return b.score - a.score;
      if (sort === 'updated') {
        const da = a.lastAssessed ? new Date(a.lastAssessed).getTime() : 0;
        const db = b.lastAssessed ? new Date(b.lastAssessed).getTime() : 0;
        return db - da;
      }
      return a.name.localeCompare(b.name);
    });
  }, [catalogItems, statById, tab, search, sort]);

  const handleActivateConfirm = async () => {
    if (!pendingFw || !orgId) return;
    setActivating(true);
    setActivateError(null);
    try {
      const count = await activateFramework(orgId, pendingFw.id);
      await logActivity(orgId, 'framework_activated', 'framework', pendingFw.id, {
        name: pendingFw.name,
        controls: count,
      });
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['fwStats', orgId] }),
        qc.invalidateQueries({ queryKey: ['frameworkCatalog'] }),
      ]);
      setPendingFw(null);
    } catch (e: any) {
      setActivateError(e?.message ?? 'Could not activate framework. Please try again.');
    } finally {
      setActivating(false);
    }
  };

  const isLoading = catalog.isLoading || stats.isLoading;

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <FlatList
        data={mergedList}
        keyExtractor={(item) => item.id}
        contentContainerStyle={{
          paddingTop: topInset + spacing.sm,
          paddingBottom: Math.max(bottomInset + 120, 160),
          paddingHorizontal: hPad,
          gap: spacing.md,
          width: '100%',
          maxWidth: maxContent,
          alignSelf: 'center',
        }}
        ListHeaderComponent={
          <View style={{ gap: 12, paddingBottom: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, flexWrap: 'wrap' }}>
              <View style={{ flex: 1 }}>
                <Text style={{ ...typography.h1, color: colors.navy }}>
                  Compliance frameworks
                </Text>
                <Text style={{ fontFamily: fontFamilies.sans, fontSize: 13, color: colors.inkSecondary, marginTop: 2 }}>
                  {activeCount} activated · {catalogItems.length} available
                </Text>
              </View>
              <Button title="Add framework" size="sm" onPress={handleAddFramework} />
            </View>

            {!orgLoading && !canActivate ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  backgroundColor: colors.amberLight,
                  borderRadius: radius.control,
                  paddingHorizontal: 12,
                  paddingVertical: 10,
                }}
              >
                <AlertTriangleIcon color={colors.amberText} size={16} />
                <Text style={{ flex: 1, fontSize: 12, color: colors.ink, lineHeight: 17 }}>
                  Your role ({role}) has view access. Admins can activate frameworks.
                </Text>
              </View>
            ) : null}

            <View style={{ position: 'relative', justifyContent: 'center' }}>
              <View style={{ position: 'absolute', left: 14, zIndex: 2 }}>
                <SearchIcon color={colors.inkMuted} size={16} />
              </View>
              <TextInput
                value={search}
                onChangeText={setSearch}
                placeholder="Search frameworks by name, category or version…"
                placeholderTextColor={colors.inkMuted}
                autoCapitalize="none"
                autoCorrect={false}
                style={{
                  minHeight: touchTarget.minSize,
                  borderWidth: 1,
                  borderColor: colors.line,
                  borderRadius: radius.control,
                  backgroundColor: colors.surface,
                  paddingLeft: 40,
                  paddingRight: search ? 44 : 14,
                  paddingVertical: 10,
                  fontFamily: fontFamilies.sans,
                  fontSize: 14,
                  color: colors.ink,
                }}
              />
              {search ? (
                <Pressable
                  onPress={() => setSearch('')}
                  style={{ position: 'absolute', right: 4, width: 44, height: 44, alignItems: 'center', justifyContent: 'center', zIndex: 2 }}
                >
                  <XIcon color={colors.inkMuted} size={16} />
                </Pressable>
              ) : null}
            </View>

            <TabIndicator
              scrollable={false}
              activeKey={tab}
              onChange={(k) => setTab(k as TabMode)}
              items={[
                { key: 'all', label: 'All frameworks', count: catalogItems.length },
                { key: 'active', label: 'Activated', count: activeCount },
              ]}
            />

            <View style={{ flexDirection: 'row', gap: 8 }}>
              {(['name', 'score', 'updated'] as const).map((s) => (
                <Pressable
                  key={s}
                  onPress={() => setSort(s)}
                  style={{
                    minHeight: touchTarget.minSize,
                    paddingHorizontal: 14,
                    justifyContent: 'center',
                    borderRadius: radius.control,
                    borderWidth: 1,
                    borderColor: sort === s ? colors.accent : colors.line,
                    backgroundColor: sort === s ? colors.accentLight : colors.surface,
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '600', color: sort === s ? colors.accentDark : colors.inkSecondary }}>
                    {s === 'name' ? 'Sort: Name' : s === 'score' ? 'Sort: Score' : 'Sort: Updated'}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>
        }
        ListEmptyComponent={
          isLoading ? (
            <ListSkeleton rows={4} />
          ) : (
            <Card style={{ alignItems: 'center', gap: 10, paddingVertical: 32 }}>
              <View
                style={{
                  width: 52,
                  height: 52,
                  borderRadius: 12,
                  backgroundColor: colors.accentLight,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <ShieldCheckIcon color={colors.accent} size={26} />
              </View>
              <Text style={{ ...typography.h3, color: colors.navy }}>
                {tab === 'active' ? 'No frameworks activated' : 'No frameworks found'}
              </Text>
              <Text style={{ color: colors.inkMuted, textAlign: 'center', maxWidth: 320, fontSize: 13 }}>
                {tab === 'active'
                  ? 'Activate a standard framework from the catalog or add a custom framework.'
                  : 'Try a different search term or add a new framework.'}
              </Text>
              <Button
                title={tab === 'active' ? 'Browse catalog' : 'Add framework'}
                onPress={() => (tab === 'active' ? setTab('all') : handleAddFramework())}
              />
            </Card>
          )
        }
        renderItem={({ item, index }) => {
          const isActivated = item.isActivated;
          const statusTone = item.score >= 70 ? 'success' : item.score >= 40 ? 'warning' : 'critical';
          const statusLabel = item.score >= 70 ? 'On track' : item.score >= 40 ? 'In progress' : 'At risk';
          const leftBorderColor = isActivated
            ? item.score >= 70
              ? colors.emerald
              : item.score >= 40
                ? colors.amber
                : colors.crimson
            : colors.line;

          return (
            <FadeIn delay={Math.min(index, 8) * 20}>
              <Pressable
                onPress={() => {
                  if (isActivated) {
                    r.push(`/(tabs)/frameworks/${item.id}`);
                  } else if (canActivate) {
                    setPendingFw(item);
                  }
                }}
                style={({ pressed }) => [{ opacity: pressed ? 0.88 : 1 }]}
              >
                <Card
                  style={{
                    gap: 10,
                    backgroundColor: colors.surface,
                    borderRadius: radius.card,
                    borderLeftWidth: 3,
                    borderLeftColor: leftBorderColor,
                  }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 10 }}>
                    <View
                      style={{
                        width: 38,
                        height: 38,
                        borderRadius: radius.control,
                        backgroundColor: isActivated ? colors.accentLight : colors.surfaceSubtle,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      <ShieldCheckIcon color={isActivated ? colors.accent : colors.inkMuted} size={20} />
                    </View>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 15, color: colors.navy }}>
                        {item.name}
                      </Text>
                      <Text style={{ color: colors.inkMuted, fontSize: 12, marginTop: 2 }}>
                        {item.category ?? 'Framework'}{item.version ? ` · v${String(item.version).replace(/^v/i, '')}` : ''} · {item.controlCount ?? item.applicable ?? 0} controls
                      </Text>
                      <Text style={{ color: item.supportLevel === 'core' || item.support_level === 'core' ? colors.emerald : colors.inkMuted, fontSize: 11, marginTop: 2, fontFamily: fontFamilies.monoMedium }}>
                        {item.supportLevel === 'core' || item.support_level === 'core' ? 'FULLY SUPPORTED' : 'PREVIEW — CONTROL LIST ONLY'}
                      </Text>
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      {isActivated ? (
                        <Badge label={`${item.score}%`} tone={item.score >= 70 ? 'success' : item.score >= 40 ? 'warning' : 'critical'} />
                      ) : (
                        <Badge label="Available" tone="default" />
                      )}
                      {isActivated ? <ChevronRightIcon color={colors.inkMuted} size={16} /> : null}
                    </View>
                  </View>

                  {item.description ? (
                    <Text numberOfLines={2} style={{ fontSize: 13, lineHeight: 18, color: colors.inkSecondary }}>
                      {item.description}
                    </Text>
                  ) : null}

                  {isActivated ? (
                    <>
                      <ProgressBar
                        pct={item.score}
                        track={colors.line}
                        fill={item.score >= 70 ? colors.emerald : item.score >= 40 ? colors.amber : colors.crimson}
                      />
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                        <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkMuted, ...tabularNums }}>
                          {item.implemented}/{item.applicable} implemented{item.notApplicable ? ` · ${item.notApplicable} N/A` : ''}
                        </Text>
                        <Badge label={statusLabel} tone={statusTone} />
                      </View>
                    </>
                  ) : null}

                  <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderTopWidth: 1, borderColor: colors.line, paddingTop: 10, marginTop: 2 }}>
                    {isActivated ? (
                      <>
                        <Text style={{ fontSize: 12, color: colors.inkMuted }}>
                          {item.lastAssessed ? `Updated ${fmtDate(item.lastAssessed)}` : 'Ready for assessment'}
                        </Text>
                        <Button
                          title="Open controls"
                          size="sm"
                          onPress={() => r.push(`/(tabs)/frameworks/${item.id}`)}
                        />
                      </>
                    ) : (
                      <>
                        <Text style={{ flex: 1, fontSize: 12, color: colors.inkMuted, fontWeight: '600' }}>
                          Activate to load controls
                        </Text>
                        <Button
                          title={canActivate ? 'Activate' : 'Admin only'}
                          size="sm"
                          variant={canActivate ? 'primary' : 'secondary'}
                          disabled={!canActivate}
                          onPress={() => setPendingFw(item)}
                        />
                      </>
                    )}
                  </View>
                </Card>
              </Pressable>
            </FadeIn>
          );
        }}
      />

      <BottomSheet
        visible={!!pendingFw}
        onClose={() => (activating ? null : setPendingFw(null))}
        title="Activate framework"
      >
        {pendingFw ? (
          <View style={{ gap: spacing.md }}>
            <View
              style={{
                backgroundColor: colors.surfaceSubtle,
                borderRadius: radius.control,
                padding: spacing.md,
                gap: 6,
              }}
            >
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 15, color: colors.navy }}>
                {pendingFw.name}
              </Text>
              <Text style={{ fontSize: 12, color: colors.inkMuted }}>
                {pendingFw.category ?? 'Framework'}{pendingFw.version ? ` · v${String(pendingFw.version).replace(/^v/i, '')}` : ''}
              </Text>
              <Text style={{ fontSize: 13, color: colors.inkSecondary }}>
                {pendingFw.controlCount ?? 0} controls will be seeded to your register as “Not Started”.
              </Text>
            </View>

            {activateError ? (
              <View
                style={{
                  flexDirection: 'row',
                  gap: 8,
                  alignItems: 'center',
                  backgroundColor: colors.crimsonLight,
                  borderRadius: radius.control,
                  padding: 10,
                }}
              >
                <AlertTriangleIcon color={colors.crimson} size={16} />
                <Text style={{ flex: 1, fontSize: 12, color: colors.crimson }}>{activateError}</Text>
              </View>
            ) : null}

            <View style={{ flexDirection: 'row', gap: spacing.sm }}>
              <View style={{ flex: 1 }}>
                <Button title="Cancel" variant="secondary" disabled={activating} onPress={() => setPendingFw(null)} />
              </View>
              <View style={{ flex: 1 }}>
                <Button title="Activate" loading={activating} onPress={handleActivateConfirm} />
              </View>
            </View>
          </View>
        ) : null}
      </BottomSheet>
    </View>
  );
}
