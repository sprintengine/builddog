import { StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import drawing from "../../../../resources/brand/mascot/dog.json";
import { useClipMotion, type DogClip } from "./clipMotion";

// Dog, drawn from the brand mark's own blocks, which move with what he is
// doing. The blocks and the moves are the brand folder's own file
// (resources/brand/mascot/dog.json, whose README says what each field means),
// which the desktop reads too (src/renderer/src/components/dog/DogFigure.tsx).
// Each block is a view of its own, so the native driver moves it (clipMotion.tsx).

export type { DogClip } from "./clipMotion";

const BOX = drawing.viewBox as [number, number, number, number];
const [, , WIDTH, HEIGHT] = BOX;
const VIEW_BOX = drawing.viewBox.join(" ");
const EYES: Record<string, { line: boolean; path: string }> = drawing.eyes;

/** The mark's orange and the light of its eyes, which no theme changes. */
export const DOG_ORANGE = "#F84924"; // design-tokens-allow: the brand mark's own colour
const EYE = "#FFFAF0"; // design-tokens-allow: the brand mark's own colour

export function DogFigure({
  clip,
  size,
  onClipEnd,
}: {
  clip: DogClip;
  /** How wide he is, in points. */
  size: number;
  onClipEnd: () => void;
}) {
  const part = useClipMotion({ clip, size, box: BOX, onClipEnd });
  const eyes = EYES[drawing.clips[clip].eyes]!;
  return (
    <View style={{ width: size, height: (size * HEIGHT) / WIDTH }} pointerEvents="none">
      {part(
        "all",
        <>
          {part(
            "head",
            <>
              {part("earBack", <Block path={drawing.blocks.earBack} />)}
              {part("earFront", <Block path={drawing.blocks.earFront} />)}
              <View style={StyleSheet.absoluteFill}>
                <Block path={drawing.blocks.head} />
              </View>
              {part(
                "eyes",
                <Svg width="100%" height="100%" viewBox={VIEW_BOX}>
                  <Path
                    d={eyes.path}
                    fill={eyes.line ? "none" : EYE}
                    stroke={eyes.line ? EYE : "none"}
                    strokeWidth={drawing.eyeLineWidth}
                    strokeLinecap="round"
                  />
                </Svg>,
              )}
            </>,
          )}
          {part("jaw", <Block path={drawing.blocks.jaw} />)}
          {part("nose", <Block path={drawing.blocks.nose} />)}
        </>,
      )}
    </View>
  );
}

function Block({ path }: { path: string }) {
  return (
    <Svg width="100%" height="100%" viewBox={VIEW_BOX}>
      <Path d={path} fill={DOG_ORANGE} />
    </Svg>
  );
}

/** Dog as a glyph in one ink, with his eyes cut out: the button that opens his chat. */
export function DogGlyph({ size, color }: { size: number; color: string }) {
  const { earBack, earFront, head, jaw, nose } = drawing.blocks;
  return (
    <Svg width={size} height={size} viewBox="195 -100 1294 1294">
      <Path d={`${earBack}${earFront}`} fill={color} />
      <Path d={`${head}${drawing.eyes.open.path}`} fill={color} fillRule="evenodd" />
      <Path d={`${jaw}${nose}`} fill={color} />
    </Svg>
  );
}
