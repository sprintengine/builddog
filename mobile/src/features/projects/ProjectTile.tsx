import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { projectGlyphShapes } from "../../../../packages/conversation-timeline/src/projectLook";
import { SkillGlyphDrawing } from "../../components/glyphs";
import { PROJECT_TILE_INK, projectTileTones } from "../../theme/projectHue";

/** A tile's corner as a share of its side, as on the desktop, so that every size is one shape. */
const CORNER = 0.28;
const GLYPH = 0.58;

/**
 * A project's look: its glyph on its colour in two tones, the desktop's tile.
 * Decorative: the name is always beside it in words.
 */
export function ProjectTile({ glyph, hue, size }: { glyph: string; hue: number; size: number }) {
  const tones = projectTileTones(hue);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * CORNER),
        overflow: "hidden",
        backgroundColor: tones.light,
      }}
    >
      <Svg height={size} style={StyleSheet.absoluteFill} viewBox="0 0 1 1" width={size}>
        <Path d="M1 0V1H0Z" fill={tones.dark} />
      </Svg>
      <View style={[StyleSheet.absoluteFill, styles.glyph]}>
        <SkillGlyphDrawing ink={PROJECT_TILE_INK} shapes={projectGlyphShapes(glyph)} size={Math.round(size * GLYPH)} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({ glyph: { alignItems: "center", justifyContent: "center" } });
