import { View, Text } from 'react-native';
import { colors as tokens, fontFamilies, radius, spacing } from '@/lib/design-tokens';

export function Badge({
  label,
  tone = 'default',
}: {
  label: string;
  tone?: 'success' | 'warning' | 'critical' | 'info' | 'default';
}) {
  const map = {
    success: { bg: tokens.emeraldLight, fg: tokens.emerald },
    warning: { bg: tokens.amberLight, fg: tokens.amberText },
    critical: { bg: tokens.crimsonLight, fg: tokens.crimson },
    info: { bg: tokens.accentLight, fg: tokens.accentDark },
    default: { bg: tokens.surfaceSubtle, fg: tokens.inkSecondary },
  } as const;
  const c = map[tone] || map.default;
  return (
    <View
      style={{
        backgroundColor: c.bg,
        paddingHorizontal: spacing.sm,
        paddingVertical: spacing.xs,
        borderRadius: radius.sm,
      }}
    >
      <Text
        style={{
          color: c.fg,
          fontFamily: fontFamilies.monoMedium,
          fontSize: 12,
          lineHeight: 16,
        }}
      >
        {label.toUpperCase()}
      </Text>
    </View>
  );
}
