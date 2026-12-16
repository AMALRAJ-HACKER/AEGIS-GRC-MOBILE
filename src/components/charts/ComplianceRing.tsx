import { View, Text } from 'react-native';
import { colors, fontFamilies, spacing, tabularNums } from '@/lib/design-tokens';
import { AnimatedNumber } from '@/components/motion/AnimatedNumber';

const RING_SIZE = 84;
const RING_WIDTH = 5;

const getRingColor = (score: number) => {
  if (score >= 80) return colors.emerald;
  if (score >= 50) return colors.accent;
  if (score >= 30) return colors.amber;
  return colors.crimson;
};

export function ComplianceRing({ score }: { score: number }) {
  const safeScore = Math.max(0, Math.min(100, Math.round(score)));
  const ringColor = getRingColor(safeScore);

  return (
    <View
      style={{
        width: RING_SIZE,
        height: RING_SIZE,
        borderRadius: RING_SIZE / 2,
        borderWidth: RING_WIDTH,
        borderColor: colors.line,
        justifyContent: 'center',
        alignItems: 'center',
        backgroundColor: colors.surface,
      }}
    >
      <AnimatedNumber
        value={safeScore}
        suffix="%"
        style={{ fontFamily: fontFamilies.displaySemiBold, fontSize: 20, lineHeight: 24, color: colors.navy }}
      />
      <Text
        style={{
          fontFamily: fontFamilies.monoMedium,
          fontSize: 12,
          color: ringColor,
          marginTop: spacing.xxs,
          ...tabularNums,
        }}
      >
        SCORE
      </Text>
    </View>
  );
}
