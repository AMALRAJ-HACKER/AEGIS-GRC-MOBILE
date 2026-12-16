import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  withTiming,
  type EntryAnimationsValues,
  type ExitAnimationsValues,
} from 'react-native-reanimated';
import { motion } from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';

export type SlideDirectionKind = 'push' | 'pop' | 'tabLeft' | 'tabRight' | 'sheet';

const EASE_OUT = Easing.bezier(motion.easing.out[0], motion.easing.out[1], motion.easing.out[2], motion.easing.out[3]);
const EASE_IN_OUT = Easing.bezier(motion.easing.inOut[0], motion.easing.inOut[1], motion.easing.inOut[2], motion.easing.inOut[3]);

function buildDirectionalEnter(dx: number, dy: number, duration: number) {
  return (_values: EntryAnimationsValues) => {
    'worklet';
    return {
      initialValues: { opacity: 0, transform: [{ translateX: dx }, { translateY: dy }] },
      animations: {
        opacity: withTiming(1, { duration, easing: EASE_OUT }),
        transform: [
          { translateX: withTiming(0, { duration, easing: EASE_OUT }) },
          { translateY: withTiming(0, { duration, easing: EASE_OUT }) },
        ],
      },
    };
  };
}

function buildDirectionalExit(dx: number, dy: number, duration: number) {
  return (_values: ExitAnimationsValues) => {
    'worklet';
    return {
      initialValues: { opacity: 1, transform: [{ translateX: 0 }, { translateY: 0 }] },
      animations: {
        opacity: withTiming(0, { duration, easing: EASE_IN_OUT }),
        transform: [
          { translateX: withTiming(dx, { duration, easing: EASE_IN_OUT }) },
          { translateY: withTiming(dy, { duration, easing: EASE_IN_OUT }) },
        ],
      },
    };
  };
}

/**
 * Directional container encoding navigation relationship:
 * - push: enters from right (+24pt), exits to left (-24pt)
 * - pop: reverses (-24pt -> 0 -> +24pt)
 * - tabLeft / tabRight: shifts along tab strip order
 * - sheet: enters/exits vertically toward bottom (+24pt)
 */
export function SlideDirection({
  direction = 'push',
  children,
  style,
}: {
  direction?: SlideDirectionKind;
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();

  if (reduced) {
    return (
      <Animated.View
        entering={FadeIn.duration(motion.durations.reducedFade)}
        exiting={FadeOut.duration(motion.durations.reducedFade)}
        style={style}
      >
        {children}
      </Animated.View>
    );
  }

  const dist = motion.slideDistance;
  const duration =
    direction === 'tabLeft' || direction === 'tabRight' ? motion.durations.base : motion.durations.slow;

  const offsets: Record<SlideDirectionKind, { enterX: number; enterY: number; exitX: number; exitY: number }> = {
    push: { enterX: dist, enterY: 0, exitX: -dist, exitY: 0 },
    pop: { enterX: -dist, enterY: 0, exitX: dist, exitY: 0 },
    tabRight: { enterX: dist, enterY: 0, exitX: -dist, exitY: 0 },
    tabLeft: { enterX: -dist, enterY: 0, exitX: dist, exitY: 0 },
    sheet: { enterX: 0, enterY: dist, exitX: 0, exitY: dist },
  };
  const o = offsets[direction];

  return (
    <Animated.View
      entering={buildDirectionalEnter(o.enterX, o.enterY, duration)}
      exiting={buildDirectionalExit(o.exitX, o.exitY, Math.min(duration, motion.durations.base))}
      style={style}
    >
      {children}
    </Animated.View>
  );
}
