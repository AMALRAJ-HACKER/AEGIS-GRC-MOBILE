import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { ChevronRight, Info, Plus, Shield, X } from 'lucide-react-native';
import { Card } from '@/components/ui/Card';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { useResponsive } from '@/lib/responsive';
import {
  colors as tokens,
  fontFamilies,
  radius,
  spacing,
  tabularNums,
  touchTarget,
  typography,
} from '@/lib/design-tokens';
import { fmtDate, riskStatusLabel, severityFromScore } from '@/lib/format';
import { LIKELIHOOD_HINTS, IMPACT_HINTS } from '@/components/risks/RiskForm';

export type RiskItem = {
  id: string;
  title: string;
  category?: string;
  severity: 'critical' | 'high' | 'medium' | 'low';
  likelihood: number;
  impact: number;
  inherent_score: number;
  residual_score?: number;
  status: string;
  owner?: { full_name?: string } | null;
  target_date?: string | null;
  description?: string | null;
};

const zoneColor = (score: number) => {
  if (score >= 17) return tokens.crimson;
  if (score >= 10) return tokens.amber;
  if (score >= 5) return tokens.accent;
  return tokens.emerald;
};

const riskCode = (id: string) => `RSK-${String(id).slice(0, 8).toUpperCase()}`;

export function RiskMatrix({
  risks,
  onAddRisk,
  canAdd,
}: {
  risks: RiskItem[];
  allRisksCount?: number;
  onAddRisk?: () => void;
  canAdd?: boolean;
}) {
  const r = useRouter();
  const { width, maxContent, hPad } = useResponsive();
  const [selectedCell, setSelectedCell] = useState<{ likelihood: number; impact: number } | null>(null);

  const openRisks = risks.filter((k) => k.status !== 'closed');

  const counts = {
    critical: openRisks.filter((k) => k.severity === 'critical').length,
    high: openRisks.filter((k) => k.severity === 'high').length,
    medium: openRisks.filter((k) => k.severity === 'medium').length,
    low: openRisks.filter((k) => k.severity === 'low').length,
  };

  const getCellRisks = (lik: number, imp: number) =>
    openRisks.filter((k) => k.likelihood === lik && k.impact === imp);

  const availableWidth = Math.min(width, maxContent ?? width) - hPad * 2 - 32;
  const labelWidth = 24;
  const gridGap = 4;
  const cellSize = Math.max(44, Math.min(60, Math.floor((availableWidth - labelWidth - gridGap * 4) / 5)));

  const selectedCellRisks = selectedCell
    ? getCellRisks(selectedCell.likelihood, selectedCell.impact)
    : [];
  const selectedScore = selectedCell ? selectedCell.likelihood * selectedCell.impact : 0;
  const selectedSeverity = selectedScore ? severityFromScore(selectedScore) : 'low';

  const topOpenRisks = [...openRisks]
    .sort((a, b) => (b.inherent_score ?? 0) - (a.inherent_score ?? 0))
    .slice(0, 5);

  return (
    <View style={{ gap: spacing.lg }}>
      <Card style={{ padding: spacing.md, gap: spacing.md }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
          <View style={{ flex: 1 }}>
            <Text style={{ ...typography.h3, color: tokens.navy }}>5×5 Risk Matrix</Text>
            <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, lineHeight: 16, color: tokens.inkMuted, marginTop: 2 }}>
              Inherent risk = Likelihood (1–5) × Impact (1–5)
            </Text>
          </View>
          <Badge label={`${openRisks.length} open`} tone="info" />
        </View>

        <View
          style={{
            flexDirection: 'row',
            borderRadius: radius.control,
            borderWidth: 1,
            borderColor: tokens.line,
            overflow: 'hidden',
          }}
        >
          {[
            { label: 'Critical', range: '17–25', count: counts.critical, color: tokens.crimson },
            { label: 'High', range: '10–16', count: counts.high, color: tokens.amberText },
            { label: 'Medium', range: '5–9', count: counts.medium, color: tokens.accent },
            { label: 'Low', range: '1–4', count: counts.low, color: tokens.emerald },
          ].map((item, idx) => (
            <View
              key={item.label}
              style={{
                flex: 1,
                paddingVertical: spacing.sm,
                paddingHorizontal: spacing.xs,
                backgroundColor: tokens.surface,
                borderRightWidth: idx < 3 ? 1 : 0,
                borderColor: tokens.line,
                alignItems: 'center',
              }}
            >
              <Text style={{ fontFamily: fontFamilies.displaySemiBold, fontSize: 18, color: item.color, ...tabularNums }}>
                {item.count}
              </Text>
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 12, color: tokens.ink }}>
                {item.label}
              </Text>
              <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: tokens.inkMuted, ...tabularNums }}>
                {item.range}
              </Text>
            </View>
          ))}
        </View>

        <View style={{ alignSelf: 'center', marginTop: spacing.xs }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 4, paddingLeft: labelWidth }}>
            <View style={{ flex: 1, alignItems: 'center' }}>
              <Text style={{ ...typography.eyebrow, color: tokens.inkMuted }}>LIKELIHOOD</Text>
            </View>
          </View>

          {[5, 4, 3, 2, 1].map((imp) => (
            <View key={imp} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: gridGap }}>
              <View style={{ width: labelWidth, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ fontFamily: fontFamilies.monoMedium, fontSize: 12, color: tokens.inkMuted, ...tabularNums }}>
                  {imp}
                </Text>
              </View>

              <View style={{ flexDirection: 'row', gap: gridGap }}>
                {[1, 2, 3, 4, 5].map((lik) => {
                  const score = lik * imp;
                  const cellRisks = getCellRisks(lik, imp);
                  const hasRisks = cellRisks.length > 0;
                  const isSelected = selectedCell?.likelihood === lik && selectedCell?.impact === imp;
                  const baseColor = zoneColor(score);

                  return (
                    <Pressable
                      key={lik}
                      onPress={() => setSelectedCell(isSelected ? null : { likelihood: lik, impact: imp })}
                      accessibilityRole="button"
                      accessibilityLabel={`Likelihood ${lik}, Impact ${imp}, score ${score}, ${cellRisks.length} risks`}
                      style={{
                        width: cellSize,
                        height: cellSize,
                        borderRadius: radius.control,
                        backgroundColor: hasRisks ? baseColor : tokens.surfaceSubtle,
                        borderWidth: isSelected ? 2 : 1,
                        borderColor: isSelected ? tokens.navy : hasRisks ? baseColor : tokens.line,
                        alignItems: 'center',
                        justifyContent: 'center',
                      }}
                    >
                      {hasRisks ? (
                        <Text
                          style={{
                            fontFamily: fontFamilies.monoSemiBold,
                            fontSize: 14,
                            color: tokens.white,
                            ...tabularNums,
                          }}
                        >
                          {cellRisks.length}
                        </Text>
                      ) : (
                        <Text
                          style={{
                            fontFamily: fontFamilies.mono,
                            fontSize: 12,
                            color: tokens.inkMuted,
                            ...tabularNums,
                          }}
                        >
                          {score}
                        </Text>
                      )}
                    </Pressable>
                  );
                })}
              </View>
            </View>
          ))}

          <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 2 }}>
            <View style={{ width: labelWidth }} />
            <View style={{ flexDirection: 'row', gap: gridGap }}>
              {[1, 2, 3, 4, 5].map((lik) => (
                <View key={lik} style={{ width: cellSize, alignItems: 'center' }}>
                  <Text style={{ fontFamily: fontFamilies.monoMedium, fontSize: 12, color: tokens.inkMuted, ...tabularNums }}>
                    {lik}
                  </Text>
                </View>
              ))}
            </View>
          </View>
        </View>

        <View
          style={{
            backgroundColor: tokens.surfaceSubtle,
            borderRadius: radius.control,
            padding: spacing.sm,
            gap: 4,
          }}
        >
          <Text style={{ fontFamily: fontFamilies.sansMedium, fontSize: 12, lineHeight: 16, color: tokens.inkSecondary }}>
            Impact (Y): 1 Negligible · 2 Minor · 3 Moderate · 4 Major · 5 Catastrophic
          </Text>
          <Text style={{ fontFamily: fontFamilies.sansMedium, fontSize: 12, lineHeight: 16, color: tokens.inkSecondary }}>
            Likelihood (X): 1 Rare · 2 Unlikely · 3 Possible · 4 Likely · 5 Certain
          </Text>
        </View>

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            paddingVertical: spacing.sm,
            paddingHorizontal: spacing.md,
            borderRadius: radius.control,
            backgroundColor: selectedCell ? tokens.accentLight : tokens.canvas,
            borderWidth: 1,
            borderColor: selectedCell ? tokens.accent : tokens.line,
            minHeight: touchTarget.minSize,
          }}
        >
          {selectedCell ? (
            <View style={{ flex: 1, paddingRight: spacing.sm }}>
              <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 12, color: tokens.accentDark }}>
                Cell L{selectedCell.likelihood} ({LIKELIHOOD_HINTS[selectedCell.likelihood - 1]}) × I{selectedCell.impact} ({IMPACT_HINTS[selectedCell.impact - 1]})
              </Text>
              <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: tokens.inkSecondary, marginTop: 2 }}>
                Score {selectedScore} ({selectedSeverity.toUpperCase()}) · {selectedCellRisks.length} matching
              </Text>
            </View>
          ) : (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flex: 1 }}>
              <Info size={16} strokeWidth={1.75} color={tokens.inkMuted} />
              <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: tokens.inkSecondary }}>
                Tap any cell to filter risks at that score.
              </Text>
            </View>
          )}

          {selectedCell ? (
            <Pressable
              onPress={() => setSelectedCell(null)}
              accessibilityRole="button"
              accessibilityLabel="Clear cell filter"
              style={{
                width: touchTarget.minSize,
                height: touchTarget.minSize,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <X size={18} strokeWidth={1.75} color={tokens.navy} />
            </Pressable>
          ) : null}
        </View>
      </Card>

      <View style={{ gap: spacing.sm }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ ...typography.h3, color: tokens.navy }}>
            {selectedCell ? `Risks at L${selectedCell.likelihood} × I${selectedCell.impact}` : 'Top inherent risks'}
          </Text>
          <Text style={{ fontFamily: fontFamilies.mono, fontSize: 12, color: tokens.inkMuted, ...tabularNums }}>
            {selectedCell ? `${selectedCellRisks.length} found` : `${topOpenRisks.length} of ${openRisks.length} open`}
          </Text>
        </View>

        {selectedCell && selectedCellRisks.length === 0 ? (
          <Card style={{ padding: spacing.xl, alignItems: 'center', gap: spacing.sm }}>
            <Shield size={24} strokeWidth={1.75} color={tokens.navy} />
            <Text style={{ ...typography.h3, color: tokens.navy }}>No risks in this cell</Text>
            <Text style={{ ...typography.small, color: tokens.inkMuted, textAlign: 'center' }}>
              No active risks match Likelihood {selectedCell.likelihood} and Impact {selectedCell.impact}.
            </Text>
            {canAdd && onAddRisk ? (
              <Button
                title="Add risk"
                size="sm"
                variant="secondary"
                icon={<Plus size={15} strokeWidth={1.75} color={tokens.navy} />}
                onPress={onAddRisk}
              />
            ) : null}
          </Card>
        ) : (
          (selectedCell ? selectedCellRisks : topOpenRisks).map((item) => (
            <Pressable
              key={item.id}
              onPress={() => r.push(`/(tabs)/risks/${item.id}` as any)}
              accessibilityRole="button"
              style={({ pressed }) => ({ opacity: pressed ? 0.78 : 1 })}
            >
              <Card
                style={{
                  padding: spacing.md,
                  gap: spacing.xs,
                  borderLeftWidth: 3,
                  borderLeftColor: zoneColor(item.inherent_score),
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.xs, flexWrap: 'wrap' }}>
                    <Text style={{ fontFamily: fontFamilies.monoMedium, fontSize: 12, color: tokens.navy }}>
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
                    <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: tokens.inkMuted }}>
                      {riskStatusLabel(item.status)}
                    </Text>
                  </View>
                  <Text style={{ fontFamily: fontFamilies.monoMedium, fontSize: 12, color: tokens.navy, ...tabularNums }}>
                    Score {item.inherent_score}
                  </Text>
                </View>

                <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm }}>
                  <Text style={{ ...typography.bodyMedium, color: tokens.ink, flex: 1 }} numberOfLines={1}>
                    {item.title}
                  </Text>
                  <ChevronRight size={16} strokeWidth={1.75} color={tokens.inkMuted} />
                </View>

                <Text style={{ fontFamily: fontFamilies.sans, fontSize: 12, color: tokens.inkMuted }}>
                  {item.category ?? 'Uncategorised'} · {item.owner?.full_name ?? 'Unassigned'}
                  {item.target_date ? ` · Due ${fmtDate(item.target_date)}` : ''}
                </Text>
              </Card>
            </Pressable>
          ))
        )}
      </View>
    </View>
  );
}
