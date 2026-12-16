import { StyleSheet, View } from 'react-native';
import Svg, { Defs, Line, Pattern, Rect } from 'react-native-svg';
import { colors } from '@/lib/design-tokens';

/**
 * Fine hairline coordinate grid layered on solid paper hero areas.
 * No gradients, blur, or glassmorphism.
 */
export function HairlineGrid({
  cellSize = 24,
  strokeColor = colors.line,
  strokeOpacity = 0.75,
}: {
  cellSize?: number;
  strokeColor?: string;
  strokeOpacity?: number;
}) {
  const patternId = `aegis-grid-${cellSize}`;
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Svg width="100%" height="100%" accessibilityElementsHidden importantForAccessibility="no">
        <Defs>
          <Pattern id={patternId} width={cellSize} height={cellSize} patternUnits="userSpaceOnUse">
            <Line
              x1={cellSize}
              y1={0}
              x2={cellSize}
              y2={cellSize}
              stroke={strokeColor}
              strokeWidth={1}
              strokeOpacity={strokeOpacity}
            />
            <Line
              x1={0}
              y1={cellSize}
              x2={cellSize}
              y2={cellSize}
              stroke={strokeColor}
              strokeWidth={1}
              strokeOpacity={strokeOpacity}
            />
          </Pattern>
        </Defs>
        <Rect width="100%" height="100%" fill={`url(#${patternId})`} />
      </Svg>
    </View>
  );
}
