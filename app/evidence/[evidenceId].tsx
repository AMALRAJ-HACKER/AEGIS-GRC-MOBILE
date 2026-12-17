import { useEffect, useState } from 'react';
import {
  View,
  Text,
  ScrollView,
  Pressable,
  Alert,
  Image,
} from 'react-native';
import { Bot, FileText, Folder, Image as ImageIcon } from 'lucide-react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as WebBrowser from 'expo-web-browser';
import * as Sharing from 'expo-sharing';
import * as FileSystem from 'expo-file-system/legacy';
import { CheckSummary } from '@/components/ui/CheckSummary';
import { checkSource, hasFetchError, isAutomatedEvidence } from '@/lib/checkEngine/presentation';
import { stripSensitiveFields } from '@/lib/checkEngine';
import { fetchEvidenceChecks } from '@/services/checkEngine';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Screen } from '@/components/ui/Screen';
import { Skeleton } from '@/components/ui/Skeleton';
import { SwipeBackContainer } from '@/components/navigation/SwipeBackContainer';
import { useCurrentOrg } from '@/hooks/useOrg';
import { EvidenceReviewPanel } from '@/components/compliance/controlPanels';
import { useResponsive } from '@/lib/responsive';
import { fetchEvidenceItem, signedEvidenceUrl, deleteEvidence } from '@/services/api';
import { fetchEvidenceExtract, matchEvidence, saveEvidenceExtract } from '@/services/agents';
import { evidenceHealth, healthTone, fmtDate, logActivity } from '@/lib/format';
import { fontFamilies, spacing } from '@/lib/design-tokens';
import { useTheme } from '@/theme/ThemeProvider';
import { ChevronLeftIcon } from '@/components/icons/ActionIcons';

export default function EvidenceDetail() {
  const { evidenceId } = useLocalSearchParams<{ evidenceId: string }>();
  const r = useRouter();
  const qc = useQueryClient();
  const { data: org } = useCurrentOrg();
  const { colors, isDark } = useTheme();
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const [busy, setBusy] = useState(false);
  const [matching, setMatching] = useState(false);
  const [extractText, setExtractText] = useState('');

  const { data: item, isLoading: evidenceLoading } = useQuery({
    enabled: !!org?.orgId && !!evidenceId,
    queryKey: ['evidence', org?.orgId, evidenceId],
    queryFn: () => fetchEvidenceItem(org!.orgId, evidenceId),
  });

  const isAutomated = isAutomatedEvidence(item);

  // Detect if file is an image (e.g. evidence.webp, .png, .jpg)
  const isImage =
    ['webp', 'png', 'jpg', 'jpeg', 'gif', 'svg'].includes(String(item?.type ?? '').toLowerCase()) ||
    Boolean(item?.mime_type?.startsWith('image/')) ||
    Boolean(item?.file_path?.match(/\.(webp|png|jpe?g|gif|svg)$/i)) ||
    Boolean(item?.title?.match(/\.(webp|png|jpe?g|gif|svg)$/i));

  // Auto-fetch signed URL for preview if file is an image
  const { data: previewUrl, isLoading: previewLoading } = useQuery({
    enabled: !isAutomated && !!item?.file_path && isImage,
    queryKey: ['evidencePreview', item?.file_path],
    queryFn: () => signedEvidenceUrl(item!.file_path),
  });

  const { data: extract } = useQuery({
    enabled: !isAutomated && !!item?.id,
    queryKey: ['evidenceExtract', item?.id],
    queryFn: () => fetchEvidenceExtract(item!.id),
  });

  useEffect(() => {
    if (extract?.content) setExtractText(extract.content);
  }, [extract?.content]);

  const open = async () => {
    if (!item?.file_path) return;
    setBusy(true);
    try {
      const url = previewUrl || (await signedEvidenceUrl(item.file_path));
      await WebBrowser.openBrowserAsync(url);
    } catch (e: any) {
      Alert.alert('Could not open', e?.message ?? 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  const download = async () => {
    if (!item?.file_path) return;
    setBusy(true);
    try {
      const url = previewUrl || (await signedEvidenceUrl(item.file_path));
      const dest = `${FileSystem.cacheDirectory}${item.title.replace(/[^a-zA-Z0-9._-]/g, '_')}.${item.type ?? 'bin'}`;
      const res = await FileSystem.downloadAsync(url, dest);
      if (await Sharing.isAvailableAsync()) {
        await Sharing.shareAsync(res.uri, {
          mimeType: item.mime_type ?? undefined,
          dialogTitle: item.title,
        });
      }
    } catch (e: any) {
      Alert.alert('Download failed', e?.message ?? 'Try again.');
    } finally {
      setBusy(false);
    }
  };

  const remove = () => {
    Alert.alert(
      'Delete evidence',
      `Delete “${item.title}” permanently? Linked controls will lose this evidence.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete',
          style: 'destructive',
          onPress: async () => {
            try {
              await deleteEvidence(item.id, item.file_path);
              await logActivity(org!.orgId, 'evidence_deleted', 'evidence', item.id, {
                title: item.title,
              });
              qc.invalidateQueries({ queryKey: ['evidence'] });
              qc.invalidateQueries({ queryKey: ['fwStats'] });
              r.back();
            } catch (e: any) {
              Alert.alert('Delete failed', e?.message ?? 'Try again.');
            }
          },
        },
      ],
    );
  };

  const runMatch = async (saveText: boolean) => {
    if (!item || !org?.orgId || !org?.userId) return;
    setMatching(true);
    try {
      if (saveText && extractText.trim()) {
        await saveEvidenceExtract(org.orgId, item.id, extractText.trim());
      }
      const result = await matchEvidence(org.orgId, org.userId, item.id);
      qc.invalidateQueries({ queryKey: ['agentActions'] });
      qc.invalidateQueries({ queryKey: ['agentRuns'] });
      Alert.alert(
        'Evidence agent finished',
        `${result.summary}\n\nReview and approve the proposed control links in the Agent Control Room.`,
        [
          { text: 'Open inbox', onPress: () => r.push('/agents' as any) },
          { text: 'OK' },
        ],
      );
    } catch (e: any) {
      Alert.alert('Matching failed', e?.message ?? 'Try again.');
    } finally {
      setMatching(false);
    }
  };

  if (!item) {
    return (
      <Screen>
        <SwipeBackContainer onBack={() => r.back()}>
          <View
            style={{
              flex: 1,
              justifyContent: 'center',
              alignItems: 'center',
              padding: spacing.xl,
              gap: 12,
            }}
          >
            {evidenceLoading ? (
              <View style={{ width: '100%', gap: 10 }}>
                <Skeleton width="60%" height={20} />
                <Skeleton width="100%" height={180} />
              </View>
            ) : (
              <>
                <Folder size={32} strokeWidth={1.75} color={colors.navy} />
                <Text style={{ fontWeight: '700', fontSize: 16, color: colors.heading }}>
                  Evidence Not Found
                </Text>
                <Text style={{ color: colors.textMuted, fontSize: 13, textAlign: 'center' }}>
                  This file may have been deleted or moved.
                </Text>
                <Button title="‹ Back to Library" variant="secondary" onPress={() => r.back()} />
              </>
            )}
          </View>
        </SwipeBackContainer>
      </Screen>
    );
  }

  const h = evidenceHealth(item.expiry_date);
  const fileExt = String(item.type ?? (item.file_path?.split('.').pop() || 'FILE')).toUpperCase();
  const fileSizeStr = item.file_size
    ? item.file_size > 1048576
      ? `${(item.file_size / 1048576).toFixed(1)} MB`
      : `${Math.max(1, Math.round(item.file_size / 1024))} KB`
    : 'Unknown size';

  return (
    <Screen>
      <SwipeBackContainer onBack={() => r.back()}>
        <ScrollView
          showsVerticalScrollIndicator={false}
          contentContainerStyle={{
            paddingTop: topInset + spacing.sm,
            paddingBottom: Math.max(bottomInset + 40, 60),
            paddingHorizontal: hPad,
            gap: spacing.md,
            maxWidth: maxContent,
            width: '100%',
            alignSelf: 'center',
          }}
        >
          {/* Header navigation */}
          <View style={{ gap: 8 }}>
            <Pressable
              onPress={() => r.back()}
              hitSlop={8}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start' }}
            >
              <ChevronLeftIcon color={colors.primary} size={18} />
              <Text style={{ color: colors.primary, fontWeight: '700', fontSize: 14 }}>
                Evidence Library
              </Text>
            </Pressable>

            <View style={{ gap: 4, marginTop: 4 }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                {isAutomated ? (
                  <>
                    <Badge label="Automated" tone="info" />
                    {hasFetchError(item.raw_payload) ? <Badge label="FETCH FAILED" tone="critical" /> : null}
                  </>
                ) : (
                  <>
                    <Badge label={fileExt} tone="info" />
                    <Badge
                      label={item.status === 'approved' ? 'Approved' : item.status === 'rejected' ? 'Rejected' : 'Awaiting review'}
                      tone={item.status === 'approved' ? 'success' : item.status === 'rejected' ? 'critical' : 'warning'}
                    />
                    <Badge
                      label={h === 'none' ? 'No Expiry' : h === 'valid' ? 'Valid' : h === 'expiring' ? 'Expiring Soon' : 'Expired'}
                      tone={healthTone(h)}
                    />
                  </>
                )}
              </View>

              <Text style={{ fontSize: 22, fontWeight: '800', color: colors.heading, marginTop: 2 }}>
                {item.title}
              </Text>
              {!isAutomated ? <View style={{ marginTop: 8 }}><EvidenceReviewPanel item={item} /></View> : null}

              <Text style={{ color: colors.textMuted, fontSize: 12.5 }}>
                {isAutomated
                  ? `${checkSource(item.source)} · ${item.account_repo_id ?? 'Target unavailable'}`
                  : `${fileSizeStr} · Uploaded ${fmtDate(item.created_at)}`}
              </Text>
            </View>
          </View>

          {isAutomated ? (
            <AutomatedEvidence key={item.id} item={item} orgId={org!.orgId} />
          ) : (
            <>
              {/* Visual Preview Card (High Priority for WebP, PNG, JPG) */}
              {isImage ? (
                <Card
                  style={{
                    padding: spacing.md,
                    gap: 12,
                    backgroundColor: colors.surface,
                    borderRadius: 16,
                  }}
                >
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                      <ImageIcon size={16} strokeWidth={1.75} color={colors.navy} />
                      <Text style={{ fontSize: 13, fontWeight: '700', color: colors.heading }}>
                        Visual preview ({fileExt})
                      </Text>
                    </View>
                    <Pressable onPress={open} style={{ minHeight: 44, justifyContent: 'center' }}>
                      <Text style={{ fontSize: 12, fontWeight: '700', color: colors.teal }}>
                        Full screen ↗
                      </Text>
                    </Pressable>
                  </View>

                  {previewLoading ? (
                    <Skeleton width="100%" height={240} />
                  ) : previewUrl ? (
                    <View
                      style={{
                        borderRadius: 12,
                        overflow: 'hidden',
                        backgroundColor: isDark ? 'rgba(255,255,255,0.03)' : 'rgba(0,0,0,0.02)',
                        borderWidth: 1,
                        borderColor: colors.border,
                      }}
                    >
                      <Image
                        source={{ uri: previewUrl }}
                        style={{
                          width: '100%',
                          height: 280,
                        }}
                        resizeMode="contain"
                      />
                    </View>
                  ) : (
                    <View style={{ height: 160, justifyContent: 'center', alignItems: 'center' }}>
                      <Text style={{ fontSize: 12, color: colors.textMuted }}>Preview could not be loaded.</Text>
                    </View>
                  )}
                </Card>
              ) : (
                <Card
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 14,
                    padding: spacing.md,
                    backgroundColor: colors.surface,
                  }}
                >
                  <View
                    style={{
                      width: 52,
                      height: 52,
                      borderRadius: 12,
                      backgroundColor: colors.surfaceAlt,
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <FileText size={24} strokeWidth={1.75} color={colors.navy} />
                  </View>
                  <View style={{ flex: 1, gap: 2 }}>
                    <Text style={{ fontSize: 15, fontWeight: '700', color: colors.heading }}>
                      {item.title}
                    </Text>
                    <Text style={{ fontSize: 12, color: colors.textMuted }}>
                      {fileExt} Document · {fileSizeStr}
                    </Text>
                  </View>
                </Card>
              )}

              <View style={{ flexDirection: 'row', gap: 10 }}>
                <View style={{ flex: 1 }}>
                  <Button
                    title={busy ? 'Opening…' : 'Open in Browser'}
                    loading={busy}
                    onPress={open}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Button
                    title="Download / Share"
                    variant="secondary"
                    disabled={busy}
                    onPress={download}
                  />
                </View>
              </View>

              {/* Description Section */}
              {item.description ? (
                <Card style={{ padding: spacing.md, gap: 6, backgroundColor: colors.surface }}>
                  <Text style={{ fontWeight: '700', fontSize: 14, color: colors.heading }}>
                    Description & Purpose
                  </Text>
                  <Text style={{ fontSize: 13, lineHeight: 20, color: colors.text }}>
                    {item.description}
                  </Text>
                </Card>
              ) : null}

              {/* AI evidence matching */}
              <Card style={{ padding: spacing.md, gap: 8, backgroundColor: colors.surface }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <Bot size={16} strokeWidth={1.75} color={colors.navy} />
                  <Text style={{ fontWeight: '700', fontSize: 14, color: colors.heading }}>
                    AI evidence matching
                  </Text>
                </View>
                <Text style={{ fontSize: 12, color: colors.textMuted, lineHeight: 18 }}>
                  Paste the document text for a stronger match, or match from the title and description.
                  The agent only proposes links — a human approves them in the Agent Control Room.
                </Text>
                <Input
                  label="Extracted text (optional)"
                  value={extractText}
                  onChangeText={setExtractText}
                  multiline
                  placeholder="Paste policy text, control statements, or scanner output…"
                  style={{ minHeight: 90, textAlignVertical: 'top' }}
                />
                <Button
                  title={matching ? 'Matching…' : 'Save text & match to controls'}
                  loading={matching}
                  disabled={matching}
                  onPress={() => runMatch(true)}
                  style={{ paddingVertical: 10 }}
                />
                <Button
                  title="Match using title only"
                  variant="secondary"
                  disabled={matching}
                  onPress={() => runMatch(false)}
                  style={{ paddingVertical: 10 }}
                />
              </Card>

              {/* Metadata & Compliance Details */}
              <Card style={{ padding: spacing.md, gap: 10, backgroundColor: colors.surface }}>
                <Text style={{ fontWeight: '700', fontSize: 14, color: colors.heading }}>
                  Compliance Record Details
                </Text>

                <View style={{ gap: 8 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 12.5, color: colors.textMuted }}>Expiry / Review Date</Text>
                    <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text }}>
                      {item.expiry_date ? fmtDate(item.expiry_date) : 'None set'}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 12.5, color: colors.textMuted }}>Uploaded By</Text>
                    <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text }}>
                      {item.owner?.full_name ?? 'Organization Member'}
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 12.5, color: colors.textMuted }}>Linked Controls</Text>
                    <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text }}>
                      {item.links?.length ?? 0} controls mapped
                    </Text>
                  </View>

                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                    <Text style={{ fontSize: 12.5, color: colors.textMuted }}>Document Version</Text>
                    <Text style={{ fontSize: 12.5, fontWeight: '600', color: colors.text }}>
                      v{(item.links?.length ?? 0) + 1} (latest active)
                    </Text>
                  </View>
                </View>
              </Card>

              <Button
                title="Delete Evidence"
                variant="secondary"
                onPress={remove}
                style={{ borderColor: colors.red, marginTop: 4 }}
              />
            </>
          )}
        </ScrollView>
      </SwipeBackContainer>
    </Screen>
  );
}

function AutomatedEvidence({ item, orgId }: {
  orgId: string;
  item: { id: string; aws_scan_id?: string; aws_check_ids?: string[]; captured_at?: string; created_at: string; source: string; raw_payload: unknown; sha256_hash?: string };
}) {
  const { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  const failed = hasFetchError(item.raw_payload);
  const router = useRouter();
  const responses = item.aws_scan_id === item.id
    ? (item.raw_payload as { responses?: { id: string; title: string }[] })?.responses : null;
  const checks = useQuery({
    queryKey: ['checkResults', orgId, 'evidence', item.id],
    queryFn: () => fetchEvidenceChecks(orgId, item.aws_scan_id ?? item.id, item.aws_check_ids),
  });

  return (
    <>
      <Card style={{ gap: 12, backgroundColor: colors.surface }}>
        <Text style={{ fontWeight: '700', fontSize: 15, color: colors.heading }}>Linked check results</Text>
        {failed ? (
          <Text style={{ color: colors.red, lineHeight: 20 }}>
            The source could not be reached or returned an error. Check access and run the scan again.
          </Text>
        ) : null}
        {checks.isLoading ? <Skeleton width="100%" height={80} /> : checks.isError ? (
          <>
            <Text style={{ color: colors.textMuted }}>Could not load the linked checks.</Text>
            <Button title="Try again" variant="secondary" onPress={() => void checks.refetch()} />
          </>
        ) : checks.data?.length ? (
          checks.data.map((row) => <CheckSummary key={row.id} row={row} source={item.source} failed={failed} />)
        ) : (
          <Text style={{ color: colors.textMuted }}>No check results are linked to this evidence.</Text>
        )}
      </Card>
      {responses?.length ? (
        <Card style={{ gap: 6, backgroundColor: colors.surface }}>
          <Text style={{ fontWeight: '700', fontSize: 15, color: colors.heading }}>AWS responses ({responses.length})</Text>
          {responses.map(({ id, title }) => (
            <Pressable key={id} accessibilityRole="button" onPress={() => router.push(`/evidence/${id}`)}
              style={{ minHeight: 44, justifyContent: 'center', borderTopWidth: 1, borderColor: colors.border }}>
              <Text style={{ color: colors.primary, fontSize: 13 }}>{title}</Text>
            </Pressable>
          ))}
        </Card>
      ) : null}
      <Card style={{ gap: 8, backgroundColor: colors.surface }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
          <Text style={{ fontWeight: '700', fontSize: 14, color: colors.heading }}>Evidence record</Text>
          <Badge label="Append-only" tone="info" />
        </View>
        <Text style={{ fontSize: 13, color: colors.textMuted }}>
          Captured {new Date(item.captured_at ?? item.created_at).toLocaleString()}
        </Text>
        {item.sha256_hash ? (
          <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.textMuted }} selectable>
            SHA-256 {item.sha256_hash}
          </Text>
        ) : null}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded }}
          onPress={() => setExpanded((open) => !open)}
          style={{ minHeight: 44, justifyContent: 'center' }}
        >
          <Text style={{ fontWeight: '700', color: colors.primary }}>{expanded ? 'Hide raw JSON' : 'Show raw JSON'}</Text>
        </Pressable>
        {expanded ? (
          <Text selectable style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: colors.text }}>
            {JSON.stringify(stripSensitiveFields(item.raw_payload), null, 2)}
          </Text>
        ) : null}
      </Card>
    </>
  );
}
