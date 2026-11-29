import { Text, type TextStyle } from "react-native";

import { useTheme } from "../theme/ThemeProvider";
import { wordmarkFontFamily } from "../theme/fonts";
import { fontWeight, typography } from "../theme/tokens";
import { copy } from "../../../src/shared/copy";

/** `header` is the site's 17px nav wordmark; `display` its 36px hero wordmark; `title` the phone's title step. */
export type WordmarkSize = "header" | "title" | "display";

const WORDMARK_SIZE: Record<WordmarkSize, { fontSize: number; lineHeight: number; letterSpacing: number }> = {
  header: { fontSize: 17, lineHeight: 22, letterSpacing: 0 },
  title: { fontSize: typography.title.fontSize, lineHeight: typography.title.lineHeight, letterSpacing: 0 },
  display: { fontSize: 36, lineHeight: 40, letterSpacing: 0 },
};

/**
 * The product wordmark. The desktop's launch plate (src/renderer/splash.html)
 * and the phone's native splash images set the name the same way: "BuildDog",
 * one word with two capitals, in Young Serif at its one weight, in a single
 * ink. The face is the wordmark's alone (see `wordmarkFontFamily`).
 *
 * Three properties are load-bearing and are ported deliberately:
 *
 * - **Live text, never an image.** The desktop's previous wordmark was SVG text
 *   and so scaled by viewBox rather than by the type ramp, "which put it outside
 *   every type rule in the system". As text it takes a ramp step and a theme
 *   colour, and it scales with the OS font-size setting like everything else.
 * - **One ink.** The name takes the text colour and nothing else; there is no
 *   accent on any part of it.
 * - **No mark glyph beside it.** The welcome screen shows the icon itself, as
 *   an image cut from the icon's master, never a mark redrawn beside the name.
 *
 * It appears under the icon on the welcome screen. The chat list's top bar,
 * where it wrapped onto two lines at phone width, wears the dog instead
 * (`BuildDogMark`), as the desktop's rail does.
 */
export function BuildDogWordmark({ style, size = "title" }: { style?: TextStyle; size?: WordmarkSize }) {
  const { colors } = useTheme();

  return (
    <Text
      accessibilityRole="header"
      accessibilityLabel={copy.phone.components.sprintEngineWordmark.sprintEngine}
      style={[
        {
          ...WORDMARK_SIZE[size],
          fontFamily: wordmarkFontFamily,
          // Young Serif has one weight; asking for more would have the phone
          // thicken it by drawing each glyph twice.
          fontWeight: fontWeight.regular,
          color: colors.textPrimary,
        },
        style,
      ]}
    >
      {copy.phone.components.sprintEngineWordmark.sprintEngine}
    </Text>
  );
}
