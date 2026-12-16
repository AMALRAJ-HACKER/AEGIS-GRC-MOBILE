import { useEffect, useState } from 'react';
import { Pressable, Text, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  Easing,
  LinearTransition,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import type { LucideIcon } from 'lucide-react-native';
import { colors, fontFamilies, motion, radius, spacing, touchTarget } from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { hapticLight } from '@/lib/haptics';

const EASE_OUT = Easing.bezier(motion.easing.out[0], motion.easing.out[1], motion.easing.out[2], motion.easing.out[3]);

export type ExpandingActionButtonProps = {
  icon: LucideIcon;
  label: string;
  onPress: () => void;
  /** Primary mobile actions show labels by default; secondary toolbar actions reveal label on press-and-hold or when promoted. */
  isPrimary?: boolean;
  variant?: 'accent' | 'secondary' | 'navy';
  disabled?: boolean;
  style?: StyleProp<ViewStyle>;
};

export function ExpandingActionButton({
  icon: Icon,
  label,
  onPress,
  isPrimary = true,
  variant = isPrimary ? 'accent' : 'secondary',
  disabled = false,
  style,
}: ExpandingActionButtonProps) {
  const reduced = useReducedMotion();
  const [peekLabel, setPeekLabel] = useState(false);
  const scale = useSharedValue(1);
  const showLabel = isPrimary || peekLabel;

  useEffect(() => {
    if (!peekLabel) return;
    const t = setTimeout(() => setPeekLabel(false), 1800);
    return () => clearTimeout(t);
  }, [peekLabel]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
  }));

  const palette = {
    accent: { bg: colors.accent, fg: colors.white, border: colors.accent },
    navy: { bg: colors.navy, fg: colors.white, border: colors.navy },
    secondary: { bg: colors.surface, fg: colors.navy, border: colors.line },
  }[variant];

  return (
    <Animated.View
      layout={reduced ? undefined : LinearTransition.duration(motion.durations.base)}
      style={[animStyle, style]}
    >
      <Pressable
        disabled={disabled}
        onPress={() => {
          hapticLight();
          onPress();
        }}
        onLongPress={() => {
          if (!isPrimary) {
            hapticLight();
            setPeekLabel(true);
          }
        }}
        onPressIn={() => {
          if (!disabled && !reduced) {
            scale.value = withTiming(motion.pressScale, { duration: motion.durations.instant, easing: EASE_OUT });
          }
        }}
        onPressOut={() => {
          if (!reduced) {
            scale.value = withSpring(1, motion.spring);
          } else {
            scale.value = 1;
          }
        }}
        accessibilityRole="button"
        accessibilityLabel={label}
        accessibilityState={{ disabled }}
        style={{
          minWidth: touchTarget.minSize,
          minHeight: touchTarget.minSize,
          paddingHorizontal: showLabel ? spacing.md : spacing.sm,
          borderRadius: radius.control,
          backgroundColor: palette.bg,
          borderWidth: 1,
          borderColor: palette.border,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: showLabel ? spacing.sm : 0,
          opacity: disabled ? 0.45 : 1,
        }}
      >
        <Icon size={18} strokeWidth={1.75} color={palette.fg} />
        {showLabel ? (
          <Text
            numberOfLines={1}
            style={{
              fontFamily: fontFamilies.sansSemiBold,
              fontSize: 14,
              lineHeight: 18,
              color: palette.fg,
            }}
          >
            {label}
          </Text>
        ) : null}
      </Pressable>
    </Animated.View>
  );
}
