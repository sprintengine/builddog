import { Image, StyleSheet } from "react-native";

import type { DrawnFrame } from "./useComputer";

/**
 * The live picture of an agent's page, filling what it is put in. Each new
 * picture is drawn over the last one, which goes only once the new one is
 * there, so that the page never blinks.
 */
export function ComputerPicture({
  frames,
  onDrawn,
}: {
  frames: readonly DrawnFrame[];
  onDrawn: (frame: DrawnFrame, ok: boolean) => void;
}) {
  return frames.map((frame) => (
    <Image
      accessibilityIgnoresInvertColors
      fadeDuration={0}
      key={frame.key}
      onError={() => onDrawn(frame, false)}
      onLoad={() => onDrawn(frame, true)}
      resizeMode="contain"
      // not-copy: a picture's address, which no person reads.
      source={{ uri: `data:image/jpeg;base64,${frame.jpeg}` }}
      style={StyleSheet.absoluteFill}
    />
  ));
}
