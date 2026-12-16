import { useState } from 'react';
import { RefreshControl, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AlertTriangle,
  Bell,
  BellOff,
  CheckCircle2,
  ExternalLink,
  FolderCheck,
  ThumbsUp,
} from 'lucide-react-native';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { AnimatedNumber } from '@/components/motion/AnimatedNumber';
import { ExpandableCard } from '@/components/motion/ExpandableCard';
import { PressableButton } from '@/components/motion/PressableButton';
import { TabIndicator } from '@/components/motion/TabIndicator';
import { useResponsive } from '@/lib/responsive';
import { useCurrentOrg } from '@/hooks/useOrg';
import { fetchNotifications, markAllRead, markRead } from '@/services/api';
import { timeAgo } from '@/lib/format';
import {
  colors,
  fontFamilies,
  spacing,
  tabularNums,
  typography,
} from '@/lib/design-tokens';

const TABS = [
  { key: 'all', label: 'All' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'risks', label: 'Risks' },
  { key: 'evidence', label: 'Evidence' },
  { key: 'approvals', label: 'Approvals' },
  { key: 'system', label: 'System' },
] as const;

const matchTab = (n: any, tab: string) => {
  if (tab === 'all') return true;
  const t = (n.type ?? '').toLowerCase();
  if (tab === 'tasks') return t.startsWith('task');
  if (tab === 'risks') return t.startsWith('risk');
  if (tab === 'evidence') return t.startsWith('evidence') || t.startsWith('file');
  if (tab === 'approvals') return t.startsWith('approval') || t.startsWith('review');
  return (
    !t.startsWith('task') &&
    !t.startsWith('risk') &&
    !t.startsWith('evidence') &&
    !t.startsWith('file') &&
    !t.startsWith('approval') &&
    !t.startsWith('review')
  );
};

function iconForType(type?: string) {
  const prefix = (type ?? '').split(/[_-]/)[0].toLowerCase();
  if (prefix === 'task') return CheckCircle2;
  if (prefix === 'approval' || prefix === 'review') return ThumbsUp;
  if (prefix === 'risk' || prefix === 'check') return AlertTriangle;
  if (prefix === 'evidence' || prefix === 'file') return FolderCheck;
  return Bell;
}

export default function Notifications() {
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const [tab, setTab] = useState<(typeof TABS)[number]['key']>('all');

  const { data: notifications, isLoading, refetch, isRefetching } = useQuery({
    enabled: !!org?.userId,
    queryKey: ['notifs', org?.userId],
    queryFn: () => fetchNotifications(org!.userId),
  });

  const all = notifications ?? [];
  const unread = all.filter((n: any) => !n.is_read).length;
  const shown = all.filter((n: any) => matchTab(n, tab));

  // Notification "mark read" is a direct state toggle (no undo toast required).
  const markAll = async () => {
    if (!org?.userId) return;
    await markAllRead(org.userId);
    qc.invalidateQueries({ queryKey: ['notifs'] });
  };

  const markSingleRead = async (n: any) => {
    if (!n.is_read && org?.userId) {
      await markRead(n.ids);
      qc.invalidateQueries({ queryKey: ['notifs'] });
    }
  };

  const openResource = (n: any) => {
    if (!n.resource_type || !n.resource_id) return;
    if (n.resource_type === 'task') r.push(`/(tabs)/tasks/${n.resource_id}`);
    else if (n.resource_type === 'risk') r.push(`/(tabs)/risks/${n.resource_id}`);
    else if (n.resource_type === 'evidence') r.push(`/evidence/${n.resource_id}`);
    else if (n.resource_type === 'control') r.push('/(tabs)/frameworks');
  };

  return (
    <View style={{ flex: 1, backgroundColor: colors.canvas }}>
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={!!isRefetching} onRefresh={() => { void refetch(); }} tintColor={colors.accent} />
        }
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
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
            <View style={{ flex: 1 }}>
              <Text style={{ ...typography.h1, color: colors.navy }}>Notifications</Text>
              <Text style={{ ...typography.small, color: colors.inkSecondary }}>
                <AnimatedNumber value={unread} style={{ fontFamily: fontFamilies.monoMedium, color: unread > 0 ? colors.crimson : colors.inkMuted }} />{' '}
                unread updates
              </Text>
            </View>
            {unread > 0 ? (
              <PressableButton title="Mark all read" size="sm" variant="secondary" onPress={markAll} />
            ) : null}
          </View>

          <TabIndicator activeKey={tab} onChange={(k) => setTab(k as any)} items={TABS} />
        </View>

        {isLoading && !notifications ? (
          <ListSkeleton rows={5} />
        ) : shown.length === 0 ? (
          <Card style={{ alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.sm }}>
            <BellOff size={28} strokeWidth={1.75} color={colors.navy} />
            <Text style={{ ...typography.h3, color: colors.navy }}>No notifications</Text>
            <Text style={{ ...typography.small, color: colors.inkMuted, textAlign: 'center', maxWidth: 280 }}>
              Assignments, approvals, deadlines, and expiring evidence appear here.
            </Text>
          </Card>
        ) : (
          <View style={{ gap: spacing.sm }}>
            {shown.map((item: any) => {
              const Icon = iconForType(item.type);
              return (
                <ExpandableCard
                  key={item.id}
                  onToggle={(open) => {
                    if (open && !item.is_read) void markSingleRead(item);
                  }}
                  style={{ opacity: item.is_read ? 0.78 : 1 }}
                  header={
                    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm }}>
                      <Icon
                        size={18}
                        strokeWidth={1.75}
                        color={!item.is_read ? colors.accent : colors.inkMuted}
                      />
                      <View style={{ flex: 1, gap: 4 }}>
                        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
                          <Text
                            numberOfLines={1}
                            style={{
                              flex: 1,
                              ...typography.bodyMedium,
                              fontFamily: item.is_read ? fontFamilies.sansMedium : fontFamilies.sansSemiBold,
                              color: colors.navy,
                            }}
                          >
                            {item.title}
                          </Text>
                          <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkMuted, ...tabularNums }}>
                            {timeAgo(item.created_at)}
                          </Text>
                        </View>
                        <View style={{ flexDirection: 'row', gap: spacing.xs, alignItems: 'center', flexWrap: 'wrap' }}>
                          {!item.is_read ? <Badge label="New" tone="critical" /> : null}
                          <Badge
                            label={item.type === 'task_overdue' ? `Overdue ×${item.occurrence_count}` : item.type ?? 'info'}
                            tone={item.is_read ? 'default' : 'info'}
                          />
                        </View>
                      </View>
                    </View>
                  }
                >
                  {item.body ? (
                    <Text style={{ ...typography.small, color: colors.inkSecondary }}>{item.body}</Text>
                  ) : null}
                  {item.resource_type && item.resource_id ? (
                    <View style={{ flexDirection: 'row', justifyContent: 'flex-end', marginTop: spacing.xs }}>
                      <PressableButton
                        title={`Open ${item.resource_type}`}
                        size="sm"
                        variant="secondary"
                        icon={<ExternalLink size={15} strokeWidth={1.75} color={colors.navy} />}
                        onPress={() => openResource(item)}
                      />
                    </View>
                  ) : null}
                </ExpandableCard>
              );
            })}
          </View>
        )}
      </ScrollView>
    </View>
  );
}
