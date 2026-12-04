// What a skill's mark looks like on the phone: the glyph its name picks, by
// the desktop's own code (`skillGlyph` in the shared timeline package), and the
// paint the desktop's SkillMark uses, worked out here because React Native has
// no `color-mix`. Pure, so the regression suite reads what the screen draws.

import {
  skillGlyph,
  type SkillGlyphPick,
} from "../../../../packages/conversation-timeline/src/skillGlyphs";
import {
  glyphGraphemeCount,
  pickConversationSkillArtwork,
  type ConversationSkillArtwork,
  type ConversationSkillArtworkPick,
} from "../../../../packages/conversation-protocol/src/skillArtwork";
import { withAlpha } from "../../theme/tokens";

export type SkillMarkPaint = {
  pick: SkillGlyphPick;
  /** The drawing's ink. */
  ink: string;
  /** The tile's ground. */
  ground: string;
};

/** `#rrggbb` → its three channels. */
function channels(hex: string): [number, number, number] {
  const value = hex.replace("#", "");
  return [0, 2, 4].map((at) => parseInt(value.slice(at, at + 2), 16)) as [number, number, number];
}

/** The desktop's `color-mix(in srgb, a <share>, b)`, as `#rrggbb`. */
export function mixHex(a: string, b: string, share: number): string {
  const [ar, ag, ab] = channels(a);
  const [br, bg, bb] = channels(b);
  const mix = (x: number, y: number) =>
    Math.round(x * share + y * (1 - share))
      .toString(16)
      .padStart(2, "0");
  return `#${mix(ar, br)}${mix(ag, bg)}${mix(ab, bb)}`;
}

/**
 * The mark for a skill with no logo of its own. A glyph a word picked wears
 * the Skills pink on a 14% wash of it; a shape the hash picked sits a shade
 * quieter, its ink drawn a quarter toward the muted text and its wash halved.
 */
export function skillMarkPaint(
  name: string,
  colors: { pillSkills: string; textMuted: string },
): SkillMarkPaint {
  const pick = skillGlyph(name);
  if (pick.kind === "word") return { pick, ink: colors.pillSkills, ground: withAlpha(colors.pillSkills, 0.14) };
  return {
    pick,
    ink: mixHex(colors.pillSkills, colors.textMuted, 0.75),
    ground: withAlpha(colors.pillSkills, 0.07),
  };
}

/**
 * What a skill's plugin artwork draws as its mark, by the desktop's rule: the
 * plugin's glyph, else its https picture, else nothing and the skill wears
 * the glyph its name picks. The artwork came from the desktop, and is checked
 * again here by the same code: a glyph that is not one, or a picture that is
 * not https, is dropped.
 */
export function skillMarkArtwork(
  artwork: ConversationSkillArtwork | null | undefined,
): ConversationSkillArtworkPick | null {
  return pickConversationSkillArtwork(artwork);
}

/**
 * The size a plugin's glyph is printed at in a tile of `size`: larger when it
 * is one thing (an emoji), the monogram's size when it is two, as the
 * desktop's ExtensionIcon sizes it.
 */
export function skillLogoGlyphSize(glyph: string, size: number): number {
  return Math.round(size * (glyphGraphemeCount(glyph) > 1 ? 0.42 : 0.58));
}
