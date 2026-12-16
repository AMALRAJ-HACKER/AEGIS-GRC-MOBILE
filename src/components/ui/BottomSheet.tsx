import { useEffect, type ReactNode } from 'react';
import {
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import Animated, {
  Easing,
  runOnJS,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { X } from 'lucide-react-native';
import {
  colors,
  elevation,
  fontFamilies,
  motion,
  radius,
  spacing,
  touchTarget,
} from '@/lib/design-tokens';
import { useReducedMotion } from '@/hooks/useReducedMotion';

const EASE_OUT = Easing.bezier(motion.easing.out[0], motion.easing.out[1], motion.easing.out[2], motion.easing.out[3]);

export type BottomSheetProps = {
  visible: boolean;
  onClose: () => void;
  title?: string;
  children: ReactNode;
};

/**
 * Physical bottom sheet with drag-to-dismiss gesture, spring settle,
 * backdrop fade, safe-area padding, and keyboard avoidance.
 */
export function BottomSheet({ visible, onClose, title, children }: BottomSheetProps) {
  const insets = useSafeAreaInsets();
  const reduced = useReducedMotion();
  const translateY = useSharedValue(480);
  const backdropOpacity = useSharedValue(0);

  useEffect(() => {
    if (visible) {
      backdropOpacity.value = withTiming(1, {
        duration: reduced ? motion.durations.reducedFade : motion.durations.base,
        easing: EASE_OUT,
      });
      if (reduced) {
        translateY.value = 0;
      } else {
        translateY.value = 320;
        translateY.value = withSpring(0, motion.spring);
      }
    } else {
      backdropOpacity.value = withTiming(0, { duration: motion.durations.fast });
      translateY.value = 320;
    }
  }, [visible, reduced, backdropOpacity, translateY]);

  const dismiss = () => {
    onClose();
  };

  const pan = Gesture.Pan()
    .onUpdate((e) => {
      if (e.translationY > 0) {
        translateY.value = e.translationY;
      }
    })
    .onEnd((e) => {
      if (e.translationY > 90 || e.velocityY > 700) {
        translateY.value = withTiming(480, { duration: motion.durations.fast, easing: EASE_OUT }, (finished) => {
          'worklet';
          if (finished) {
            runOnJS(dismiss)();
          }
        });
      } else {
        translateY.value = withSpring(0, motion.spring);
      }
    });

  const sheetStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: translateY.value }],
  }));
  const backdropStyle = useAnimatedStyle(() => ({
    opacity: backdropOpacity.value,
  }));

  if (!visible) return null;

  return (
    <Modal visible={visible} transparent animationType="none" statusBarTranslucent onRequestClose={onClose}>
      <GestureHandlerRootView style={{ flex: 1 }}>
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={{ flex: 1, justifyContent: 'flex-end' }}
        >
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            { backgroundColor: colors.overlay },
            backdropStyle,
          ]}
        >
          <Pressable style={StyleSheet.absoluteFill} onPress={onClose} accessibilityLabel="Close sheet" />
        </Animated.View>

        <GestureDetector gesture={pan}>
          <Animated.View
            style={[
              {
                backgroundColor: colors.surface,
                borderTopLeftRadius: radius.xl,
                borderTopRightRadius: radius.xl,
                borderTopWidth: 1,
                borderColor: colors.line,
                paddingTop: spacing.sm,
                paddingHorizontal: spacing.lg,
                paddingBottom: Math.max(insets.bottom, spacing.lg) + spacing.md,
                maxHeight: '88%',
                gap: spacing.md,
                ...elevation.sheet,
              },
              sheetStyle,
            ]}
          >
            {/* Grabber handle */}
            <View
              style={{
                width: 36,
                height: 4,
                borderRadius: radius.full,
                backgroundColor: colors.lineStrong,
                alignSelf: 'center',
              }}
            />

            {title ? (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  borderBottomWidth: 1,
                  borderBottomColor: colors.line,
                  paddingBottom: spacing.sm,
                }}
              >
                <Text
                  style={{
                    fontFamily: fontFamilies.displaySemiBold,
                    fontSize: 20,
                    lineHeight: 26,
                    color: colors.navy,
                    flex: 1,
                  }}
                >
                  {title}
                </Text>
                <Pressable
                  onPress={onClose}
                  accessibilityRole="button"
                  accessibilityLabel="Close"
                  style={{
                    width: touchTarget.minSize,
                    height: touchTarget.minSize,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <X size={20} strokeWidth={1.75} color={colors.navy} />
                </Pressable>
              </View>
            ) : null}

            {children}
          </Animated.View>
        </GestureDetector>
        </KeyboardAvoidingView>
      </GestureHandlerRootView>
    </Modal>
  );
}
