import { useState } from 'react';
import { Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import { useRouter } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { FileText, FolderArchive, Plus, Search, X } from 'lucide-react-native';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { ListSkeleton } from '@/components/ui/Skeleton';
import { PressableButton } from '@/components/motion/PressableButton';
import { TabIndicator } from '@/components/motion/TabIndicator';
import { SortableList } from '@/components/motion/SortableList';
import { useResponsive } from '@/lib/responsive';
import { useCurrentOrg } from '@/hooks/useOrg';
import { fetchEvidence } from '@/services/api';
import { checkSource, hasFetchError, isAutomatedEvidence } from '@/lib/checkEngine/presentation';
import { evidenceHealth, healthTone, fmtDate } from '@/lib/format';
import {
  colors,
  fontFamilies,
  radius,
  spacing,
  tabularNums,
  touchTarget,
  typography,
} from '@/lib/design-tokens';

const FILTERS = ['all', 'valid', 'expiring', 'expired', 'pending', 'approved', 'rejected'] as const;

const fmtSize = (bytes?: number | null) =>
  !bytes ? '' : bytes > 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

export default function EvidenceLibrary() {
  const r = useRouter();
  const { data: org } = useCurrentOrg();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('all');
  const [search, setSearch] = useState('');

  const { data: evidence, isLoading } = useQuery({
    enabled: !!org?.orgId,
    queryKey: ['evidence', org?.orgId],
    queryFn: () => fetchEvidence(org!.orgId),
  });

  const all = evidence ?? [];
  const shown = all.filter((e: any) => {
    const h = evidenceHealth(e.expiry_date);
    const matches =
      filter === 'all'
        ? true
        : ['valid', 'expiring', 'expired'].includes(filter)
          ? !isAutomatedEvidence(e) && h === filter
          : filter === 'approved' && hasFetchError(e.raw_payload) ? false : e.status === filter;
    const q = search.trim().toLowerCase();
    return matches && (!q || e.title.toLowerCase().includes(q) || (e.description ?? '').toLowerCase().includes(q));
  });

  const counts = {
    valid: all.filter((e: any) => !isAutomatedEvidence(e) && evidenceHealth(e.expiry_date) === 'valid').length,
    expiring: all.filter((e: any) => !isAutomatedEvidence(e) && evidenceHealth(e.expiry_date) === 'expiring').length,
    expired: all.filter((e: any) => !isAutomatedEvidence(e) && evidenceHealth(e.expiry_date) === 'expired').length,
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
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.md }}>
            <Text style={{ ...typography.h1, color: colors.navy, flex: 1 }}>Evidence library</Text>
            <PressableButton
              title="Upload"
              size="sm"
              icon={<Plus size={16} strokeWidth={1.75} color={colors.white} />}
              onPress={() => r.push('/evidence/upload')}
            />
          </View>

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
              placeholder="Search evidence…"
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

          <TabIndicator
            activeKey={filter}
            onChange={(k) => setFilter(k as any)}
            items={FILTERS.map((f) => ({
              key: f,
              label: f[0].toUpperCase() + f.slice(1),
              count:
                f === 'all'
                  ? all.length
                  : ['valid', 'expiring', 'expired'].includes(f)
                    ? counts[f as keyof typeof counts]
                    : undefined,
            }))}
          />
        </View>

        {isLoading && !evidence ? (
          <ListSkeleton rows={5} />
        ) : shown.length === 0 ? (
          <Card style={{ alignItems: 'center', paddingVertical: spacing.xxl, gap: spacing.sm }}>
            <FolderArchive size={28} strokeWidth={1.75} color={colors.navy} />
            <Text style={{ ...typography.h3, color: colors.navy }}>No evidence found</Text>
            <Text style={{ ...typography.small, color: colors.inkMuted, textAlign: 'center', maxWidth: 290 }}>
              Upload policy documents, screenshots, certificates, and reports. Linked evidence feeds control assessments.
            </Text>
          </Card>
        ) : (
          <SortableList
            items={shown}
            keyExtractor={(item: any) => item.id}
            gap={spacing.sm}
            renderItem={(item: any) => {
              const h = evidenceHealth(item.expiry_date);
              const automated = isAutomatedEvidence(item);
              return (
                <Pressable
                  onPress={() => r.push(`/evidence/${item.id}`)}
                  accessibilityRole="button"
                  style={({ pressed }) => ({ opacity: pressed ? 0.85 : 1 })}
                >
                  <Card style={{ gap: spacing.xs }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm }}>
                      <FileText size={18} strokeWidth={1.75} color={colors.navy} />
                      <Text
                        style={{
                          flex: 1,
                          ...typography.bodyMedium,
                          fontFamily: fontFamilies.sansSemiBold,
                          color: colors.navy,
                        }}
                        numberOfLines={2}
                      >
                        {item.title}
                      </Text>
                      {automated ? (
                        hasFetchError(item.raw_payload)
                          ? <Badge label="FETCH FAILED" tone="critical" />
                          : <Badge label="Automated" tone="info" />
                      ) : (
                        <Badge
                          label={h === 'none' ? 'No expiry' : h === 'valid' ? 'Valid' : h === 'expiring' ? 'Expiring' : 'Expired'}
                          tone={healthTone(h)}
                        />
                      )}
                    </View>
                    {!automated && item.description ? (
                      <Text style={{ fontFamily: fontFamilies.sans, fontSize: 13, color: colors.inkSecondary }} numberOfLines={2}>
                        {item.description}
                      </Text>
                    ) : null}
                    <View style={{ flexDirection: 'row', gap: spacing.md, flexWrap: 'wrap', marginTop: spacing.xxs }}>
                      {automated || item.type ? (
                        <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkMuted }}>
                          {automated ? checkSource(item.source) : String(item.type).toUpperCase()}
                          {fmtSize(item.file_size) ? ` · ${fmtSize(item.file_size)}` : ''}
                        </Text>
                      ) : null}
                      {!automated && item.expiry_date ? (
                        <Text
                          style={{
                            fontFamily: fontFamilies.mono,
                            fontSize: 12,
                            color: h === 'expired' ? colors.crimson : colors.inkMuted,
                            ...tabularNums,
                          }}
                        >
                          Expires {fmtDate(item.expiry_date)}
                        </Text>
                      ) : null}
                      <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.inkMuted, ...tabularNums }}>
                        Added {fmtDate(item.created_at)}
                      </Text>
                    </View>
                  </Card>
                </Pressable>
              );
            }}
          />
        )}
      </ScrollView>
    </View>
  );
}
