import { useState } from 'react';
import { Pressable, Text, TextInput, View } from 'react-native';
import { Eye, EyeOff } from 'lucide-react-native';
import {
  colors as tokens,
  fontFamilies,
  radius,
  spacing,
  touchTarget,
} from '@/lib/design-tokens';
import { MorphIcon } from '@/components/motion/MorphIcon';

export function Input({ label, error, secureTextEntry, style, ...props }: any) {
  const [hidden, setHidden] = useState(!!secureTextEntry);
  const [focused, setFocused] = useState(false);

  return (
    <View style={{ gap: spacing.xs }}>
      {label ? (
        <Text
          style={{
            fontFamily: fontFamilies.sansSemiBold,
            fontSize: 13,
            lineHeight: 18,
            color: tokens.navy,
          }}
        >
          {label}
        </Text>
      ) : null}
      <View style={{ position: 'relative', justifyContent: 'center' }}>
        <TextInput
          placeholderTextColor={tokens.inkMuted}
          secureTextEntry={secureTextEntry ? hidden : false}
          onFocus={(e) => {
            setFocused(true);
            props.onFocus?.(e);
          }}
          onBlur={(e) => {
            setFocused(false);
            props.onBlur?.(e);
          }}
          style={[
            {
              minHeight: touchTarget.minSize,
              borderWidth: 1,
              borderColor: error ? tokens.crimson : focused ? tokens.accent : tokens.line,
              borderRadius: radius.control,
              paddingHorizontal: spacing.md,
              paddingVertical: spacing.sm,
              fontFamily: fontFamilies.sans,
              fontSize: 15,
              lineHeight: 20,
              color: tokens.ink,
              backgroundColor: tokens.surface,
              paddingRight: secureTextEntry ? 52 : spacing.md,
            },
            style,
          ]}
          {...props}
        />
        {secureTextEntry ? (
          <Pressable
            onPress={() => setHidden((h) => !h)}
            accessibilityRole="button"
            accessibilityLabel={hidden ? 'Show password' : 'Hide password'}
            style={{
              position: 'absolute',
              right: 2,
              width: touchTarget.minSize,
              height: touchTarget.minSize,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <MorphIcon
              active={!hidden}
              icon={Eye}
              activeIcon={EyeOff}
              size={18}
              color={tokens.inkSecondary}
              activeColor={tokens.accent}
            />
          </Pressable>
        ) : null}
      </View>
      {error ? (
        <Text
          style={{
            color: tokens.crimson,
            fontFamily: fontFamilies.sansMedium,
            fontSize: 12,
            lineHeight: 16,
          }}
        >
          {error}
        </Text>
      ) : null}
    </View>
  );
}
