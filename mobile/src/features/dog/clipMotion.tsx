import { useEffect, useRef, useState, type ReactNode } from "react";
import { Animated, Easing, StyleSheet } from "react-native";

import drawing from "../../../../resources/brand/mascot/dog.json";
import { useReducedMotion } from "../../components/motion";

// Dog's moves, for his own figure and for the faces that a person builds
// (features/residents/ResidentFigure.tsx), which are drawn in the same units
// and turn about the same points (resources/brand/mascot/README.md).

export type DogClip = keyof typeof drawing.clips;
export type DogPart = keyof typeof drawing.pivots;
/** The box of a drawing: left, top, width and height. */
export type ViewBox = readonly [number, number, number, number];
type Pose = { at: number; x?: number; y?: number; rotate?: number; scaleY?: number };

/** Steps that each move between two poses is cut into: the native driver takes no easing between them. */
const EASE_STEPS = 6;
const ease = Easing.inOut(Easing.quad);

/** A part's poses through a clip as a style driven by `progress`, which runs from 0 to 1. */
function partStyle(clip: DogClip, part: DogPart, size: number, box: ViewBox, progress: Animated.Value) {
  const [left, top, width] = box;
  const [pivotX, pivotY] = drawing.pivots[part] as [number, number];
  const unit = size / width;
  const origin = { transformOrigin: [(pivotX - left) * unit, (pivotY - top) * unit, 0] };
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

/**
 * Plays a clip on a figure of `size` points wide, drawn in `box`. Returns what
 * wraps each part of it: a view that moves as the clip moves that part.
 *
 * A clip that loops holds still for its rest between plays. A one-shot clip
 * calls `onClipEnd` after its length. With less motion asked for, the figure
 * holds the clip's first pose, and a one-shot clip still ends after its length.
 */
export function useClipMotion({
  clip,
  size,
  box,
  still = false,
  onClipEnd,
}: {
  clip: DogClip;
  size: number;
  box: ViewBox;
  /** Hold the clip's first pose whatever the person's motion setting says. */
  still?: boolean;
  onClipEnd?: () => void;
}): (name: DogPart, children: ReactNode, key?: string) => ReactNode {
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
    if (!reduced && !still) run.start();
    const ended = loop ? undefined : setTimeout(() => onClipEndRef.current?.(), durationMs);
    return () => {
      clearTimeout(ended);
      run.stop();
    };
  }, [clip, progress, reduced, still]);

  return function MovingPart(name, children, key) {
    return (
      <Animated.View key={key} style={[StyleSheet.absoluteFill, partStyle(clip, name, size, box, progress)]}>
        {children}
      </Animated.View>
    );
  };
}
