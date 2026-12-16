import { Pressable, Text, View } from 'react-native';
import { useRouter } from 'expo-router';
import { Compass } from 'lucide-react-native';
import { Button } from '@/components/ui/Button';
import { Screen } from '@/components/ui/Screen';
import { colors, fontFamilies, spacing, touchTarget, typography } from '@/lib/design-tokens';

export default function NotFound() {
  const r = useRouter();
  return (
    <Screen maxWidth={480} style={{ justifyContent: 'center', alignItems: 'center', gap: spacing.md }}>
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: 16,
          backgroundColor: colors.navyLight,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Compass size={32} strokeWidth={1.75} color={colors.navy} />
      </View>
      <Text style={{ ...typography.h1, color: colors.navy, textAlign: 'center' }}>Page not found</Text>
      <Text style={{ ...typography.bodyMedium, color: colors.inkSecondary, textAlign: 'center' }}>
        This route does not exist or has been moved.
      </Text>
      <Button title="Go to Dashboard" onPress={() => r.replace('/(tabs)')} />
      <Pressable
        onPress={() => r.replace('/(tabs)')}
        style={{ minHeight: touchTarget.minSize, justifyContent: 'center', paddingHorizontal: spacing.md }}
      >
        <Text style={{ fontFamily: fontFamilies.sansSemiBold, fontSize: 14, color: colors.accent }}>
          Back to safety
        </Text>
      </Pressable>
    </Screen>
  );
}
