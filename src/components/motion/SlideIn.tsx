import type { ReactNode } from 'react';
import type { StyleProp, ViewStyle } from 'react-native';
import { SlideDirection } from '@/components/motion/SlideDirection';

export function SlideIn({
  children,
  style,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  distance?: number;
  duration?: number;
}) {
  return (
    <SlideDirection direction="push" style={[{ flex: 1 }, style]}>
      {children}
    </SlideDirection>
  );
}
