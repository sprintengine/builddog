import { useState } from "react";
import { Image, Text, View, type ColorValue } from "react-native";
import Svg, { Circle, Ellipse, G, Path, Rect } from "react-native-svg";

import {
  SKILL_GLYPH_STROKE,
  SKILL_GLYPH_VIEWBOX,
  SKILL_WORD_GLYPHS,
  type SkillGlyphShape,
} from "../../../../packages/conversation-timeline/src/skillGlyphs";
import {
  pickConversationSkillArtwork,
  type ConversationSkillArtwork,
} from "../../../../packages/conversation-protocol/src/skillArtwork";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/tokens";
import { GlyphFrame } from "./Glyph";
import { skillLogoGlyphSize, skillMarkPaint } from "./skillMarkLogic";

// The mark a skill wears beside its name, the desktop's SkillMark: the glyph
// its name picks on the Skills pink, or a shape its name hashed to, a shade
// quieter. The pick is the desktop's own code, so a skill looks the same on
// the phone as on every desktop (owner ruling 2026-12-03). A skill whose
// plugin has a glyph or an https picture wears that instead, as on the
// desktop: the desktop the chat runs on puts it on each skill it lists
// (`pluginArtwork`), and a picture that will not load falls back to the glyph.
//
// Decorative: the row names the skill in text.

function Shape({ shape }: { shape: SkillGlyphShape }) {
  switch (shape.kind) {
    case "path":
      return <Path d={shape.d} />;
    case "rect":
      return <Rect x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx={shape.rx} />;
    case "circle":
      return <Circle cx={shape.cx} cy={shape.cy} r={shape.r} strokeDasharray={shape.dash} />;
    case "ellipse":
      return <Ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} transform={shape.transform} />;
  }
}

/** A glyph's drawing alone, in one ink. A project's tile draws the same glyphs. */
export function SkillGlyphDrawing({ shapes, ink, size }: { shapes: readonly SkillGlyphShape[]; ink: string; size: number }) {
  return (
    <Svg
      width={size}
      height={size}
      viewBox={SKILL_GLYPH_VIEWBOX}
      fill="none"
      stroke={ink}
      strokeWidth={SKILL_GLYPH_STROKE}
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {shapes.map((shape, index) => (
        <Shape key={index} shape={shape} />
      ))}
    </Svg>
  );
}

/** One of the skills' drawings on its own, with no tile: what an artifact that is a document or a picture wears. */
export function SkillWordDrawing({ id, size, ink }: { id: string; size: number; ink: ColorValue }) {
  const glyph = SKILL_WORD_GLYPHS.find((each) => each.id === id);
  if (!glyph) return null;
  return (
    <GlyphFrame viewBox={SKILL_GLYPH_VIEWBOX} color={ink} size={size}>
      <G stroke="currentColor" strokeWidth={SKILL_GLYPH_STROKE} strokeLinecap="round" strokeLinejoin="round">
        {glyph.shapes.map((shape, index) => (
          <Shape key={index} shape={shape} />
        ))}
      </G>
    </GlyphFrame>
  );
}

export function SkillMark({
  name,
  size = 24,
  artwork,
}: {
  name: string;
  size?: number;
  /** Its plugin's glyph or picture, from the desktop's list. */
  artwork?: ConversationSkillArtwork;
}) {
  const { colors } = useTheme();
  // The desktop's rule, by the same code: the glyph, else the https picture.
  const logo = pickConversationSkillArtwork(artwork);
  const [failed, setFailed] = useState<string | null>(null);
  const corner = Math.min(radius.shell, size / 2);
  if (logo?.kind === "glyph") {
    return (
      <View
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        style={{
          width: size,
          height: size,
          borderRadius: corner,
          borderWidth: 1,
          borderColor: colors.iconChipBorder,
          backgroundColor: colors.iconChipBg,
          alignItems: "center",
          justifyContent: "center",
          overflow: "hidden",
        }}
      >
        <Text
          numberOfLines={1}
          allowFontScaling={false}
          style={{ fontSize: skillLogoGlyphSize(logo.glyph, size), color: colors.iconChipInk }}
        >
          {logo.glyph}
        </Text>
      </View>
    );
  }
  if (logo?.kind === "image" && failed !== logo.url) {
    // A picture brings its own ground, so it fills the tile, as on the desktop.
    return (
      <Image
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
        source={{ uri: logo.url }}
        onError={() => setFailed(logo.url)}
        resizeMode="contain"
        style={{ width: size, height: size, borderRadius: corner }}
      />
    );
  }
  return <SkillGlyphMark name={name} size={size} />;
}

/** The glyph a skill's name picks, on the Skills pink. */
function SkillGlyphMark({ name, size }: { name: string; size: number }) {
  const { colors } = useTheme();
  const { pick, ink, ground } = skillMarkPaint(name, colors);
  const drawn = Math.round(size * 0.66);
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{
        width: size,
        height: size,
        // The desktop tile's corner (its extension icon's), which rounds a small tile to a circle.
        borderRadius: Math.min(radius.shell, size / 2),
        backgroundColor: ground,
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <SkillGlyphDrawing ink={ink} shapes={pick.glyph.shapes} size={drawn} />
    </View>
  );
}
