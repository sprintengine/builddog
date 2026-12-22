import { Dimensions, Image, StyleSheet, useWindowDimensions, View, type ImageSourcePropType } from "react-native";

import day from "../assets/paintings/day.webp";
import dayQuiet from "../assets/paintings/day-quiet.webp";
import dusk from "../assets/paintings/dusk.webp";
import duskQuiet from "../assets/paintings/dusk-quiet.webp";
import openingDay from "../assets/paintings/opening-day.webp";
import openingDusk from "../assets/paintings/opening-dusk.webp";
import setupDay from "../assets/paintings/setup-day.webp";
import setupDusk from "../assets/paintings/setup-dusk.webp";
import { useTheme } from "../theme/ThemeProvider";

/**
 * Which painting a screen stands on.
 *
 * - `quiet` is the scene with its tones squeezed until every ink of the theme
 *   reads on it, so words may sit straight on it. The chat list stands on it.
 * - `scene` is the scene itself under a shade, for New chat and a chat that is
 *   starting. Words on it go on a raised card.
 * - `setup` is the first-run painting, for the welcome, pairing and
 *   session-status screens, with their content on one raised card.
 * - `opening` is the desktop's opening painting, with the dog on it, while the
 *   app reads its pairings.
 */
export type PaintingKind = "quiet" | "scene" | "setup" | "opening";

const PAINTINGS: Record<"dusk" | "day", Record<PaintingKind, ImageSourcePropType>> = {
  dusk: { quiet: duskQuiet, scene: dusk, setup: setupDusk, opening: openingDusk },
  day: { quiet: dayQuiet, scene: day, setup: setupDay, opening: openingDay },
};

/**
 * The painting behind a screen, in the two BuildDog themes. In Dark and Light it
 * draws nothing, and the screen's plain ground shows.
 *
 * It takes the size of the whole display rather than of its parent, because
 * Android shrinks the window when the keyboard opens, and a picture that
 * followed the window would jump each time. The files are portrait crops of
 * the desktop's paintings, about 660 by 1400 pixels, so an older phone decodes
 * one of them quickly.
 */
export function Painting({ kind }: { kind: PaintingKind }) {
  const { painting } = useTheme();
  // Read so that the picture is laid out again when the phone turns or unfolds.
  useWindowDimensions();
  if (!painting) return null;
  const { width, height } = Dimensions.get("screen");
  const source = PAINTINGS[painting.scene][kind];
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      style={styles.clip}
    >
      <Image
        accessibilityIgnoresInvertColors
        fadeDuration={0}
        resizeMode="cover"
        source={source}
        style={{ width, height }}
      />
      {kind === "scene" ? (
        <View
          style={[
            StyleSheet.absoluteFill,
            { experimental_backgroundImage: `linear-gradient(${painting.shade[0]}, ${painting.shade[1]})` },
          ]}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  clip: { ...StyleSheet.absoluteFillObject, overflow: "hidden" },
});
