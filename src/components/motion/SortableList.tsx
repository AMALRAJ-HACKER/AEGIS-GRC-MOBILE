import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { FadeIn, FadeOut, LinearTransition } from 'react-native-reanimated';
import { motion } from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';

export type SortableListProps<T> = {
  items: readonly T[];
  keyExtractor: (item: T, index: number) => string;
  renderItem: (item: T, index: number) => ReactNode;
  style?: StyleProp<ViewStyle>;
  gap?: number;
};

/**
 * Reordering/filtering container using Reanimated layout transitions.
 * Caps per-row stagger at 20ms (300ms total cap) and disables heavy layout motion above 100 rows.
 */
export function SortableList<T>({
  items,
  keyExtractor,
  renderItem,
  style,
  gap = 10,
}: SortableListProps<T>) {
  const reduced = useReducedMotion();
  const animateRows = !reduced && items.length <= motion.maxAnimatedListRows;
  const layoutAnim = animateRows ? LinearTransition.duration(motion.durations.base) : undefined;

  return (
    <View style={[{ gap }, style]}>
      {items.map((item, index) => {
        const delay = animateRows
          ? Math.min(index * motion.listStaggerMs, motion.listStaggerCapMs)
          : 0;
        const entering = reduced
          ? undefined
          : FadeIn.duration(animateRows ? motion.durations.base : motion.durations.reducedFade).delay(delay);
        const exiting = reduced
          ? undefined
          : FadeOut.duration(motion.durations.fast);

        return (
          <Animated.View
            key={keyExtractor(item, index)}
            layout={layoutAnim}
            entering={entering}
            exiting={exiting}
          >
            {renderItem(item, index)}
          </Animated.View>
        );
      })}
    </View>
  );
}
