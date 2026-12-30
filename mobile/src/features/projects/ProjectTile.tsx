import { useState } from "react";
import { Image, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import { projectGlyphShapes } from "../../../../packages/conversation-timeline/src/projectLook";
import { SkillGlyphDrawing } from "../../components/glyphs";
import { PROJECT_TILE_INK, projectTileTones } from "../../theme/projectHue";
import { useProjectPicture, type PicturedProject } from "./projectPicture";

/** A tile's corner as a share of its side, as on the desktop, so that every size is one shape. */
const CORNER = 0.28;
const GLYPH = 0.58;

/**
 * A project's look, the desktop's tile: its picture, or its glyph on its
 * colour in two tones while it has none or the picture can't be drawn. A
 * picture with clear parts stands on the colour. Decorative: the name is
 * always beside it in words.
 */
export function ProjectTile({
  glyph,
  hue,
  picture = null,
  size,
}: {
  glyph: string;
  hue: number;
  /** The picture itself, as an address that an image draws (`ProjectMark` reads a project's). */
  picture?: string | null;
  size: number;
}) {
  const tones = projectTileTones(hue);
  const [broken, setBroken] = useState<string | null>(null);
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
      {picture && picture !== broken ? (
        <Image onError={() => setBroken(picture)} source={{ uri: picture }} style={{ width: size, height: size }} />
      ) : (
        <View style={[StyleSheet.absoluteFill, styles.glyph]}>
          <SkillGlyphDrawing ink={PROJECT_TILE_INK} shapes={projectGlyphShapes(glyph)} size={Math.round(size * GLYPH)} />
        </View>
      )}
    </View>
  );
}

/** The tile of a project that there is, with its picture read from the server that keeps it. */
export function ProjectMark({ project, size }: { project: PicturedProject; size: number }) {
  return <ProjectTile glyph={project.glyph} hue={project.hue} picture={useProjectPicture(project)} size={size} />;
}

const styles = StyleSheet.create({ glyph: { alignItems: "center", justifyContent: "center" } });
