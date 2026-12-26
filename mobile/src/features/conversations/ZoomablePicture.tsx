import { useEffect, useRef, useState } from "react";
import { Animated, Image, PanResponder, StyleSheet, View, type GestureResponderEvent } from "react-native";

import { useReducedMotion } from "../../components/motion";
import type { PictureSource } from "./ConversationImage";
import { doubleTapped, drawnSize, fingers, moved, WHOLE, type Point, type Size } from "./pictureZoom";

/** Two taps this close in time (ms) and place (px) are one double tap. */
const DOUBLE_TAP_MS = 300;
const TAP_SLOP = 12;

/**
 * A picture that two fingers look closer at, one drags once it is larger than
 * its frame, and a double tap zooms and puts back. For Android, whose scroll
 * view has no zoom; an iPhone's has its own.
 */
export function ZoomablePicture({ source, label }: { source: PictureSource; label: string }) {
  const reducedMotion = useReducedMotion();
  const reduced = useRef(reducedMotion);
  useEffect(() => {
    reduced.current = reducedMotion;
  }, [reducedMotion]);
  const frame = useRef<View>(null);
  const [{ x, y, scale, responder, laidOut, sized }] = useState(() => {
    const values = { x: new Animated.Value(0), y: new Animated.Value(0), scale: new Animated.Value(1) };
    let now = WHOLE;
    let room: Size = { width: 0, height: 0 };
    let natural: Size | null = null;
    // The middle of the frame on the screen, which the touches are measured from.
    let centre: Point = { x: 0, y: 0 };
    // Where this hold began. It begins again when a finger joins or leaves, or
    // the picture would jump to the new middle.
    let held = { count: 0, zoom: WHOLE, middle: { x: 0, y: 0 }, apart: 0 };
    let down: (Point & { at: number; still: boolean }) | null = null;
    let tapped: (Point & { at: number }) | null = null;

    const go = (next: typeof WHOLE, glide: boolean) => {
      now = next;
      for (const key of ["x", "y", "scale"] as const) {
        values[key].stopAnimation();
        if (glide && !reduced.current)
          Animated.timing(values[key], { toValue: next[key], duration: 180, useNativeDriver: true }).start();
        else values[key].setValue(next[key]);
      }
    };
    const points = (event: GestureResponderEvent): Point[] =>
      event.nativeEvent.touches.map((touch) => ({ x: touch.pageX - centre.x, y: touch.pageY - centre.y }));
    const hold = (touches: Point[]) => {
      held = { count: touches.length, zoom: now, ...fingers(touches) };
    };
    return {
      ...values,
      sized: (size: Size) => {
        natural = size;
      },
      laidOut: () =>
        frame.current?.measure((_x, _y, width, height, pageX, pageY) => {
          room = { width, height };
          centre = { x: pageX + width / 2, y: pageY + height / 2 };
          // Turned on its side, the picture is whole again.
          go(WHOLE, false);
        }),
      responder: PanResponder.create({
        onStartShouldSetPanResponder: () => true,
        onMoveShouldSetPanResponder: () => true,
        onPanResponderTerminationRequest: () => false,
        onPanResponderGrant: (event) => {
          const touches = points(event);
          hold(touches);
          down = touches[0] ? { ...touches[0], at: event.nativeEvent.timestamp, still: touches.length === 1 } : null;
        },
        onPanResponderMove: (event) => {
          const touches = points(event);
          if (touches.length !== held.count) {
            if (touches.length > 1 && down) down.still = false;
            hold(touches);
            return;
          }
          const { middle, apart } = fingers(touches);
          if (down && Math.hypot(middle.x - down.x, middle.y - down.y) > TAP_SLOP) down.still = false;
          // A tap's own wobble moves nothing.
          if (down?.still) return;
          go(moved(held.zoom, held.middle, middle, held.apart > 0 ? apart / held.apart : 1, drawnSize(natural, room), room), false);
        },
        onPanResponderRelease: (event) => {
          const at = event.nativeEvent.timestamp;
          const tap = down?.still && at - down.at < DOUBLE_TAP_MS ? down : null;
          down = null;
          if (tap && tapped && at - tapped.at < DOUBLE_TAP_MS && Math.hypot(tap.x - tapped.x, tap.y - tapped.y) < TAP_SLOP * 3) {
            tapped = null;
            go(doubleTapped(now, tap, drawnSize(natural, room), room), true);
          } else tapped = tap ? { x: tap.x, y: tap.y, at } : null;
        },
      }),
    };
  });
  return (
    <View ref={frame} collapsable={false} onLayout={laidOut} style={styles.frame} {...responder.panHandlers}>
      <Animated.View style={[styles.picture, { transform: [{ translateX: x }, { translateY: y }, { scale }] }]}>
        <Image
          accessibilityIgnoresInvertColors
          accessibilityLabel={label}
          accessible
          onLoad={(event) => {
            const loaded = event.nativeEvent.source;
            if (loaded) sized({ width: loaded.width, height: loaded.height });
          }}
          resizeMode="contain"
          source={source}
          style={styles.picture}
        />
      </Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { flex: 1, overflow: "hidden" },
  picture: { flex: 1, width: "100%" },
});
