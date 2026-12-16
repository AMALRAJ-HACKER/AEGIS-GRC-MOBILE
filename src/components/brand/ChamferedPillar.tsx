import { Pressable, Text, View } from 'react-native';
import Svg, { ClipPath, Defs, Path, Rect } from 'react-native-svg';
import { colors, fontFamilies, spacing, tabularNums, touchTarget } from '@/lib/design-tokens';

type ChamferedPillarProps = {
  id: string;
  name: string;
  score: number;
  implemented: number;
  total: number;
  highlighted?: boolean;
  onPress: () => void;
};

const PILLAR_W = 34;
const PILLAR_H = 72;
const BEVEL = 7;

/**
 * Chamfered framework pillar bar echoing the AegisMark top bevel geometry.
 * Implemented / total counts stay visible without press or hover.
 */
export function ChamferedPillar({
  id,
  name,
  score,
  implemented,
  total,
  highlighted = false,
  onPress,
}: ChamferedPillarProps) {
  const clamped = Math.max(0, Math.min(100, Math.round(score)));
  const fillRatio = clamped === 0 ? 0.04 : Math.max(0.1, clamped / 100);
  const fillHeight = Math.round(PILLAR_H * fillRatio);
  const fillY = PILLAR_H - fillHeight;
  const clipId = `pillar-clip-${id.replace(/[^a-zA-Z0-9_-]/g, '')}`;
  const bevelPath = `M 0 ${BEVEL} L ${PILLAR_W} 0 L ${PILLAR_W} ${PILLAR_H} L 0 ${PILLAR_H} Z`;

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={`${name}: ${clamped} percent, ${implemented} of ${total} controls implemented`}
      style={({ pressed }) => ({
        minWidth: 72,
        minHeight: touchTarget.minSize,
        paddingVertical: spacing.xs,
        paddingHorizontal: spacing.xs,
        alignItems: 'center',
        gap: spacing.xs,
        opacity: pressed ? 0.72 : 1,
      })}
    >
      <Text
        style={{
          fontFamily: fontFamilies.monoMedium,
          fontSize: 12,
          lineHeight: 16,
          color: highlighted ? colors.accent : colors.navy,
          ...tabularNums,
        }}
      >
        {clamped}%
      </Text>

      <View style={{ width: PILLAR_W, height: PILLAR_H }}>
        <Svg width={PILLAR_W} height={PILLAR_H} viewBox={`0 0 ${PILLAR_W} ${PILLAR_H}`}>
          <Defs>
            <ClipPath id={clipId}>
              <Path d={bevelPath} />
            </ClipPath>
          </Defs>
          <Path d={bevelPath} fill={colors.surfaceSubtle} />
          <Rect
            x={0}
            y={fillY}
            width={PILLAR_W}
            height={fillHeight}
            fill={highlighted ? colors.accent : colors.navy}
            fillOpacity={highlighted ? 1 : 0.28}
            clipPath={`url(#${clipId})`}
          />
          <Path d={bevelPath} fill="none" stroke={highlighted ? colors.accent : colors.borderStrong} strokeWidth={1} />
        </Svg>
      </View>

      <Text
        numberOfLines={1}
        style={{
          maxWidth: 78,
          fontFamily: fontFamilies.sansMedium,
          fontSize: 12,
          lineHeight: 16,
          color: colors.ink,
          textAlign: 'center',
        }}
      >
        {name}
      </Text>

      <Text
        style={{
          fontFamily: fontFamilies.mono,
          fontSize: 12,
          lineHeight: 16,
          color: colors.inkMuted,
          ...tabularNums,
        }}
      >
        {implemented}/{total}
      </Text>
    </Pressable>
  );
}
