import { memo } from "react";
import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import drawing from "../../../../resources/brand/mascot/dog.json";
import type { ResidentLook } from "../../../../packages/studio-protocol/src/public";
import { RESIDENT_VIEW_BOX, residentFace, type ResidentFaceLayer } from "../../../../src/shared/resident-drawing";
import { useClipMotion, type DogClip } from "../dog/clipMotion";

// The face of one of the person's agents, from the parts that they chose
// (src/shared/resident-drawing.ts), which the desktop draws from too. It moves
// with the dog's own clips, and holds still when less motion is asked for.

const VIEW_BOX = RESIDENT_VIEW_BOX.join(" ");
const [, , WIDTH, HEIGHT] = RESIDENT_VIEW_BOX;

export const ResidentFigure = memo(function ResidentFigure({
  look,
  clip,
  size,
  still = false,
  onClipEnd,
}: {
  look: ResidentLook;
  clip: DogClip;
  /** How wide it is, in points. */
  size: number;
  /** Hold the clip's first pose, as when less motion is asked for. */
  still?: boolean;
  onClipEnd?: () => void;
}) {
  const part = useClipMotion({ clip, size, box: RESIDENT_VIEW_BOX, still, onClipEnd });
  // The glad eyes, for the moment that he is petted, are a shape of his own:
  // a face keeps the eyes that the person chose.
  const face = residentFace(look, drawing.clips[clip].eyes === "shut");
  // The head turns the ears and the eyes with it, so its own layer does not turn again.
  const layer = (drawn: ResidentFaceLayer) =>
    drawn.part === "head" ? (
      <View key="head" style={StyleSheet.absoluteFill}>
        <Shapes layer={drawn} />
      </View>
    ) : (
      part(drawn.part, <Shapes layer={drawn} />, drawn.part)
    );
  return (
    <View pointerEvents="none" style={{ width: size, height: (size * HEIGHT) / WIDTH }}>
      {part(
        "all",
        <>
          {part("head", face.head.map(layer))}
          {face.front.map(layer)}
        </>,
      )}
    </View>
  );
});

function Shapes({ layer }: { layer: ResidentFaceLayer }) {
  return (
    <Svg width="100%" height="100%" viewBox={VIEW_BOX}>
      {layer.shapes.map((shape, index) =>
        shape.kind === "fill" ? (
          <Path key={index} d={shape.path} fill={shape.colour} />
        ) : (
          <Path
            key={index}
            d={shape.path}
            fill="none"
            stroke={shape.colour}
            strokeWidth={shape.width}
            strokeLinecap="round"
          />
        ),
      )}
    </Svg>
  );
}
