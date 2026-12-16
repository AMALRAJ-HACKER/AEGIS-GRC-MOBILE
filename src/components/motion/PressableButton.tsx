import { useEffect } from 'react';
import type { ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type TextStyle,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import {
  colors,
  fontFamilies,
  motion,
  radius,
  spacing,
  touchTarget,
} from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { hapticLight } from '@/lib/haptics';

export type PressableButtonVariant = 'primary' | 'navy' | 'secondary' | 'ghost' | 'danger';
export type PressableButtonSize = 'sm' | 'md' | 'lg';

export type PressableButtonProps = {
  title?: string;
  children?: ReactNode;
  icon?: ReactNode;
  onPress?: () => void;
  onLongPress?: () => void;
  variant?: PressableButtonVariant;
  size?: PressableButtonSize;
  loading?: boolean;
  disabled?: boolean;
  haptic?: boolean;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  accessibilityLabel?: string;
  accessibilityHint?: string;
};

const EASE_OUT = Easing.bezier(motion.easing.out[0], motion.easing.out[1], motion.easing.out[2], motion.easing.out[3]);

export function PressableButton({
  title,
  children,
  icon,
  onPress,
  onLongPress,
  variant = 'primary',
  size = 'md',
  loading = false,
  disabled = false,
  haptic = true,
  style,
  textStyle,
  accessibilityLabel,
  accessibilityHint,
}: PressableButtonProps) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(1);
  const labelOpacity = useSharedValue(loading ? 0 : 1);
  const spinnerOpacity = useSharedValue(loading ? 1 : 0);

  useEffect(() => {
    labelOpacity.value = reduced
      ? loading
        ? 0
        : 1
      : withTiming(loading ? 0 : 1, { duration: motion.durations.fast, easing: EASE_OUT });
    spinnerOpacity.value = reduced
      ? loading
        ? 1
        : 0
      : withTiming(loading ? 1 : 0, { duration: motion.durations.fast, easing: EASE_OUT });
  }, [loading, reduced, labelOpacity, spinnerOpacity]);

  const animatedContainer = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));
  const animatedLabel = useAnimatedStyle(() => ({
    opacity: labelOpacity.value,
  }));
  const animatedSpinner = useAnimatedStyle(() => ({
    opacity: spinnerOpacity.value,
  }));

  const interactive = !disabled && !loading;

  const paletteMap: Record<PressableButtonVariant, { bg: string; fg: string; border: string; borderWidth: number }> = {
    primary: { bg: colors.accent, fg: colors.white, border: colors.accent, borderWidth: 1 },
    navy: { bg: colors.navy, fg: colors.white, border: colors.navy, borderWidth: 1 },
    secondary: { bg: colors.surface, fg: colors.navy, border: colors.border, borderWidth: 1 },
    ghost: { bg: 'transparent', fg: colors.navy, border: 'transparent', borderWidth: 0 },
    danger: { bg: colors.crimson, fg: colors.white, border: colors.crimson, borderWidth: 1 },
  };
  const v = paletteMap[variant];

  const handlePressIn = () => {
    if (!interactive) return;
    if (haptic) hapticLight();
    if (!reduced) {
      scale.value = withTiming(motion.pressScale, {
        duration: motion.durations.instant,
        easing: EASE_OUT,
      });
    }
  };

  const handlePressOut = () => {
    if (!reduced) {
      scale.value = withSpring(1, motion.spring);
    } else {
      scale.value = 1;
    }
  };

  const content = (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm }}>
      {icon}
      {children ? (
        children
      ) : (
        <Text
          numberOfLines={1}
          style={[
            {
              fontFamily: fontFamilies.sansSemiBold,
              fontSize: 14,
              lineHeight: 20,
              color: v.fg,
            },
            textStyle,
          ]}
        >
          {title}
        </Text>
      )}
    </View>
  );

  return (
    <Animated.View style={animatedContainer}>
      <Pressable
        disabled={!interactive}
        onPress={onPress}
        onLongPress={onLongPress}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel ?? title}
        accessibilityHint={accessibilityHint}
        accessibilityState={{ disabled: !interactive, busy: loading }}
        style={({ pressed }) => [
          {
            minHeight: touchTarget.minSize,
            paddingHorizontal: size === 'sm' ? spacing.md : spacing.lg,
            paddingVertical: size === 'sm' ? spacing.xs : spacing.sm,
            borderRadius: radius.control,
            backgroundColor: v.bg,
            borderWidth: v.borderWidth,
            borderColor: v.border,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: disabled ? 0.45 : pressed && reduced ? 0.8 : 1,
          },
          style,
        ]}
      >
        <View style={{ alignItems: 'center', justifyContent: 'center' }}>
          {/* Hidden footprint preserves exact button width during loading crossfade */}
          <View style={{ opacity: 0 }} pointerEvents="none">
            {content}
          </View>
          <Animated.View style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }, animatedLabel]}>
            {content}
          </Animated.View>
          <Animated.View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center' }, animatedSpinner]}
          >
            <ActivityIndicator size="small" color={v.fg} />
          </Animated.View>
        </View>
      </Pressable>
    </Animated.View>
  );
}
