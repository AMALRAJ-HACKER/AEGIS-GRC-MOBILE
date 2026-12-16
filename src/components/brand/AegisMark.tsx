import Svg, { Path } from 'react-native-svg';
import { colors } from '@/lib/design-tokens';

/**
 * AEGIS geometric brand mark:
 * Twin chamfered pillars framing an open verification aperture over a keystone.
 * Matches the web AegisMark geometry 1:1.
 */
export function AegisMark({
  size = 24,
  color = colors.navy,
  opacity = 1,
}: {
  size?: number;
  color?: string;
  opacity?: number;
}) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" accessibilityElementsHidden importantForAccessibility="no">
      <Path
        d="M4.5 4.25L10.75 2.5V15.25L4.5 11.75V4.25Z"
        fill={color}
        fillOpacity={opacity}
      />
      <Path
        d="M19.5 4.25L13.25 2.5V15.25L19.5 11.75V4.25Z"
        fill={color}
        fillOpacity={opacity * 0.62}
      />
      <Path
        d="M4.5 14.3L12 18.6L19.5 14.3V16.65L12 21.5L4.5 16.65V14.3Z"
        fill={color}
        fillOpacity={opacity}
      />
    </Svg>
  );
}
