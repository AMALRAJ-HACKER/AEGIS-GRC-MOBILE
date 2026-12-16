import { Platform } from 'react-native';
import * as Haptics from 'expo-haptics';

/**
 * Light impact haptic for tactile press feedback (no-op on web or unsupported hardware).
 */
export function hapticLight(): void {
  if (Platform.OS === 'web') return;
  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
}

/**
 * Success notification haptic reserved for completed undo/commit confirmations.
 */
export function hapticSuccess(): void {
  if (Platform.OS === 'web') return;
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
}
