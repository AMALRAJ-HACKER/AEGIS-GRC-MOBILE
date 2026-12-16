import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, { FadeIn as RNFadeIn } from 'react-native-reanimated';
import { motion } from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';

export function FadeIn({
  children,
  style,
  delay = 0,
  duration = motion.durations.base,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  delay?: number;
  distance?: number;
  duration?: number;
}) {
  const reduced = useReducedMotion();
  const effectiveDuration = reduced ? motion.durations.reducedFade : Math.min(duration, 400);

  return (
    <Animated.View
      entering={RNFadeIn.duration(effectiveDuration).delay(reduced ? 0 : Math.min(delay, motion.listStaggerCapMs))}
      style={style}
    >
      {children}
    </Animated.View>
  );
}
