import { View } from "react-native";
import Svg, { Circle, Ellipse, Path, Rect } from "react-native-svg";

import {
  SKILL_GLYPH_STROKE,
  SKILL_GLYPH_VIEWBOX,
  type SkillGlyphShape,
} from "../../../../packages/conversation-timeline/src/skillGlyphs";
import { useTheme } from "../../theme/ThemeProvider";
import { radius } from "../../theme/tokens";
import { skillMarkPaint } from "./skillMarkLogic";

// The mark a skill wears beside its name, the desktop's SkillMark: the glyph
// its name picks on the Skills pink, or a shape its name hashed to, a shade
// quieter. The pick is the desktop's own code, so a skill looks the same on
// the phone as on every desktop (owner ruling 2026-12-03). A skill whose
// plugin has a logo wears that logo instead; the surface that knows the
// plugin draws it.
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

export function SkillMark({ name, size = 24 }: { name: string; size?: number }) {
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
      <Svg
        width={drawn}
        height={drawn}
        viewBox={SKILL_GLYPH_VIEWBOX}
        fill="none"
        stroke={ink}
        strokeWidth={SKILL_GLYPH_STROKE}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {pick.glyph.shapes.map((shape, index) => (
          <Shape key={index} shape={shape} />
        ))}
      </Svg>
    </View>
  );
}
