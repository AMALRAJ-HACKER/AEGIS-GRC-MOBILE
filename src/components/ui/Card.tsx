import { View, ViewStyle } from 'react-native';
import { elevation, radius, spacing } from '@/lib/design-tokens';
import { useTheme } from '@/theme/ThemeProvider';

export function Card({ children, style }: { children: any; style?: ViewStyle }) {
  const { colors } = useTheme();
  return (
    <View
      style={[
        {
          backgroundColor: colors.surface,
          borderRadius: radius.card,
          padding: spacing.lg,
          borderWidth: 1,
          borderColor: colors.border,
          ...elevation.card,
        },
        style,
      ]}
    >
      {children}
    </View>
  );
}
