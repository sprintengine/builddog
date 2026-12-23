import { Image, StyleSheet, useWindowDimensions, View, Dimensions, type ImageSourcePropType } from "react-native";

import field from "../../assets/paintings/resident-field.webp";
import lake from "../../assets/paintings/resident-lake.webp";
import night from "../../assets/paintings/resident-night.webp";
import meadow from "../../assets/paintings/setup-day.webp";
import dusk from "../../assets/paintings/setup-dusk.webp";
import { residentPainting, type ResidentPainting as PaintingId } from "../../../../src/shared/residents";

// The painting that the person chose for an agent, behind its chat and behind
// the maker. It is part of who the agent is, so it is there in every theme,
// Dark and Light included. Words never stand on it bare: they are on a bubble
// or a card.

const PAINTINGS: Record<PaintingId, ImageSourcePropType> = { dusk, field, lake, meadow, night };

/** The picture for a painting's id: the first of them for one that this build does not have. */
export function residentPaintingSource(id: string): ImageSourcePropType {
  return PAINTINGS[residentPainting(id)];
}

export function ResidentPainting({ id }: { id: string }) {
  // Read so that the picture is laid out again when the phone turns or unfolds.
  useWindowDimensions();
  // The whole display, so that it does not move when room is made for the keyboard.
  const { width, height } = Dimensions.get("screen");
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
        source={residentPaintingSource(id)}
        style={{ width, height }}
      />
    </View>
  );
}

const styles = StyleSheet.create({ clip: { ...StyleSheet.absoluteFillObject, overflow: "hidden" } });
