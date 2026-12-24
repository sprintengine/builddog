import Svg, { Path } from "react-native-svg";

import drawing from "../../../../resources/brand/mascot/dog.json";

// The dog's face as a still glyph, drawn from the brand mark's own blocks
// (resources/brand/mascot/dog.json, whose README says what each field means).

/** The mark's orange, which no theme changes. */
export const DOG_ORANGE = "#F84924"; // design-tokens-allow: the brand mark's own colour

/** The dog in one ink, with the eyes cut out. */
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
