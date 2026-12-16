import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { AegisMark } from '@/components/brand/AegisMark';
import { colors, fontFamilies, spacing, touchTarget } from '@/lib/design-tokens';

/**
 * Safe, non-overlapping brand header for public auth screens.
 * Lives in normal scroll flow below the top safe-area inset so it stays
 * completely visible across all screen sizes and always routes to /welcome.
 */
export function AuthBrandHeader({
  maxWidth = 440,
  onPress,
}: {
  maxWidth?: number;
  onPress?: () => void;
}) {
  const router = useRouter();

  const handlePress = () => {
    if (onPress) {
      onPress();
      return;
    }
    router.replace('/welcome');
  };

  return (
    <View style={{ width: '100%', maxWidth, alignSelf: 'center', marginBottom: spacing.sm }}>
      <Pressable
        onPress={handlePress}
        accessibilityRole="button"
        accessibilityLabel="AEGIS GRC overview"
        accessibilityHint="Opens the AEGIS GRC marketing page"
        hitSlop={10}
        style={({ pressed }) => ({
          alignSelf: 'flex-start',
          minHeight: touchTarget.minSize,
          paddingVertical: spacing.xs,
          paddingRight: spacing.sm,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.sm,
          opacity: pressed ? 0.72 : 1,
        })}
      >
        <AegisMark size={28} color={colors.navy} />
        <Text
          numberOfLines={1}
          style={{
            fontFamily: fontFamilies.displaySemiBold,
            fontSize: 18,
            lineHeight: 24,
            color: colors.navy,
            flexShrink: 0,
          }}
        >
          AEGIS GRC
        </Text>
      </Pressable>
    </View>
  );
}
