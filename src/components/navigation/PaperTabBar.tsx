import { useState } from 'react';
import { Pressable, Text, View, type LayoutChangeEvent } from 'react-native';
import { usePathname, useSegments } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  CheckSquare,
  Home,
  Layers,
  ShieldAlert,
  Sparkles,
  type LucideIcon,
} from 'lucide-react-native';
import { colors, fontFamilies, spacing, touchTarget } from '@/lib/design-tokens';
import { SlidingIndicatorTrack } from '@/components/motion/TabIndicator';
import { hapticLight } from '@/lib/haptics';

type TabRoute = { key: string; name: string };

type PaperTabBarProps = {
  state: { index: number; routes: TabRoute[] };
  descriptors: Record<string, { options: { title?: string; href?: any; tabBarItemStyle?: any } }>;
  navigation?: any;
  emitter?: any;
  navigateToTab?: (routeKey: string) => void;
  insets?: any;
};

const TAB_ICONS: Record<string, LucideIcon> = {
  index: Home,
  home: Home,
  frameworks: Layers,
  risks: ShieldAlert,
  tasks: CheckSquare,
  ai: Sparkles,
};

function resolveIcon(routeName: string): LucideIcon {
  const low = routeName.toLowerCase();
  if (low.includes('framework')) return TAB_ICONS.frameworks;
  if (low.includes('risk')) return TAB_ICONS.risks;
  if (low.includes('task')) return TAB_ICONS.tasks;
  if (low.includes('ai')) return TAB_ICONS.ai;
  return TAB_ICONS.home;
}

/**
 * Architectural solid paper bottom tab bar with sliding Archival Cerulean indicator.
 * Replaces GlassTabBar (zero BlurView, zero LinearGradient, min 44pt targets, >=12pt labels).
 */
export function PaperTabBar(props: PaperTabBarProps) {
  const safeAreaInsets = useSafeAreaInsets();
  const insets = props.insets || safeAreaInsets;
  const { state, descriptors, navigation, emitter, navigateToTab } = props;
  const [measurements, setMeasurements] = useState<Record<number, { x: number; width: number }>>({});

  const visibleRoutes = state.routes.filter((route) => {
    const opts = descriptors[route.key]?.options as any;
    return opts?.href !== null && opts?.tabBarItemStyle?.display !== 'none';
  });

  const pathname = (usePathname?.() || '').toLowerCase();
  const segments = (useSegments?.() || []) as string[];
  const currentRoute = state.routes[state.index];
  const currentRouteName = (currentRoute?.name || '').toLowerCase();
  const normalizedCurrent = currentRouteName.replace(/^\/+/, '').replace(/^\([^)]+\)\/+/, '');

  let activeIndex = visibleRoutes.findIndex((r) => {
    const normalizedTab = r.name.toLowerCase().replace(/^\/+/, '').replace(/^\([^)]+\)\/+/, '');
    return (
      normalizedCurrent === normalizedTab ||
      normalizedCurrent.startsWith(`${normalizedTab}/`) ||
      currentRouteName === r.name ||
      currentRouteName.startsWith(r.name)
    );
  });

  if (activeIndex === -1) {
    if (normalizedCurrent.includes('risk') || pathname.includes('/risks') || segments.some((s) => String(s).includes('risk'))) {
      activeIndex = visibleRoutes.findIndex((r) => r.name.toLowerCase().includes('risk'));
    } else if (normalizedCurrent.includes('task') || pathname.includes('/tasks') || segments.some((s) => String(s).includes('task'))) {
      activeIndex = visibleRoutes.findIndex((r) => r.name.toLowerCase().includes('task'));
    } else if (normalizedCurrent.includes('framework') || pathname.includes('/frameworks') || segments.some((s) => String(s).includes('framework'))) {
      activeIndex = visibleRoutes.findIndex((r) => r.name.toLowerCase().includes('framework'));
    } else if (normalizedCurrent.includes('ai') || pathname.includes('/ai') || segments.some((s) => String(s).includes('ai'))) {
      activeIndex = visibleRoutes.findIndex((r) => r.name.toLowerCase().includes('ai'));
    }
  }
  if (activeIndex === -1) activeIndex = 0;

  const onTabLayout = (idx: number) => (e: LayoutChangeEvent) => {
    const { x, width } = e.nativeEvent.layout;
    setMeasurements((prev) => {
      const cur = prev[idx];
      if (cur && Math.abs(cur.x - x) < 0.5 && Math.abs(cur.width - width) < 0.5) return prev;
      return { ...prev, [idx]: { x, width } };
    });
  };

  const handlePress = (route: TabRoute) => {
    hapticLight();
    const event = navigation?.emit
      ? navigation.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
      : emitter?.emit
        ? emitter.emit({ type: 'tabPress', target: route.key, canPreventDefault: true })
        : { defaultPrevented: false };
    if (event?.defaultPrevented) return;
    if (navigation && typeof navigation.navigate === 'function') {
      navigation.navigate(route.name);
    } else if (typeof navigateToTab === 'function') {
      navigateToTab(route.key);
    }
  };

  return (
    <View
      style={{
        backgroundColor: colors.surface,
        borderTopWidth: 1,
        borderTopColor: colors.line,
        paddingBottom: Math.max(insets.bottom ?? 0, spacing.sm),
        paddingTop: spacing.xs,
        paddingHorizontal: spacing.xs,
        flexDirection: 'row',
        alignItems: 'stretch',
        position: 'relative',
      }}
    >
      <SlidingIndicatorTrack
        activeIndex={activeIndex}
        measurements={measurements}
        height={2.5}
        top
        color={colors.accent}
        radiusPx={1}
      />

      {visibleRoutes.map((route, idx) => {
        const focused = idx === activeIndex;
        const label = descriptors[route.key]?.options?.title ?? route.name;
        const Icon = resolveIcon(route.name);

        return (
          <Pressable
            key={route.key}
            onLayout={onTabLayout(idx)}
            onPress={() => handlePress(route)}
            accessibilityRole="tab"
            accessibilityState={{ selected: focused }}
            accessibilityLabel={label}
            style={{
              flex: 1,
              minHeight: Math.max(touchTarget.minSize, 52),
              alignItems: 'center',
              justifyContent: 'center',
              gap: 3,
              paddingVertical: spacing.xs,
            }}
          >
            <Icon
              size={20}
              strokeWidth={1.75}
              color={focused ? colors.accent : colors.inkMuted}
            />
            <Text
              numberOfLines={1}
              style={{
                fontFamily: focused ? fontFamilies.sansSemiBold : fontFamilies.sansMedium,
                fontSize: 12,
                lineHeight: 16,
                color: focused ? colors.accent : colors.inkMuted,
              }}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}
