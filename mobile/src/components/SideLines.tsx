import { StyleSheet, View } from "react-native";
import Svg, { Defs, Path, Pattern, Rect } from "react-native-svg";

import { useTheme } from "../theme/ThemeProvider";

// The side of one tile of the pattern. A diagonal across a square tile repeats
// every side divided by the square root of two, measured across the lines, so
// a 17pt tile puts the lines 12pt apart. That is the spacing of the desktop's
// `repeating-linear-gradient(45deg, var(--side-lines) 0 1px, transparent 1px 12px)`.
// A whole number keeps the tiles from drifting apart on a screen that rounds them.
const TILE = 17;

// One 1pt line from the top left of the tile to its bottom right, as the
// desktop's lines run. The two short strokes at the other corners are the ends
// of the neighbouring tiles' lines, which would otherwise be clipped at the
// tile's edge and leave a gap at every corner.
const LINES = `M-1 -1L${TILE + 1} ${TILE + 1}M${TILE - 1} -1L${TILE + 1} 1M-1 ${TILE - 1}L1 ${TILE + 1}`;

/**
 * The theme's fine diagonal lines, which the desktop draws beside its chat
 * list, drawn behind a whole screen in the colour that the theme sets as
 * `sideLines`. It is one SVG filled with one repeating pattern, so its cost
 * does not grow with what the screen holds. Put it first inside a screen's
 * root view: it fills that view and lets every touch through.
 *
 * The phone draws it on three screens only: the loading screen, the chat list
 * and the pairing screens.
 */
export function SideLines() {
  const { colors } = useTheme();

  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={StyleSheet.absoluteFill}
    >
      <Svg height="100%" width="100%">
        <Defs>
          <Pattern height={TILE} id="side-lines" patternUnits="userSpaceOnUse" width={TILE}>
            <Path d={LINES} stroke={colors.sideLines} strokeWidth={1} />
          </Pattern>
        </Defs>
        <Rect fill="url(#side-lines)" height="100%" width="100%" />
      </Svg>
    </View>
  );
}
