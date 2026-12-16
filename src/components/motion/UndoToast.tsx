import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import Animated, {
  Easing,
  FadeIn,
  FadeOut,
  SlideInDown,
  SlideOutDown,
  useAnimatedStyle,
  useSharedValue,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { RotateCcw } from 'lucide-react-native';
import {
  colors,
  elevation,
  fontFamilies,
  motion,
  radius,
  spacing,
  tabularNums,
  touchTarget,
} from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import type { PendingUndoItem } from '@/components/motion/useUndoableAction';

/**
 * Floating UndoToast with live countdown bar and Undo button.
 */
export function UndoToast<T>({
  toast,
  onUndo,
  bottomOffset = 84,
}: {
  toast: PendingUndoItem<T> | null;
  onUndo: (id: string) => void;
  bottomOffset?: number;
}) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const progress = useSharedValue(1);
  const [secondsLeft, setSecondsLeft] = useState(Math.ceil(motion.durations.undoWindow / 1000));

  useEffect(() => {
    if (!toast) return;
    const remaining = Math.max(0, toast.expiresAt - Date.now());
    setSecondsLeft(Math.max(1, Math.ceil(remaining / 1000)));
    progress.value = 1;
    progress.value = withTiming(0, {
      duration: remaining,
      easing: Easing.linear,
    });

    const interval = setInterval(() => {
      const rem = Math.max(0, toast.expiresAt - Date.now());
      setSecondsLeft(Math.max(0, Math.ceil(rem / 1000)));
    }, 250);

    return () => clearInterval(interval);
  }, [toast, progress]);

  const barStyle = useAnimatedStyle(() => ({
    transform: [{ scaleX: progress.value }],
  }));

  if (!toast) return null;

  return (
    <Animated.View
      entering={reduced ? FadeIn.duration(motion.durations.reducedFade) : SlideInDown.duration(motion.durations.base)}
      exiting={reduced ? FadeOut.duration(motion.durations.reducedFade) : SlideOutDown.duration(motion.durations.fast)}
      accessibilityLiveRegion="polite"
      style={{
        position: 'absolute',
        left: spacing.lg,
        right: spacing.lg,
        bottom: insets.bottom + bottomOffset,
        backgroundColor: colors.navy,
        borderRadius: radius.card,
        overflow: 'hidden',
        zIndex: 60,
        ...elevation.sheet,
      }}
    >
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
          paddingHorizontal: spacing.lg,
          paddingVertical: spacing.md,
          gap: spacing.md,
        }}
      >
        <View style={{ flex: 1 }}>
          <Text
            numberOfLines={2}
            style={{
              fontFamily: fontFamilies.sansMedium,
              fontSize: 14,
              lineHeight: 19,
              color: colors.white,
            }}
          >
            {toast.label}
          </Text>
          <Text
            style={{
              fontFamily: fontFamilies.mono,
              fontSize: 12,
              lineHeight: 16,
              color: colors.navyLight,
              marginTop: 2,
              ...tabularNums,
            }}
          >
            Committing in {secondsLeft}s
          </Text>
        </View>

        <Pressable
          onPress={() => onUndo(toast.id)}
          accessibilityRole="button"
          accessibilityLabel={`Undo ${toast.label}`}
          style={({ pressed }) => ({
            minHeight: touchTarget.minSize,
            paddingHorizontal: spacing.md,
            borderRadius: radius.control,
            backgroundColor: pressed ? colors.accentDark : colors.accent,
            flexDirection: 'row',
            alignItems: 'center',
            gap: spacing.xs,
          })}
        >
          <RotateCcw size={15} strokeWidth={1.75} color={colors.white} />
          <Text
            style={{
              fontFamily: fontFamilies.sansSemiBold,
              fontSize: 13,
              color: colors.white,
            }}
          >
            Undo
          </Text>
        </Pressable>
      </View>

      <View style={{ height: 3, backgroundColor: colors.navyDark }}>
        <Animated.View
          style={[
            {
              height: 3,
              width: '100%',
              backgroundColor: colors.accent,
              transformOrigin: 'left',
            },
            barStyle,
          ]}
        />
      </View>
    </Animated.View>
  );
}
