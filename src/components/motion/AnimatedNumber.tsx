import { useEffect, useRef, useState } from 'react';
import { Text, type StyleProp, type TextStyle } from 'react-native';
import { Easing, runOnJS, useAnimatedReaction, useSharedValue, withTiming } from 'react-native-reanimated';
import { motion, tabularNums } from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';

const EASE_OUT = Easing.bezier(motion.easing.out[0], motion.easing.out[1], motion.easing.out[2], motion.easing.out[3]);

export type AnimatedNumberProps = {
  value: number;
  decimals?: number;
  prefix?: string;
  suffix?: string;
  /** Play initial count-up from 0 once on first mount (used for Dashboard hero score only). */
  animateOnMount?: boolean;
  style?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
};

/**
 * Tweens smoothly from the previous rendered number to the next value
 * on UI thread without resetting to zero. Uses tabular numerals.
 */
export function AnimatedNumber({
  value,
  decimals = 0,
  prefix = '',
  suffix = '',
  animateOnMount = false,
  style,
  accessibilityLabel,
}: AnimatedNumberProps) {
  const reduced = useReducedMotion();
  const target = Number.isFinite(value) ? value : 0;
  const startValue = animateOnMount && !reduced ? 0 : target;

  const progress = useSharedValue(startValue);
  const [displayed, setDisplayed] = useState<number>(startValue);
  const hasMountedRef = useRef(false);

  useAnimatedReaction(
    () => (decimals === 0 ? Math.round(progress.value) : Math.round(progress.value * Math.pow(10, decimals)) / Math.pow(10, decimals)),
    (next, prev) => {
      if (next !== prev) {
        runOnJS(setDisplayed)(next);
      }
    },
    [decimals],
  );

  useEffect(() => {
    if (reduced) {
      progress.value = target;
      setDisplayed(target);
      hasMountedRef.current = true;
      return;
    }

    if (!hasMountedRef.current) {
      hasMountedRef.current = true;
      if (animateOnMount) {
        progress.value = 0;
        progress.value = withTiming(target, {
          duration: motion.durations.hero,
          easing: EASE_OUT,
        });
      } else {
        progress.value = target;
        setDisplayed(target);
      }
      return;
    }

    progress.value = withTiming(target, {
      duration: motion.durations.base,
      easing: EASE_OUT,
    });
  }, [target, animateOnMount, reduced, progress]);

  const formatted = displayed.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  const finalFormatted = target.toLocaleString(undefined, {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  });

  return (
    <Text
      accessibilityLiveRegion="polite"
      accessibilityLabel={accessibilityLabel ?? `${prefix}${finalFormatted}${suffix}`}
      style={[tabularNums, style]}
    >
      {prefix}
      {formatted}
      {suffix}
    </Text>
  );
}
