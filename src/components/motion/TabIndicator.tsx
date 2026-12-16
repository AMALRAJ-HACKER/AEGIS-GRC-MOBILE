import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { Easing, useAnimatedStyle, useSharedValue, withSpring, withTiming } from 'react-native-reanimated';
import { colors, fontFamilies, motion, radius, spacing, touchTarget } from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';
import { hapticLight } from '@/lib/haptics';

export type TabItem = {
  key: string;
  label: string;
  count?: number;
};

type Measurement = { x: number; width: number };

const EASE_OUT = Easing.bezier(motion.easing.out[0], motion.easing.out[1], motion.easing.out[2], motion.easing.out[3]);

/**
 * Shared sliding & resizing TabIndicator primitive.
 * Works both for scrollable / full-width segmented controls and bottom tab bars.
 */
export function SlidingIndicatorTrack({
  activeIndex,
  measurements,
  height = 3,
  top = false,
  color = colors.accent,
  radiusPx = 2,
  insetY = 0,
  style,
}: {
  activeIndex: number;
  measurements: Record<number, Measurement>;
  height?: number | 'fill';
  top?: boolean;
  color?: string;
  radiusPx?: number;
  insetY?: number;
  style?: StyleProp<ViewStyle>;
}) {
  const reduced = useReducedMotion();
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const initialized = useRef(false);

  useEffect(() => {
    const m = measurements[activeIndex];
    if (!m || m.width <= 0) return;
    if (!initialized.current || reduced) {
      initialized.current = true;
      x.value = m.x;
      w.value = m.width;
      return;
    }
    x.value = withSpring(m.x, motion.spring);
    w.value = withTiming(m.width, { duration: motion.durations.base, easing: EASE_OUT });
  }, [activeIndex, measurements, reduced, x, w]);

  const animStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: x.value }],
    width: w.value,
  }));

  const posStyle: ViewStyle =
    height === 'fill'
      ? { top: insetY, bottom: insetY }
      : top
        ? { top: 0, height }
        : { bottom: 0, height };

  return (
    <Animated.View
      pointerEvents="none"
      style={[
        {
          position: 'absolute',
          left: 0,
          backgroundColor: color,
          borderRadius: radiusPx,
        },
        posStyle,
        animStyle,
        style,
      ]}
    />
  );
}

/**
 * Segmented control powered by a single shared sliding TabIndicator.
 */
export function TabIndicator({
  items,
  activeKey,
  onChange,
  scrollable = true,
  variant = 'pill',
  style,
}: {
  items: readonly TabItem[];
  activeKey: string;
  onChange: (key: string) => void;
  scrollable?: boolean;
  variant?: 'pill' | 'underline';
  style?: StyleProp<ViewStyle>;
}) {
  const [measurements, setMeasurements] = useState<Record<number, Measurement>>({});
  const activeIndex = Math.max(
    0,
    items.findIndex((t) => t.key === activeKey),
  );

  const onTabLayout = (idx: number) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    setMeasurements((prev) => {
      const cur = prev[idx];
      if (cur && Math.abs(cur.x - x) < 0.5 && Math.abs(cur.width - width) < 0.5) return prev;
      return { ...prev, [idx]: { x, width } };
    });
  };

  const track = (
    <View
      style={[
        variant === 'pill'
          ? {
              flexDirection: 'row',
              alignItems: 'center',
              backgroundColor: colors.surfaceSubtle,
              borderRadius: radius.control,
              borderWidth: 1,
              borderColor: colors.line,
              padding: 3,
              position: 'relative',
            }
          : {
              flexDirection: 'row',
              alignItems: 'center',
              borderBottomWidth: 1,
              borderBottomColor: colors.line,
              position: 'relative',
            },
        !scrollable ? { width: '100%' } : null,
      ]}
    >
      <SlidingIndicatorTrack
        activeIndex={activeIndex}
        measurements={measurements}
        height={variant === 'pill' ? 'fill' : 2.5}
        insetY={variant === 'pill' ? 3 : 0}
        color={variant === 'pill' ? colors.surface : colors.accent}
        radiusPx={variant === 'pill' ? radius.sm + 2 : 2}
        style={
          variant === 'pill'
            ? {
                borderWidth: 1,
                borderColor: colors.line,
              }
            : undefined
        }
      />
      {items.map((item, idx) => {
        const active = item.key === activeKey;
        return (
          <Pressable
            key={item.key}
            onLayout={onTabLayout(idx)}
            onPress={() => {
              if (!active) hapticLight();
              onChange(item.key);
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            style={{
              minHeight: touchTarget.minSize,
              paddingHorizontal: spacing.md,
              flex: scrollable ? undefined : 1,
              alignItems: 'center',
              justifyContent: 'center',
              flexDirection: 'row',
              gap: spacing.xs,
              zIndex: 1,
            }}
          >
            <Text
              numberOfLines={1}
              style={{
                fontFamily: active ? fontFamilies.sansSemiBold : fontFamilies.sansMedium,
                fontSize: 13,
                lineHeight: 18,
                color: active ? (variant === 'underline' ? colors.accent : colors.navy) : colors.inkSecondary,
              }}
            >
              {item.label}
            </Text>
            {typeof item.count === 'number' ? (
              <Text
                style={{
                  fontFamily: fontFamilies.monoMedium,
                  fontSize: 12,
                  color: active ? colors.accent : colors.inkMuted,
                }}
              >
                {item.count}
              </Text>
            ) : null}
          </Pressable>
        );
      })}
    </View>
  );

  if (!scrollable) return <View style={style}>{track}</View>;

  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      style={style}
      contentContainerStyle={{ paddingVertical: 2 }}
    >
      {track}
    </ScrollView>
  );
}
