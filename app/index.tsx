import { useEffect } from 'react';
import { Text, View } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';
import { useRouter } from 'expo-router';
import { AegisMark } from '@/components/brand/AegisMark';
import { colors, fontFamilies, motion, spacing } from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { supabase } from '@/lib/supabase';

const EASE_OUT = Easing.bezier(motion.easing.out[0], motion.easing.out[1], motion.easing.out[2], motion.easing.out[3]);

export default function Splash() {
  const router = useRouter();
  const reduced = useReducedMotion();
  const opacity = useSharedValue(reduced ? 1 : 0);

  useEffect(() => {
    if (!reduced) {
      opacity.value = withTiming(1, { duration: motion.durations.slow, easing: EASE_OUT });
    }
  }, [opacity, reduced]);

  useEffect(() => {
    let done = false;
    const go = (loggedIn: boolean) => {
      if (done) return;
      done = true;
      setTimeout(() => (loggedIn ? router.replace('/(tabs)') : router.replace('/welcome')), 700);
    };
    supabase.auth
      .getSession()
      .then(async ({ data }) => {
        if (!data.session) {
          go(false);
          return;
        }
        const { data: userRes, error: userErr } = await supabase.auth.getUser();
        const status = (userErr as { status?: number } | null)?.status;
        if (userErr && (status === 401 || status === 403 || /invalid|expired|jwt|not found/i.test(userErr.message))) {
          await supabase.auth.signOut({ scope: 'local' }).catch(() => {});
          go(false);
          return;
        }
        go(!!userRes.user || !userErr);
      })
      .catch(() => go(false));
  }, [router]);

  const fadeStyle = useAnimatedStyle(() => ({
    opacity: opacity.value,
  }));

  return (
    <View style={{ flex: 1, backgroundColor: colors.navy, alignItems: 'center', justifyContent: 'center', paddingHorizontal: spacing.xl }}>
      <Animated.View style={[{ alignItems: 'center', gap: spacing.md }, fadeStyle]}>
        <AegisMark size={52} color={colors.white} />
        <Text
          style={{
            fontFamily: fontFamilies.displaySemiBold,
            fontSize: 26,
            lineHeight: 32,
            color: colors.white,
            letterSpacing: 1.5,
          }}
        >
          AEGIS GRC
        </Text>
      </Animated.View>
    </View>
  );
}
