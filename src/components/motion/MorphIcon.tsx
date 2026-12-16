import { useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import type { LucideIcon } from 'lucide-react-native';
import { colors, motion, radius } from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';

const EASE_OUT = Easing.bezier(motion.easing.out[0], motion.easing.out[1], motion.easing.out[2], motion.easing.out[3]);

export type MorphIconProps = {
  active: boolean;
  /** Primary Lucide icon (used alone for rotation morphs such as chevron, or as off-state). */
  icon: LucideIcon;
  /** Optional secondary Lucide icon for cross-morph transitions (menu/close, plus/check, eye/eye-off, copy/copied). */
  activeIcon?: LucideIcon;
  /** Degrees to rotate when `active` is true (default 0 when activeIcon is given, or e.g. 180 for chevron). */
  rotateDeg?: number;
  size?: number;
  color?: string;
  activeColor?: string;
  strokeWidth?: number;
  /** Show unread dot badge (for Bell icon state). */
  badgeDot?: boolean;
};

/**
 * Smooth icon state transition (rotation + cross-scale/opacity morph) at 160ms.
 * Always renders one icon family (lucide-react-native) at uniform stroke weight.
 */
export function MorphIcon({
  active,
  icon: OffIcon,
  activeIcon: OnIcon,
  rotateDeg = 0,
  size = 20,
  color = colors.navy,
  activeColor,
  strokeWidth = 1.75,
  badgeDot = false,
}: MorphIconProps) {
  const reduced = useReducedMotion();
  const progress = useSharedValue(active ? 1 : 0);

  useEffect(() => {
    const duration = reduced ? motion.durations.reducedFade : motion.durations.fast;
    progress.value = withTiming(active ? 1 : 0, { duration, easing: EASE_OUT });
  }, [active, reduced, progress]);

  const singleStyle = useAnimatedStyle(() => ({
    transform: [{ rotate: `${progress.value * rotateDeg}deg` }],
  }));

  const offStyle = useAnimatedStyle(() => ({
    opacity: 1 - progress.value,
    transform: [
      { scale: reduced ? 1 : 1 - 0.18 * progress.value },
      { rotate: `${progress.value * (rotateDeg || 45)}deg` },
    ],
  }));

  const onStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [
      { scale: reduced ? 1 : 0.82 + 0.18 * progress.value },
      { rotate: `${(progress.value - 1) * (rotateDeg || 45)}deg` },
    ],
  }));

  const dotStyle = useAnimatedStyle(() => ({
    opacity: progress.value,
    transform: [{ scale: reduced ? 1 : 0.6 + 0.4 * progress.value }],
  }));

  const resolvedActiveColor = activeColor ?? color;

  return (
    <View style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {OnIcon ? (
        <>
          <Animated.View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }, offStyle]}>
            <OffIcon size={size} strokeWidth={strokeWidth} color={color} />
          </Animated.View>
          <Animated.View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }, onStyle]}>
            <OnIcon size={size} strokeWidth={strokeWidth} color={resolvedActiveColor} />
          </Animated.View>
        </>
      ) : (
        <Animated.View style={singleStyle}>
          <OffIcon size={size} strokeWidth={strokeWidth} color={active ? resolvedActiveColor : color} />
        </Animated.View>
      )}

      {badgeDot ? (
        <Animated.View
          pointerEvents="none"
          style={[
            {
              position: 'absolute',
              top: -2,
              right: -2,
              width: 9,
              height: 9,
              borderRadius: radius.full,
              backgroundColor: colors.crimson,
              borderWidth: 1.5,
              borderColor: colors.surface,
            },
            dotStyle,
          ]}
        />
      ) : null}
    </View>
  );
}
