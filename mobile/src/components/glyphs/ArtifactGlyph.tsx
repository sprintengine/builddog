import type { StudioArtifactFormat } from "../../../../packages/studio-protocol/src/public";
import { useTheme } from "../../theme/ThemeProvider";
import type { ThemeColors } from "../../theme/tokens";
import { MockupGlyph, WorkflowGlyph } from "./AppGlyphs";
import { iconSize } from "./Glyph";
import { SkillWordDrawing } from "./SkillMark";

/** An artifact's mark, by what it is: a page, a document, a diagram or a picture, drawn as the desktop draws it. */
export function ArtifactGlyph({
  format,
  size = iconSize.sm,
  tone = "textMuted",
  ink,
}: {
  /** Null while nothing has said what it is. */
  format: StudioArtifactFormat | null;
  size?: number;
  tone?: keyof ThemeColors;
  ink?: string | null;
}) {
  const { colors } = useTheme();
  if (format === "document" || format === "picture")
    return <SkillWordDrawing id={format === "document" ? "page" : "picture"} size={size} ink={ink ?? colors[tone]} />;
  return format === "diagram" ? <WorkflowGlyph size={size} tone={tone} ink={ink} /> : <MockupGlyph size={size} tone={tone} ink={ink} />;
}
