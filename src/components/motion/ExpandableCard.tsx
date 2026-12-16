import { useState, type ReactNode } from 'react';
import { Pressable, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { ChevronDown } from 'lucide-react-native';
import { colors, elevation, motion, radius, spacing, touchTarget } from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { MorphIcon } from '@/components/motion/MorphIcon';
import { hapticLight } from '@/lib/haptics';

export type ExpandableCardProps = {
  header: ReactNode;
  children: ReactNode;
  defaultExpanded?: boolean;
  expanded?: boolean;
  onToggle?: (next: boolean) => void;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
};

/**
 * In-place expandable card. Neighbours reflow via Reanimated layout transition,
 * preserving scroll position and returning smoothly on collapse.
 */
export function ExpandableCard({
  header,
  children,
  defaultExpanded = false,
  expanded: controlledExpanded,
  onToggle,
  style,
  accessibilityLabel,
}: ExpandableCardProps) {
  const reduced = useReducedMotion();
  const [internalExpanded, setInternalExpanded] = useState(defaultExpanded);
  const isControlled = controlledExpanded !== undefined;
  const open = isControlled ? controlledExpanded : internalExpanded;

  const toggle = () => {
    hapticLight();
    const next = !open;
    if (!isControlled) setInternalExpanded(next);
    onToggle?.(next);
  };

  const layoutAnim = reduced ? undefined : LinearTransition.duration(motion.durations.slow);
  const enteringAnim = reduced
    ? FadeIn.duration(motion.durations.reducedFade)
    : FadeIn.duration(motion.durations.base);
  const exitingAnim = reduced
    ? FadeOut.duration(motion.durations.reducedFade)
    : FadeOut.duration(motion.durations.fast);

  return (
    <Animated.View
      layout={layoutAnim}
      style={[
        {
          backgroundColor: colors.surface,
          borderRadius: radius.card,
          borderWidth: 1,
          borderColor: open ? colors.lineStrong : colors.line,
          overflow: 'hidden',
          ...elevation.card,
        },
        style,
      ]}
    >
      <Pressable
        onPress={toggle}
        accessibilityRole="button"
        accessibilityLabel={accessibilityLabel}
        accessibilityState={{ expanded: open }}
        style={({ pressed }) => ({
          minHeight: touchTarget.minSize,
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.md,
          backgroundColor: pressed ? colors.surfaceSubtle : colors.surface,
          flexDirection: 'row',
          alignItems: 'center',
          gap: spacing.md,
        })}
      >
        <View style={{ flex: 1 }}>{header}</View>
        <MorphIcon
          active={open}
          icon={ChevronDown}
          rotateDeg={180}
          size={18}
          color={open ? colors.accent : colors.inkMuted}
        />
      </Pressable>

      {open ? (
        <Animated.View
          entering={enteringAnim}
          exiting={exitingAnim}
          style={{
            borderTopWidth: 1,
            borderTopColor: colors.line,
            paddingHorizontal: spacing.lg,
            paddingVertical: spacing.md,
            backgroundColor: colors.canvas,
            gap: spacing.sm,
          }}
        >
          {children}
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}
