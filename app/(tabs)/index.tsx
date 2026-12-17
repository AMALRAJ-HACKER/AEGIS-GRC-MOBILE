import { useState } from 'react';
import { Pressable, RefreshControl, ScrollView, Text, useWindowDimensions, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpRight, Radar, BarChart3, Bell, Bot, CalendarCheck, ChevronRight, CircleAlert, Clock, FolderCheck, Plus, Settings, Shield, SlidersHorizontal, Upload, User, ClipboardList, BookOpenCheck, Siren, UserCheck } from 'lucide-react-native';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { DashboardSkeleton } from '@/components/ui/Skeleton';
import { AegisMark } from '@/components/brand/AegisMark';
import { HairlineGrid } from '@/components/brand/HairlineGrid';
import { ChamferedPillar } from '@/components/brand/ChamferedPillar';
import { AnimatedNumber } from '@/components/motion/AnimatedNumber';
import { ExpandableCard } from '@/components/motion/ExpandableCard';
import { MorphIcon } from '@/components/motion/MorphIcon';
import { PressableButton } from '@/components/motion/PressableButton';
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
import { useResponsive } from '@/lib/responsive';
import { useCurrentOrg } from '@/hooks/useOrg';
import {
  fetchActivity,
  fetchFrameworkStats,
  fetchNotifications,
  fetchRisks,
  fetchTasks,
} from '@/services/api';
import { fetchAgentActions } from '@/services/agents';
import { fmtDate, priorityTone, taskLabel, taskTone, timeAgo } from '@/lib/format';

const ICON_STROKE = 1.75;

function plural(n: number, singular: string, pluralForm: string) {
  return `${n} ${n === 1 ? singular : pluralForm}`;
}

export default function HomeDashboard() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const [refreshing, setRefreshing] = useState(false);
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const { width: screenWidth } = useWindowDimensions();
  const orgId = org?.orgId;

  const { data: stats, isLoading: statsLoading } = useQuery({ enabled: !!orgId, queryKey: ['fwStats', orgId], queryFn: () => fetchFrameworkStats(orgId!) });
  const { data: risks } = useQuery({ enabled: !!orgId, queryKey: ['risks', orgId], queryFn: () => fetchRisks(orgId!) });
  const { data: tasks } = useQuery({ enabled: !!orgId, queryKey: ['tasks', orgId], queryFn: () => fetchTasks(orgId!) });
  const { data: activity } = useQuery({ enabled: !!orgId, queryKey: ['activity', orgId], queryFn: () => fetchActivity(orgId!) });
  const { data: notifications } = useQuery({ enabled: !!org?.userId, queryKey: ['notifs', org?.userId], queryFn: () => fetchNotifications(org!.userId) });
  const { data: agentActions } = useQuery({ enabled: !!orgId, queryKey: ['agentActions', orgId], queryFn: () => fetchAgentActions(orgId!) });

  const unread = (notifications ?? []).filter((n: any) => !n.is_read).length;
  const pendingAgentActions = (agentActions ?? []).filter((a: any) => a.status === 'pending').length;
  const activated = (stats ?? []).filter((s) => s.activated);
  const scored = activated.filter((s) => (s.total ?? 0) > 0);
  const overallScore = scored.length
    ? Math.round(scored.reduce((sum, s) => sum + (s.score ?? 0), 0) / scored.length)
    : 0;

  const totals = activated.reduce(
    (a, s) => ({
      implemented: a.implemented + s.implemented,
      inProgress: a.inProgress + s.inProgress,
      notStarted: a.notStarted + s.notStarted,
      needsReview: a.needsReview + s.needsReview,
      nonCompliant: a.nonCompliant + s.nonCompliant,
      notApplicable: a.notApplicable + s.notApplicable,
      total: a.total + s.total,
      applicable: a.applicable + s.applicable,
    }),
    { implemented: 0, inProgress: 0, notStarted: 0, needsReview: 0, nonCompliant: 0, notApplicable: 0, total: 0, applicable: 0 },
  );

  const openRisks = (risks ?? []).filter((k: any) => k.status !== 'closed');
  const severityCounts = { critical: 0, high: 0, medium: 0, low: 0 };
  openRisks.forEach((k: any) => {
    const key = k.severity as keyof typeof severityCounts;
    if (key in severityCounts) severityCounts[key]++;
  });

  const myTasks = (tasks ?? []).filter(
    (t: any) => t.assigned_to === org?.userId && !['done', 'approved'].includes(t.status),
  );
  const overdue = myTasks.filter((t: any) => t.due_date && new Date(t.due_date).getTime() < Date.now());
  const upcoming = myTasks
    .filter((t: any) => t.due_date && new Date(t.due_date).getTime() >= Date.now())
    .sort((a: any, b: any) => a.due_date.localeCompare(b.due_date))
    .slice(0, 4);

  const deadlines = (tasks ?? [])
    .filter((t: any) => {
      if (!t.due_date || ['done', 'approved'].includes(t.status)) return false;
      const due = new Date(t.due_date).getTime();
      return due <= Date.now() + 14 * 86400000;
    })
    .sort((a: any, b: any) => a.due_date.localeCompare(b.due_date))
    .slice(0, 6);

  const onRefresh = async () => {
    setRefreshing(true);
    await qc.invalidateQueries();
    setRefreshing(false);
  };

  const todayFormatted = new Date().toLocaleDateString('en-GB', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });

  const segments = [
    { key: 'Implemented', count: totals.implemented, color: colors.emerald },
    { key: 'In Progress', count: totals.inProgress, color: colors.amber },
    { key: 'Under Review', count: totals.needsReview, color: colors.accent },
    { key: 'Non-Compliant', count: totals.nonCompliant, color: colors.crimson },
    { key: 'Not Applicable', count: totals.notApplicable, color: colors.slateRule },
    { key: 'Not Started', count: totals.notStarted, color: colors.borderStrong },
  ];

  const leadingFrameworkId = activated[0]?.id ?? null;
  const isWideStrip = screenWidth >= 700;
  const kpiCells = [
    {
      label: 'Active frameworks',
      value: activated.length,
      hint: `Avg ${overallScore}% implemented`,
      route: '/(tabs)/frameworks',
    },
    {
      label: 'Open risks',
      value: openRisks.length,
      hint: `${severityCounts.critical} critical · ${severityCounts.high} high`,
      route: '/(tabs)/risks',
    },
    {
      label: 'My open tasks',
      value: myTasks.length,
      hint: `${overdue.length} overdue`,
      route: '/(tabs)/tasks',
    },
    {
      label: 'Agent reviews',
      value: pendingAgentActions,
      hint: 'Pending approval',
      route: '/agents',
    },
  ] as const;

  const readinessStateLabel =
    overallScore >= 70 ? 'On track' : overallScore >= 40 ? 'In progress' : 'Needs focus';
  const denominator = totals.applicable || totals.total;

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{
          paddingTop: topInset + spacing.sm,
          paddingBottom: Math.max(bottomInset + 120, 140),
          paddingHorizontal: hPad,
          gap: spacing.lg,
          width: '100%',
          maxWidth: maxContent,
          alignSelf: 'center',
        }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.accent} />}
      >
        {/* Plain architectural header: brand mark, workspace/date, title, one-line status */}
        <View
          style={{
            paddingBottom: spacing.md,
            borderBottomWidth: 1,
            borderBottomColor: colors.line,
            gap: spacing.sm,
          }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <AegisMark size={16} color={colors.navy} />
              <Text
                numberOfLines={1}
                style={{
                  flex: 1,
                  fontFamily: fontFamilies.sansMedium,
                  fontSize: 12,
                  lineHeight: 16,
                  color: colors.inkMuted,
                }}
              >
                <Text style={{ fontFamily: fontFamilies.sansSemiBold, color: colors.navy }}>AEGIS</Text>
                {org?.org?.name ? ` · ${org.org.name}` : ''}
                {` · ${todayFormatted}`}
              </Text>
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
              <Pressable
                onPress={() => r.push('/notifications')}
                accessibilityRole="button"
                accessibilityLabel={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
                style={({ pressed }) => ({
                  width: touchTarget.minSize,
                  height: touchTarget.minSize,
                  borderRadius: radius.control,
                  backgroundColor: pressed ? colors.surfaceSubtle : colors.surface,
                  borderWidth: 1,
                  borderColor: colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                })}
              >
                <MorphIcon active={unread > 0} icon={Bell} size={19} color={colors.navy} badgeDot />
              </Pressable>

              <Pressable
                onPress={() => r.push('/settings')}
                accessibilityRole="button"
                accessibilityLabel="Settings"
                style={({ pressed }) => ({
                  width: touchTarget.minSize,
                  height: touchTarget.minSize,
                  borderRadius: radius.control,
                  backgroundColor: pressed ? colors.surfaceSubtle : colors.surface,
                  borderWidth: 1,
                  borderColor: colors.line,
                  alignItems: 'center',
                  justifyContent: 'center',
                })}
              >
                <Settings size={19} strokeWidth={ICON_STROKE} color={colors.navy} />
              </Pressable>
            </View>
          </View>

          <View style={{ gap: spacing.xs }}>
            <Text style={{ ...typography.h1, color: colors.navy }} numberOfLines={1}>
              Compliance posture
            </Text>
            <Text style={{ ...typography.bodyMedium, color: colors.inkSecondary }}>
              {plural(activated.length, 'active framework', 'active frameworks')} ·{' '}
              {plural(openRisks.length, 'open risk', 'open risks')} · {overdue.length} overdue
            </Text>
          </View>
        </View>

        {statsLoading && !stats ? (
          <DashboardSkeleton />
        ) : (
          <>
        {/* Single Hero: solid paper + hairline coordinate grid + chamfered framework pillars */}
        <View
          accessibilityLabel="Overall compliance readiness score"
          style={{
            borderRadius: radius.hero,
            borderWidth: 1,
            borderColor: colors.line,
            backgroundColor: colors.surface,
            overflow: 'hidden',
            ...elevation.card,
          }}
        >
          <HairlineGrid cellSize={24} strokeColor={colors.line} strokeOpacity={0.65} />

          {/* Crisp non-blurred brand watermark anchored top-right */}
          <View
            pointerEvents="none"
            style={{ position: 'absolute', right: -14, top: -14 }}
          >
            <AegisMark size={136} color={colors.navy} opacity={0.045} />
          </View>

          <View style={{ padding: spacing.lg, gap: spacing.lg }}>
            <View style={{ gap: spacing.xs }}>
              <Text style={{ ...typography.eyebrow, color: colors.inkMuted }}>
                OVERALL READINESS
              </Text>
              <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: spacing.md, marginTop: spacing.xs }}>
                <AnimatedNumber
                  value={overallScore}
                  suffix="%"
                  animateOnMount
                  style={{ ...typography.heroScore, color: colors.navy }}
                  accessibilityLabel={`Overall readiness ${overallScore} percent`}
                />
                {activated.length > 0 ? (
                  <Text
                    style={{
                      fontFamily: fontFamilies.sansMedium,
                      fontSize: 13,
                      lineHeight: 18,
                      color:
                        overallScore >= 70
                          ? colors.emerald
                          : overallScore >= 40
                            ? colors.amberText
                            : colors.crimson,
                      ...tabularNums,
                    }}
                  >
                    {readinessStateLabel}
                  </Text>
                ) : null}
              </View>
              <Text style={{ ...typography.bodyMedium, color: colors.inkSecondary }}>
                {activated.length > 0
                  ? `Across ${plural(activated.length, 'active framework', 'active frameworks')}, ${totals.implemented} of ${denominator} controls implemented.`
                  : 'No frameworks activated yet. Activate a framework to measure readiness.'}
              </Text>
            </View>

            {/* Chamfered framework pillars with always-visible implemented/total counts */}
            {activated.length > 0 ? (
              <View
                style={{
                  borderTopWidth: 1,
                  borderTopColor: colors.line,
                  paddingTop: spacing.md,
                  gap: spacing.sm,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
                  <Text style={{ ...typography.caption, color: colors.inkMuted }}>
                    FRAMEWORK PILLARS (IMPLEMENTED / TOTAL)
                  </Text>
                  <Pressable
                    onPress={() => r.push('/(tabs)/frameworks')}
                    accessibilityRole="button"
                    accessibilityLabel="View all frameworks"
                    style={{ minHeight: touchTarget.minSize, justifyContent: 'center', paddingHorizontal: spacing.xs }}
                  >
                    <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 12, color: colors.accent }}>
                      View all
                    </Text>
                  </Pressable>
                </View>

                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={{ gap: spacing.md, paddingRight: spacing.sm }}
                >
                  {activated.map((s) => (
                    <ChamferedPillar
                      key={s.id}
                      id={s.id}
                      name={s.name}
                      score={s.score ?? 0}
                      implemented={s.implemented ?? 0}
                      total={s.total ?? s.applicable ?? 0}
                      highlighted={s.id === leadingFrameworkId}
                      onPress={() => r.push(`/(tabs)/frameworks/${s.id}`)}
                    />
                  ))}
                </ScrollView>
              </View>
            ) : (
              <View style={{ alignItems: 'flex-start' }}>
                <PressableButton
                  title="Activate framework"
                  icon={<Plus size={16} strokeWidth={ICON_STROKE} color={colors.white} />}
                  onPress={() => {
                    try {
                      r.navigate('/(tabs)/frameworks/add' as any);
                    } catch {
                      r.push('/(tabs)/frameworks/add' as any);
                    }
                  }}
                />
              </View>
            )}
          </View>
        </View>

        {/* Quiet hairline-divided KPI strip (replaces four equal floating cards) */}
        <View
          style={{
            backgroundColor: colors.surface,
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: colors.line,
            overflow: 'hidden',
            flexDirection: 'row',
            flexWrap: 'wrap',
            ...elevation.card,
          }}
        >
          {kpiCells.map((cell, idx) => {
            const widthPercent = isWideStrip ? '25%' : '50%';
            const hasRightBorder = isWideStrip ? idx < 3 : idx % 2 === 0;
            const hasBottomBorder = isWideStrip ? false : idx < 2;
            return (
              <Pressable
                key={cell.label}
                onPress={() => r.push(cell.route as never)}
                accessibilityRole="button"
                accessibilityLabel={`${cell.label}: ${cell.value}. ${cell.hint}`}
                style={({ pressed }) => ({
                  width: widthPercent,
                  minHeight: 84,
                  paddingHorizontal: spacing.lg,
                  paddingVertical: spacing.md,
                  borderRightWidth: hasRightBorder ? 1 : 0,
                  borderBottomWidth: hasBottomBorder ? 1 : 0,
                  borderColor: colors.line,
                  backgroundColor: pressed ? colors.surfaceSubtle : colors.surface,
                  justifyContent: 'space-between',
                })}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.xs }}>
                  <Text numberOfLines={1} style={{ flex: 1, ...typography.caption, color: colors.inkSecondary }}>
                    {cell.label}
                  </Text>
                  <ArrowUpRight size={15} strokeWidth={ICON_STROKE} color={colors.inkMuted} />
                </View>
                <AnimatedNumber
                  value={cell.value}
                  style={{
                    fontFamily: fontFamilies.displayMedium,
                    fontSize: 24,
                    lineHeight: 30,
                    color: colors.navy,
                  }}
                />
                <Text numberOfLines={1} style={{ fontFamily: fontFamilies.sans, fontSize: 12, lineHeight: 16, color: colors.inkMuted }}>
                  {cell.hint}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Primary actions strip (single accent CTA + quiet secondary CTA) */}
        <View style={{ flexDirection: 'row', gap: spacing.sm }}>
          <View style={{ flex: 1 }}>
            <PressableButton
              title="Upload evidence"
              variant="secondary"
              icon={<Upload size={16} strokeWidth={ICON_STROKE} color={colors.navy} />}
              onPress={() => r.push('/evidence/upload')}
            />
          </View>
          <View style={{ flex: 1 }}>
            <PressableButton
              title="Add risk"
              variant="primary"
              icon={<Plus size={16} strokeWidth={ICON_STROKE} color={colors.white} />}
              onPress={() => r.push('/(tabs)/risks/new')}
            />
          </View>
        </View>

        {/* Control status distribution */}
        {totals.total > 0 ? (
          <Card style={{ gap: spacing.md }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ ...typography.h3, color: colors.navy }}>Control coverage</Text>
              <Pressable
                onPress={() => r.push('/(tabs)/frameworks')}
                accessibilityRole="button"
                style={{ minHeight: touchTarget.minSize, justifyContent: 'center', paddingHorizontal: spacing.xs }}
              >
                <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 12, color: colors.accent }}>
                  All frameworks
                </Text>
              </Pressable>
            </View>

            <View
              style={{
                height: 8,
                borderRadius: radius.sm,
                backgroundColor: colors.surfaceSubtle,
                overflow: 'hidden',
                flexDirection: 'row',
                width: '100%',
              }}
            >
              {segments.map((s) =>
                s.count > 0 ? (
                  <View
                    key={s.key}
                    style={{ width: `${(s.count / totals.total) * 100}%`, height: 8, backgroundColor: s.color }}
                  />
                ) : null,
              )}
            </View>

            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md }}>
              {segments.map((s) =>
                s.count > 0 ? (
                  <View key={s.key} style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                    <View style={{ width: 8, height: 8, borderRadius: radius.sm, backgroundColor: s.color }} />
                    <Text style={{ fontFamily: fontFamilies.sansMedium, fontSize: 12, color: colors.ink }}>
                      {s.key}
                    </Text>
                    <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkMuted, ...tabularNums }}>
                      {s.count}
                    </Text>
                  </View>
                ) : null,
              )}
            </View>
          </Card>
        ) : null}

        {/* Risk exposure ledger strip */}
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: spacing.lg,
              paddingVertical: spacing.sm,
              borderBottomWidth: 1,
              borderBottomColor: colors.line,
            }}
          >
            <Text style={{ ...typography.h3, color: colors.navy }}>Risk exposure</Text>
            <Pressable
              onPress={() => r.push('/(tabs)/risks')}
              accessibilityRole="button"
              style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}
            >
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 12, color: colors.accent }}>
                Register
              </Text>
              <ChevronRight size={14} strokeWidth={ICON_STROKE} color={colors.accent} />
            </Pressable>
          </View>

          <View style={{ flexDirection: 'row' }}>
            {(
              [
                ['Critical', severityCounts.critical, colors.crimson],
                ['High', severityCounts.high, colors.amberText],
                ['Medium', severityCounts.medium, colors.accent],
                ['Low', severityCounts.low, colors.emerald],
              ] as const
            ).map(([label, count, col], i) => (
              <View
                key={label}
                style={{
                  flex: 1,
                  alignItems: 'center',
                  paddingVertical: spacing.md,
                  borderRightWidth: i < 3 ? 1 : 0,
                  borderColor: colors.line,
                  gap: spacing.xs,
                }}
              >
                <AnimatedNumber
                  value={count}
                  style={{
                    fontFamily: fontFamilies.displayMedium,
                    fontSize: 22,
                    lineHeight: 26,
                    color: col,
                  }}
                />
                <Text style={{ fontFamily: fontFamilies.sansMedium, fontSize: 12, color: colors.inkMuted }}>
                  {label}
                </Text>
              </View>
            ))}
          </View>
        </Card>

        {/* My Tasks */}
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: spacing.lg,
              paddingVertical: spacing.sm,
              borderBottomWidth: 1,
              borderBottomColor: colors.line,
            }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
              <Text style={{ ...typography.h3, color: colors.navy }}>My tasks</Text>
              {overdue.length > 0 ? (
                <Text style={{ fontFamily: fontFamilies.monoMedium, fontSize: 12, color: colors.crimson, ...tabularNums }}>
                  {overdue.length} overdue
                </Text>
              ) : null}
            </View>
            <Pressable
              onPress={() => r.push('/(tabs)/tasks')}
              accessibilityRole="button"
              style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}
            >
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 12, color: colors.accent }}>
                All tasks
              </Text>
              <ChevronRight size={14} strokeWidth={ICON_STROKE} color={colors.accent} />
            </Pressable>
          </View>

          {myTasks.length === 0 ? (
            <View style={{ padding: spacing.lg }}>
              <Text style={{ ...typography.small, color: colors.inkMuted }}>
                No open tasks assigned to you.
              </Text>
            </View>
          ) : (
            <View style={{ padding: spacing.md, gap: spacing.sm }}>
              {[...overdue, ...upcoming].slice(0, 5).map((t: any) => {
                const isOverdue = t.due_date && new Date(t.due_date).getTime() < Date.now();
                return (
                  <ExpandableCard
                    key={t.id}
                    accessibilityLabel={`Inspect task ${t.title}`}
                    header={
                      <View style={{ gap: spacing.xs }}>
                        <Text numberOfLines={1} style={{ ...typography.bodyMedium, color: colors.navy }}>
                          {t.title}
                        </Text>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
                          <Badge label={t.priority} tone={priorityTone(t.priority)} />
                          <Badge label={taskLabel(t.status)} tone={taskTone(t.status)} />
                          {t.due_date ? (
                            <Text
                              style={{
                                fontFamily: fontFamilies.mono,
                                fontSize: 12,
                                color: isOverdue ? colors.crimson : colors.inkMuted,
                                ...tabularNums,
                              }}
                            >
                              {fmtDate(t.due_date)}
                            </Text>
                          ) : null}
                        </View>
                      </View>
                    }
                  >
                    {t.description ? (
                      <Text style={{ ...typography.small, color: colors.inkSecondary }}>{t.description}</Text>
                    ) : (
                      <Text style={{ ...typography.small, color: colors.inkMuted }}>
                        Status: {taskLabel(t.status)} · Priority: {t.priority}
                      </Text>
                    )}
                    <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: spacing.xs }}>
                      <PressableButton
                        title="Open task"
                        size="sm"
                        variant="secondary"
                        onPress={() => r.push(`/(tabs)/tasks/${t.id}`)}
                      />
                    </View>
                  </ExpandableCard>
                );
              })}
            </View>
          )}
        </Card>

        {/* Upcoming deadlines */}
        {deadlines.length > 0 ? (
          <Card style={{ padding: 0, overflow: 'hidden' }}>
            <View
              style={{
                paddingHorizontal: spacing.lg,
                paddingVertical: spacing.md,
                borderBottomWidth: 1,
                borderBottomColor: colors.line,
              }}
            >
              <Text style={{ ...typography.h3, color: colors.navy }}>Upcoming deadlines (14d)</Text>
            </View>
            {deadlines.map((t: any, idx: number) => {
              const days = Math.ceil((new Date(t.due_date).getTime() - Date.now()) / 86400000);
              const isOverdue = days < 0;
              return (
                <Pressable
                  key={t.id}
                  onPress={() => r.push(`/(tabs)/tasks/${t.id}`)}
                  accessibilityRole="button"
                  style={({ pressed }) => ({
                    minHeight: touchTarget.minSize,
                    paddingHorizontal: spacing.lg,
                    paddingVertical: spacing.md,
                    borderBottomWidth: idx < deadlines.length - 1 ? 1 : 0,
                    borderBottomColor: colors.line,
                    backgroundColor: pressed ? colors.surfaceSubtle : colors.surface,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: spacing.sm,
                  })}
                >
                  {isOverdue ? (
                    <CircleAlert size={16} strokeWidth={ICON_STROKE} color={colors.crimson} />
                  ) : (
                    <Clock size={16} strokeWidth={ICON_STROKE} color={days <= 7 ? colors.amberText : colors.emerald} />
                  )}
                  <Text numberOfLines={1} style={{ flex: 1, ...typography.bodyMedium, color: colors.ink }}>
                    {t.title}
                  </Text>
                  <Text
                    style={{
                      fontFamily: fontFamilies.mono,
                      fontSize: 12,
                      color: isOverdue ? colors.crimson : colors.inkMuted,
                      ...tabularNums,
                    }}
                  >
                    {isOverdue ? `${Math.abs(days)}d overdue` : `${days}d`}
                  </Text>
                </Pressable>
              );
            })}
          </Card>
        ) : null}

        {/* Agentic GRC */}
        <Card style={{ gap: spacing.md }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
            <Text style={{ ...typography.h3, color: colors.navy }}>Agent control room</Text>
            {pendingAgentActions > 0 ? (
              <Badge label={`${pendingAgentActions} pending`} tone="critical" />
            ) : null}
          </View>
          <Text style={{ ...typography.small, color: colors.inkSecondary }}>
            Agents inspect evidence and risks, map pentest findings, and wait for your approval before applying changes.
          </Text>
          <View style={{ flexDirection: 'row', gap: spacing.sm }}>
            {(
              [
                { label: 'Agent inbox', Icon: Bot, path: '/agents' },
                { label: 'Pentest', Icon: Shield, path: '/pentest' },
                { label: 'What-If', Icon: SlidersHorizontal, path: '/simulator' },
              ] as const
            ).map(({ label, Icon, path }) => (
              <Pressable
                key={path}
                onPress={() => r.push(path as never)}
                accessibilityRole="button"
                style={({ pressed }) => ({
                  flex: 1,
                  minHeight: 56,
                  paddingVertical: spacing.sm,
                  paddingHorizontal: spacing.xs,
                  borderRadius: radius.control,
                  borderWidth: 1,
                  borderColor: colors.line,
                  backgroundColor: pressed ? colors.surfaceSubtle : colors.canvas,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: spacing.xs,
                })}
              >
                <Icon size={18} strokeWidth={ICON_STROKE} color={colors.navy} />
                <Text numberOfLines={1} style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 12, color: colors.navy }}>
                  {label}
                </Text>
              </Pressable>
            ))}
          </View>
        </Card>

        {/* Recent activity */}
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              paddingHorizontal: spacing.lg,
              paddingVertical: spacing.sm,
              borderBottomWidth: 1,
              borderBottomColor: colors.line,
            }}
          >
            <Text style={{ ...typography.h3, color: colors.navy }}>Recent activity</Text>
            <Pressable
              onPress={() => r.push('/audit-log')}
              accessibilityRole="button"
              style={{ minHeight: touchTarget.minSize, flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}
            >
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 12, color: colors.accent }}>
                Audit log
              </Text>
              <ChevronRight size={14} strokeWidth={ICON_STROKE} color={colors.accent} />
            </Pressable>
          </View>
          {(activity ?? []).slice(0, 6).map((a: any, idx: number, arr: any[]) => (
            <View
              key={a.id}
              style={{
                paddingHorizontal: spacing.lg,
                paddingVertical: spacing.md,
                borderBottomWidth: idx < arr.length - 1 ? 1 : 0,
                borderBottomColor: colors.line,
                gap: spacing.xs,
              }}
            >
              <Text style={{ ...typography.small, color: colors.ink }}>
                {a.actor?.full_name ?? 'Someone'} {a.action.replace(/_/g, ' ')}{' '}
                {a.metadata?.title ? `“${a.metadata.title}”` : a.resource_type}
              </Text>
              <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkMuted }}>
                {timeAgo(a.created_at)}
              </Text>
            </View>
          ))}
          {!activity?.length ? (
            <View style={{ padding: spacing.lg }}>
              <Text style={{ ...typography.small, color: colors.inkMuted }}>
                Activity will appear as your team works.
              </Text>
            </View>
          ) : null}
        </Card>

        {/* Workspace modules ledger */}
        <Card style={{ padding: 0, overflow: 'hidden' }}>
          <View
            style={{
              paddingHorizontal: spacing.lg,
              paddingVertical: spacing.md,
              borderBottomWidth: 1,
              borderBottomColor: colors.line,
            }}
          >
            <Text style={{ ...typography.h3, color: colors.navy }}>Workspace modules</Text>
          </View>
          {(
            [
              { label: 'My Work', Icon: ClipboardList, path: '/my-work', desc: 'Your controls, reviews and approvals' },
              { label: 'Policies', Icon: BookOpenCheck, path: '/policies', desc: 'SOC 2, DPDP and CERT-In policy library' },
              { label: 'Incident register', Icon: Siren, path: '/incidents', desc: 'CERT-In 6h and DPDP 72h clocks' },
              { label: 'Privacy requests', Icon: UserCheck, path: '/privacy', desc: 'DPDP rights and grievances' },
              { label: 'Agents', Icon: Bot, path: '/agents', desc: 'Evidence & risk approvals' },
              { label: 'Automated checks', Icon: Radar, path: '/checks', desc: 'Domain & GitHub scans' },
              { label: 'Pentest', Icon: Shield, path: '/pentest', desc: 'Findings & retesting' },
              { label: 'What-If simulator', Icon: SlidersHorizontal, path: '/simulator', desc: 'Posture modelling' },
              { label: 'Evidence vault', Icon: FolderCheck, path: '/evidence', desc: 'Documents & proofs' },
              { label: 'Audits', Icon: CalendarCheck, path: '/audits', desc: 'Schedules & findings' },
              { label: 'Reports', Icon: BarChart3, path: '/reports', desc: 'Audit readiness exports' },
              { label: 'Profile', Icon: User, path: '/profile', desc: 'Account & role' },
            ] as const
          ).map(({ label, Icon, path, desc }, idx, arr) => (
            <Pressable
              key={path}
              onPress={() => r.push(path as never)}
              accessibilityRole="button"
              style={({ pressed }) => ({
                minHeight: 52,
                paddingHorizontal: spacing.lg,
                paddingVertical: spacing.sm,
                borderBottomWidth: idx < arr.length - 1 ? 1 : 0,
                borderBottomColor: colors.line,
                backgroundColor: pressed ? colors.surfaceSubtle : colors.surface,
                flexDirection: 'row',
                alignItems: 'center',
                gap: spacing.md,
              })}
            >
              <View
                style={{
                  width: 34,
                  height: 34,
                  borderRadius: radius.control,
                  backgroundColor: colors.navyLight,
                  alignItems: 'center',
                  justifyContent: 'center',
                }}
              >
                <Icon size={17} strokeWidth={ICON_STROKE} color={colors.navy} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={{ ...typography.bodyMedium, fontFamily: fontFamilies.sansSemiBold, color: colors.navy }} numberOfLines={1}>
                  {label}
                </Text>
                <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, lineHeight: 16, color: colors.inkMuted }} numberOfLines={1}>
                  {desc}
                </Text>
              </View>
              <ChevronRight size={16} strokeWidth={ICON_STROKE} color={colors.inkMuted} />
            </Pressable>
          ))}
        </Card>
          </>
        )}
      </ScrollView>
    </View>
  );
}
