import { View, type DimensionValue, type StyleProp, type ViewStyle } from 'react-native';
import { colors, elevation, radius, spacing } from '@/lib/design-tokens';

/**
 * Calm solid-paper placeholder shaped like the real content row or card.
 */
export function Skeleton({
  width = '100%',
  height = 16,
  borderRadius = radius.sm,
  style,
}: {
  width?: DimensionValue;
  height?: number;
  borderRadius?: number;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View
      accessible={false}
      style={[
        {
          width,
          height,
          borderRadius,
          backgroundColor: colors.surfaceSubtle,
        },
        style,
      ]}
    />
  );
}

export function DashboardSkeleton() {
  return (
    <View style={{ gap: spacing.lg }} accessibilityLabel="Loading dashboard">
      <View style={{ gap: spacing.sm }}>
        <Skeleton width={160} height={14} />
        <Skeleton width={220} height={32} />
        <Skeleton width={260} height={16} />
      </View>
      <View
        style={{
          backgroundColor: colors.surface,
          borderRadius: radius.hero,
          borderWidth: 1,
          borderColor: colors.line,
          padding: spacing.lg,
          gap: spacing.md,
          ...elevation.card,
        }}
      >
        <Skeleton width={120} height={14} />
        <Skeleton width={110} height={48} />
        <Skeleton width="82%" height={16} />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingTop: spacing.md }}>
          {[0, 1, 2, 3].map((i) => (
            <View key={i} style={{ alignItems: 'center', gap: spacing.xs }}>
              <Skeleton width={34} height={72} />
              <Skeleton width={56} height={12} />
            </View>
          ))}
        </View>
      </View>
      <Skeleton width="100%" height={168} borderRadius={radius.card} />
      <Skeleton width="100%" height={110} borderRadius={radius.card} />
    </View>
  );
}

export function ListSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <View style={{ gap: spacing.md }} accessibilityLabel="Loading list">
      {Array.from({ length: rows }).map((_, i) => (
        <View
          key={i}
          style={{
            backgroundColor: colors.surface,
            borderRadius: radius.card,
            borderWidth: 1,
            borderColor: colors.line,
            padding: spacing.lg,
            gap: spacing.sm,
          }}
        >
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md }}>
            <Skeleton width="68%" height={18} />
            <Skeleton width={64} height={22} />
          </View>
          <Skeleton width="42%" height={14} />
        </View>
      ))}
    </View>
  );
}
