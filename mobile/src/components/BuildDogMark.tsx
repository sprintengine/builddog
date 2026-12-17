import { Image, View } from "react-native";

import figure from "../assets/brand/build-dog-figure.png";
import { controlSize } from "../theme/tokens";
import { copy } from "../../../src/shared/copy";

// The figure's box: the bar's control height less a little air, so the dog
// lines up with the round buttons beside it without touching the bar's edges.
// The bar keeps this much width for it whatever stands beside it.
export const FIGURE_SIZE = 28;

/**
 * The product mark: the hound from the application icon, cut out of its tile.
 * The RN counterpart of the desktop's `BuildDogMark`
 * (src/renderer/src/components/brand/), which the desktop draws at the foot of
 * its app rail. The image is the desktop generator's (scripts/generate-icons.js
 * at the repository root writes build-dog-figure*.png here); never edit it.
 *
 * The icon's dark tile is not drawn; the hound stands on the bar's own ground,
 * as a stable build's does on the rail. A brand mark is not themed, so it is
 * the same orange hound in both modes, as the icon is.
 *
 * It leads the chat list's top bar, the window chrome of the phone, in place of
 * the full wordmark, which wrapped onto two lines at phone width. Its box is
 * the bar's control height, so it lines up with the round buttons beside it.
 */
export function BuildDogMark() {
  return (
    <View
      // One accessible name, and the screen's heading, as the wordmark it
      // replaced was.
      accessible
      accessibilityLabel={copy.phone.components.sprintEngineMonogram.sprintEngine}
      accessibilityRole="header"
      style={{ minHeight: controlSize.sm, justifyContent: "center", alignSelf: "flex-start" }}
    >
      <Image source={figure} style={{ width: FIGURE_SIZE, height: FIGURE_SIZE }} accessibilityIgnoresInvertColors />
    </View>
  );
}
