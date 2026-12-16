import type { ReactNode } from 'react';
import { View, type StyleProp, type ViewStyle } from 'react-native';
import { useResponsive } from '@/lib/responsive';
import { SlideDirection } from '@/components/motion/SlideDirection';
import { useWorkspaceMotion } from '@/components/motion/WorkspaceMotion';
import { colors } from '@/lib/design-tokens';

/**
 * Screen — safe-area aware solid-paper page container.
 * Uses Reanimated directional slide/fade inside the workspace; no blur or glow.
 */
export function Screen({
  children,
  style,
  background,
  maxWidth,
  safeTop = 6,
}: {
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
  background?: string;
  maxWidth?: number;
  safeTop?: number;
  loading?: boolean;
  aurora?: boolean;
}) {
  const { topInset, bottomInset, hPad, maxContent } = useResponsive();
  const workspaceMotion = useWorkspaceMotion();
  const cap = maxWidth ?? maxContent;
  const contentStyle: ViewStyle = {
    flex: 1,
    width: '100%',
    maxWidth: cap,
    alignSelf: cap ? 'center' : 'stretch',
    paddingTop: topInset + safeTop,
    paddingBottom: bottomInset + 8,
    paddingHorizontal: hPad,
  };

  return (
    <View style={{ flex: 1, backgroundColor: background ?? colors.canvas }}>
      {workspaceMotion ? (
        <SlideDirection direction="push" style={[contentStyle, style]}>
          {children}
        </SlideDirection>
      ) : (
        <View style={[contentStyle, style]}>{children}</View>
      )}
    </View>
  );
}
