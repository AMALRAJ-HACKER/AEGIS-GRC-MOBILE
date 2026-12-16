import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronRight,
  Plus,
  Search,
  Shield,
  User,
  X,
} from 'lucide-react-native';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { ExpandableCard } from '@/components/motion/ExpandableCard';
import { PressableButton } from '@/components/motion/PressableButton';
import { SortableList } from '@/components/motion/SortableList';
import { TabIndicator } from '@/components/motion/TabIndicator';
import { useResponsive } from '@/lib/responsive';
import { useCurrentOrg } from '@/hooks/useOrg';
import { fetchTasks } from '@/services/api';
import { fmtDate, taskLabel, taskTone, priorityTone } from '@/lib/format';
import {
  colors,
  fontFamilies,
  radius,
  spacing,
  tabularNums,
  touchTarget,
  typography,
} from '@/lib/design-tokens';

const isOverdue = (t: any) =>
  t.due_date &&
  !['done', 'approved'].includes(t.status) &&
  new Date(t.due_date).getTime() < Date.now();

export default function Tasks() {
  const r = useRouter();
  const { data: org } = useCurrentOrg();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const [tab, setTab] = useState<'my' | 'all' | 'overdue' | 'review'>('my');
  const [search, setSearch] = useState('');

  const handleAddTask = () => {
    try {
      r.navigate('/(tabs)/tasks/new' as any);
    } catch {
      try {
        r.push('/(tabs)/tasks/new' as any);
      } catch {
        r.push('/tasks/new' as any);
      }
    }
  };

  const { data: tasks, isLoading } = useQuery({
    enabled: !!org?.orgId,
    queryKey: ['tasks', org?.orgId],
    queryFn: () => fetchTasks(org!.orgId),
  });

  const canSeeAll = ['super_admin', 'org_admin', 'grc_analyst'].includes(org?.role ?? '');
  const all = tasks ?? [];

  const myCount = all.filter(
    (t: any) => t.assigned_to === org?.userId && !['done', 'approved'].includes(t.status),
  ).length;
  const overdueCount = all.filter(isOverdue).length;
  const reviewCount = all.filter((t: any) => t.status === 'pending_review').length;

  const tabOptions = useMemo(() => {
    const list: Array<{ key: 'my' | 'all' | 'overdue' | 'review'; label: string; count: number }> = [
      { key: 'my', label: 'My tasks', count: myCount },
    ];
    if (canSeeAll) {
      list.push(
        { key: 'all', label: 'All tasks', count: all.length },
        { key: 'overdue', label: 'Overdue', count: overdueCount },
        { key: 'review', label: 'In review', count: reviewCount },
      );
    }
    return list;
  }, [canSeeAll, myCount, all.length, overdueCount, reviewCount]);

  const filtered = useMemo(() => {
    let list =
      tab === 'my'
        ? all.filter((t: any) => t.assigned_to === org?.userId && !['done', 'approved'].includes(t.status))
        : tab === 'overdue'
          ? all.filter(isOverdue)
          : tab === 'review'
            ? all.filter((t: any) => t.status === 'pending_review')
            : all;

    if (search.trim()) {
      const q = search.trim().toLowerCase();
      list = list.filter((t: any) => {
        const titleMatch = t.title?.toLowerCase().includes(q);
        const descMatch = t.description?.toLowerCase().includes(q);
        const nameMatch = t.assignee?.full_name?.toLowerCase().includes(q);
        const ctrlMatch = t.assessment?.framework_controls?.control_id?.toLowerCase().includes(q);
        const riskMatch = t.risk?.title?.toLowerCase().includes(q);
        return titleMatch || descMatch || nameMatch || ctrlMatch || riskMatch;
      });
    }

    return list;
  }, [all, tab, search, org?.userId]);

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
        <View style={{ borderBottomWidth: 1, borderBottomColor: colors.line, paddingBottom: spacing.md, gap: spacing.sm }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
            <View style={{ flex: 1 }}>
              <Text style={{ ...typography.h1, color: colors.navy }}>Tasks</Text>
              <Text style={{ ...typography.small, color: colors.inkSecondary, marginTop: 2 }}>
                {all.filter((t: any) => t.assigned_to === org?.userId).length} assigned to you · {all.length} total
              </Text>
            </View>
            <PressableButton
              title="Add task"
              size="sm"
              icon={<Plus size={16} strokeWidth={1.75} color={colors.white} />}
              onPress={handleAddTask}
            />
          </View>

          <TabIndicator activeKey={tab} onChange={(k) => setTab(k as any)} items={tabOptions} />

          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: colors.surface,
              borderWidth: 1,
              borderColor: colors.line,
              borderRadius: radius.control,
              paddingHorizontal: spacing.md,
              gap: spacing.sm,
              minHeight: touchTarget.minSize,
            }}
          >
            <Search size={17} strokeWidth={1.75} color={colors.inkMuted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search tasks, assignee or control…"
              placeholderTextColor={colors.inkMuted}
              style={{ flex: 1, paddingVertical: spacing.sm, fontFamily: fontFamilies.sans, fontSize: 14, color: colors.ink }}
            />
            {search ? (
              <Pressable
                onPress={() => setSearch('')}
                accessibilityLabel="Clear search"
                style={{ width: 32, height: 32, alignItems: 'center', justifyContent: 'center' }}
              >
                <X size={16} strokeWidth={1.75} color={colors.inkMuted} />
              </Pressable>
            ) : null}
          </View>
        </View>

        {isLoading && !tasks ? (
          <ListSkeleton rows={5} />
        ) : filtered.length === 0 ? (
          <Card style={{ alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.sm }}>
            <CheckCircle2 size={28} strokeWidth={1.75} color={colors.navy} />
            <Text style={{ ...typography.h3, color: colors.navy }}>No tasks here</Text>
            <Text style={{ ...typography.small, color: colors.inkMuted, textAlign: 'center', maxWidth: 280 }}>
              {search
                ? `No tasks match "${search}".`
                : tab === 'my'
                  ? 'You have no open tasks assigned.'
                  : tab === 'overdue'
                    ? 'No overdue tasks.'
                    : tab === 'review'
                      ? 'No tasks waiting for review.'
                      : 'Create a task to assign remediation work.'}
            </Text>
            <PressableButton
              title="Add task"
              size="sm"
              variant="secondary"
              icon={<Plus size={15} strokeWidth={1.75} color={colors.navy} />}
              onPress={handleAddTask}
            />
          </Card>
        ) : (
          <SortableList
            items={filtered}
            keyExtractor={(item: any) => item.id}
            gap={spacing.sm}
            renderItem={(item: any) => {
              const isTaskOverdue = isOverdue(item);
              const leftBorderColor = isTaskOverdue
                ? colors.crimson
                : item.status === 'pending_review'
                  ? colors.amber
                  : item.status === 'done' || item.status === 'approved'
                    ? colors.emerald
                    : colors.navy;

              return (
                <ExpandableCard
                  style={{ borderLeftWidth: 3, borderLeftColor: leftBorderColor }}
                  header={
                    <View style={{ gap: spacing.xs }}>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap' }}>
                        <Badge label={taskLabel(item.status)} tone={taskTone(item.status)} />
                        {isTaskOverdue ? <Badge label="Overdue" tone="critical" /> : null}
                        <Badge label={item.priority} tone={priorityTone(item.priority)} />
                      </View>
                      <Text style={{ ...typography.bodyMedium, fontFamily: fontFamilies.sansSemiBold, color: colors.navy }}>
                        {item.title}
                      </Text>
                      <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexWrap: 'wrap' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                          <User size={13} strokeWidth={1.75} color={colors.inkMuted} />
                          <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted }}>
                            {item.assignee?.full_name ?? 'Unassigned'}
                          </Text>
                        </View>
                        {item.due_date ? (
                          <Text
                            style={{
                              fontFamily: fontFamilies.mono,
                              fontSize: 12,
                              color: isTaskOverdue ? colors.crimson : colors.inkMuted,
                              ...tabularNums,
                            }}
                          >
                            Due {fmtDate(item.due_date)}
                          </Text>
                        ) : null}
                      </View>
                    </View>
                  }
                >
                  {item.description ? (
                    <Text style={{ ...typography.small, color: colors.inkSecondary }}>{item.description}</Text>
                  ) : null}
                  {item.assessment?.framework_controls ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                      <Shield size={14} strokeWidth={1.75} color={colors.navy} />
                      <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.navy }}>
                        Control {item.assessment.framework_controls.control_id}
                      </Text>
                    </View>
                  ) : null}
                  {item.risk ? (
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs }}>
                      <AlertTriangle size={14} strokeWidth={1.75} color={colors.amberText} />
                      <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkSecondary }}>
                        Linked risk: {item.risk.title}
                      </Text>
                    </View>
                  ) : null}
                  <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: spacing.xs }}>
                    <PressableButton
                      title="Open task"
                      size="sm"
                      variant="primary"
                      icon={<ChevronRight size={15} strokeWidth={1.75} color={colors.white} />}
                      onPress={() => r.push(`/(tabs)/tasks/${item.id}` as any)}
                    />
                  </View>
                </ExpandableCard>
              );
            }}
          />
        )}
      </ScrollView>
    </View>
  );
}
