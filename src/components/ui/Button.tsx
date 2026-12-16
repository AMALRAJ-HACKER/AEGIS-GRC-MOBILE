import { PressableButton, type PressableButtonProps, type PressableButtonSize } from '@/components/motion/PressableButton';

export function Button({
  title,
  onPress,
  variant = 'primary',
  size = 'md',
  loading,
  style,
  disabled,
  accessibilityLabel,
  accessibilityHint,
  icon,
  children,
}: PressableButtonProps & {
  variant?: 'primary' | 'navy' | 'secondary' | 'ghost' | 'danger';
  size?: PressableButtonSize;
}) {
  return (
    <PressableButton
      title={title}
      onPress={onPress}
      variant={variant}
      size={size}
      loading={loading}
      style={style}
      disabled={disabled}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      icon={icon}
    >
      {children}
    </PressableButton>
  );
}
