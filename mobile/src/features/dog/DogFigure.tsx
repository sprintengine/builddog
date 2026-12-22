import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet, View } from "react-native";
import Svg, { Path } from "react-native-svg";

import drawing from "../../../../resources/brand/mascot/dog.json";
import { useReducedMotion } from "../../components/motion";

// Dog, drawn from the brand mark's own blocks, which move with what he is
// doing. The blocks and the moves are the brand folder's own file
// (resources/brand/mascot/dog.json, whose README says what each field means),
// which the desktop reads too (src/renderer/src/components/dog/DogFigure.tsx).
// Each block is a view of its own, so the native driver moves it.
//
// A clip that loops holds still for its rest between plays. A one-shot clip
// calls `onClipEnd` after its length. With less motion asked for, he holds the
// clip's first pose, and a one-shot clip still ends after its own length.

export type DogClip = keyof typeof drawing.clips;
type DogPart = keyof typeof drawing.pivots;
type Pose = { at: number; x?: number; y?: number; rotate?: number; scaleY?: number };

const [LEFT, TOP, WIDTH, HEIGHT] = drawing.viewBox as [number, number, number, number];
const VIEW_BOX = drawing.viewBox.join(" ");
const EYES: Record<string, { line: boolean; path: string }> = drawing.eyes;

/** The mark's orange and the light of its eyes, which no theme changes. */
export const DOG_ORANGE = "#F84924"; // design-tokens-allow: the brand mark's own colour
const EYE = "#FFFAF0"; // design-tokens-allow: the brand mark's own colour

/** Steps that each move between two poses is cut into: the native driver takes no easing between them. */
const EASE_STEPS = 6;
const ease = Easing.inOut(Easing.quad);

/** A part's poses through a clip as a style driven by `progress`, which runs from 0 to 1. */
function partStyle(clip: DogClip, part: DogPart, size: number, progress: Animated.Value) {
  const [pivotX, pivotY] = drawing.pivots[part] as [number, number];
  const unit = size / WIDTH;
  const origin = { transformOrigin: [(pivotX - LEFT) * unit, (pivotY - TOP) * unit, 0] };
  const moves: Partial<Record<DogPart, Pose[]>> = drawing.clips[clip].moves;
  const poses = moves[part];
  if (!poses) return origin;

  const at: number[] = [0];
  const steps: Required<Pose>[] = [{ x: 0, y: 0, rotate: 0, scaleY: 1, ...poses[0]! }];
  for (let index = 1; index < poses.length; index += 1) {
    const from = { x: 0, y: 0, rotate: 0, scaleY: 1, ...poses[index - 1]! };
    const to = { x: 0, y: 0, rotate: 0, scaleY: 1, ...poses[index]! };
    for (let step = 1; step <= EASE_STEPS; step += 1) {
      const linear = step / EASE_STEPS;
      const eased = ease(linear);
      const between = (key: "x" | "y" | "rotate" | "scaleY") => from[key] + (to[key] - from[key]) * eased;
      at.push(from.at + (to.at - from.at) * linear);
      steps.push({ at: 0, x: between("x"), y: between("y"), rotate: between("rotate"), scaleY: between("scaleY") });
    }
  }
  const through = (outputRange: number[] | string[]) => progress.interpolate({ inputRange: at, outputRange });
  return {
    ...origin,
    transform: [
      { translateX: through(steps.map((pose) => pose.x * unit)) },
      { translateY: through(steps.map((pose) => pose.y * unit)) },
      { rotate: through(steps.map((pose) => `${pose.rotate}deg`)) },
      { scaleY: through(steps.map((pose) => pose.scaleY)) },
    ],
  };
}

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
  const reduced = useReducedMotion();
  const [progress] = useState(() => new Animated.Value(0));
  const onClipEndRef = useRef(onClipEnd);
  onClipEndRef.current = onClipEnd;

  useEffect(() => {
    const { durationMs, restMs, loop } = drawing.clips[clip];
    progress.setValue(0);
    const once = Animated.timing(progress, {
      toValue: 1,
      duration: durationMs,
      easing: Easing.linear,
      useNativeDriver: true,
      isInteraction: false,
    });
    const run = loop ? Animated.loop(Animated.sequence([once, Animated.delay(restMs)])) : once;
    if (!reduced) run.start();
    const ended = loop ? undefined : setTimeout(() => onClipEndRef.current(), durationMs);
    return () => {
      clearTimeout(ended);
      run.stop();
    };
  }, [clip, progress, reduced]);

  const eyes = EYES[drawing.clips[clip].eyes]!;
  const part = (name: DogPart, children: ReactNode) => (
    <Animated.View style={[StyleSheet.absoluteFill, partStyle(clip, name, size, progress)]}>{children}</Animated.View>
  );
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
