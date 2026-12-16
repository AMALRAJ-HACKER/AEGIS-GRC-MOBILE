import { useState } from 'react';
import { Alert, Pressable, ScrollView, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import { ChevronLeft, Download, ScrollText } from 'lucide-react-native';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { PressableButton } from '@/components/motion/PressableButton';
import { TabIndicator } from '@/components/motion/TabIndicator';
import { ExpandableCard } from '@/components/motion/ExpandableCard';
import { useResponsive } from '@/lib/responsive';
import { useCurrentOrg } from '@/hooks/useOrg';
import { fetchActivity } from '@/services/api';
import { timeAgo } from '@/lib/format';
import {
  colors,
  fontFamilies,
  spacing,
  tabularNums,
  touchTarget,
  typography,
} from '@/lib/design-tokens';

const TYPES = [
  { key: 'all', label: 'All' },
  { key: 'control', label: 'Controls' },
  { key: 'risk', label: 'Risks' },
  { key: 'evidence', label: 'Evidence' },
  { key: 'task', label: 'Tasks' },
  { key: 'framework', label: 'Frameworks' },
  { key: 'agent_action', label: 'Approvals' },
  { key: 'system', label: 'System' },
] as const;

export default function AuditLog() {
  const r = useRouter();
  const { data: org } = useCurrentOrg();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const [type, setType] = useState<(typeof TYPES)[number]['key']>('all');

  const { data: logs, isLoading } = useQuery({
    enabled: !!org?.orgId,
    queryKey: ['activity', org?.orgId],
    queryFn: () => fetchActivity(org!.orgId),
  });

  const all = logs ?? [];
  const shown = type === 'all' ? all : all.filter((l: any) => l.resource_type === type);

  const exportCsv = async () => {
    try {
      const header = 'timestamp,actor,action,resource_type,resource_id,details\n';
      const rows = shown
        .map((l: any) =>
          [
            l.created_at,
            (l.actor?.full_name ?? 'system').replace(/,/g, ' '),
            l.action,
            l.resource_type ?? '',
            l.resource_id ?? '',
            JSON.stringify(l.metadata ?? {}).replace(/,/g, ';'),
          ].join(','),
        )
        .join('\n');
      const uri = `${FileSystem.cacheDirectory}aegis-audit-log.csv`;
      await FileSystem.writeAsStringAsync(uri, header + rows, { encoding: FileSystem.EncodingType.UTF8 });
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(uri, { mimeType: 'text/csv', dialogTitle: 'AEGIS audit log' });
      }
    } catch (e: any) {
      Alert.alert('Export failed', e?.message ?? 'Try again.');
    }
  };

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
                paddingRight: spacing.sm,
              }}
            >
              <ChevronLeft size={18} strokeWidth={1.75} color={colors.navy} />
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.navy }}>Back</Text>
            </Pressable>
            <PressableButton
              title="Export CSV"
              size="sm"
              variant="secondary"
              icon={<Download size={15} strokeWidth={1.75} color={colors.navy} />}
              onPress={exportCsv}
            />
          </View>

          <Text style={{ ...typography.h1, color: colors.navy }}>Audit log</Text>
          <Text style={{ ...typography.small, color: colors.inkSecondary }}>
            Append-only trail of control, risk, evidence, and approval events.
          </Text>

          <TabIndicator
            activeKey={type}
            onChange={(k) => setType(k as any)}
            items={TYPES.map((t) => ({
              key: t.key,
              label: t.label,
              count: t.key === 'all' ? all.length : undefined,
            }))}
          />
        </View>

        {isLoading && !logs ? (
          <ListSkeleton rows={6} />
        ) : shown.length === 0 ? (
          <Card style={{ alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.sm }}>
            <ScrollText size={28} strokeWidth={1.75} color={colors.navy} />
            <Text style={{ ...typography.h3, color: colors.navy }}>No entries yet</Text>
            <Text style={{ ...typography.small, color: colors.inkMuted, textAlign: 'center', maxWidth: 280 }}>
              Status changes, uploads, and approvals are recorded here automatically.
            </Text>
          </Card>
        ) : (
          <View style={{ gap: spacing.sm }}>
            {shown.map((item: any) => (
              <ExpandableCard
                key={item.id}
                header={
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.md }}>
                    <View style={{ flex: 1, gap: 4 }}>
                      <Text style={{ ...typography.bodyMedium, fontFamily: fontFamilies.sansSemiBold, color: colors.navy }}>
                        {item.action.replace(/_/g, ' ')}
                      </Text>
                      <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: colors.inkMuted }}>
                        {item.actor?.full_name ?? 'System'} · {item.resource_type ?? 'general'}
                        {item.metadata?.title ? ` · ${item.metadata.title}` : ''}
                      </Text>
                    </View>
                    <View style={{ alignItems: 'flex-end', gap: spacing.xs }}>
                      <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkMuted, ...tabularNums }}>
                        {timeAgo(item.created_at)}
                      </Text>
                      <Badge label={item.resource_type ?? 'log'} tone="default" />
                    </View>
                  </View>
                }
              >
                <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkSecondary }}>
                  Event ID: {item.id}
                </Text>
                <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkMuted }}>
                  Timestamp: {item.created_at}
                </Text>
                {item.metadata ? (
                  <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkSecondary }}>
                    Metadata: {JSON.stringify(item.metadata)}
                  </Text>
                ) : null}
              </ExpandableCard>
            ))}
          </View>
        )}
      </ScrollView>
    </View>
  );
}
