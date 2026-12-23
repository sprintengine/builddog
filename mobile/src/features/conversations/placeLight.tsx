import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { Dimensions, StyleSheet, View } from "react-native";

import { useSlideLeft } from "../../components/useScreenFront";
import { useThemedStyles } from "../../theme/ThemeProvider";
import { radius, space, type Theme } from "../../theme/tokens";

// The brief light on the place that a press in an extension's panel asked for:
// a step, a card or a whole row. What draws the place carries a `PlaceLight`,
// which lies behind it, or over it where the place has a ground of its own that
// would cover the light, and the screen that scrolls brings it into view
// (`usePlaceLight`). A fold of steps opens when the lit step is among them.

/** How long a place stays lit once it is on screen. */
const LIT_MS = 1_600;
/** How long a light waits for its place to be drawn at all. */
const UNSEEN_MS = 5_000;
/** When the place is measured after it is drawn: again as the rows above it settle to their real heights. */
const MEASURE_AT_MS = [32, 160, 400];
/** Where the place comes to rest, down the window, and the stretch in which it is left where it is. */
const REST = 0.3;
const COMFORTABLE = { from: 0.15, to: 0.6 };

type PlaceLit = { id: string | null; /** The place is drawn, `y` down the window. */ seen: (y: number) => void };
const PlaceLightContext = createContext<PlaceLit>({ id: null, seen: () => undefined });
export const PlaceLightProvider = PlaceLightContext.Provider;

/** The id of what is lit now, or null. */
export function useLitPlace(): string | null {
  return useContext(PlaceLightContext).id;
}

/**
 * Lights while one of `ids` is the place. It lies behind what it is put first
 * in. With `over` it is a thin wash and an edge in front, for a card, a bubble
 * and a whole row, which may be either.
 */
export function PlaceLight({ ids, over = false }: { ids: readonly string[]; over?: boolean }) {
  const { id, seen } = useContext(PlaceLightContext);
  return id !== null && ids.includes(id) ? <Light over={over} seen={seen} /> : null;
}

function Light({ over, seen }: { over: boolean; seen: (y: number) => void }) {
  const styles = useThemedStyles(createStyles);
  const ref = useRef<View>(null);
  useEffect(() => {
    const timers = MEASURE_AT_MS.map((at) =>
      setTimeout(() => ref.current?.measureInWindow((_x, y, _width, height) => (height > 0 ? seen(y) : undefined)), at),
    );
    return () => timers.forEach(clearTimeout);
  }, [seen]);
  return <View collapsable={false} pointerEvents="none" ref={ref} style={over ? styles.over : [StyleSheet.absoluteFill, styles.light]} />;
}

/**
 * The scrolling screen's side: `light(id)` lights a place, and once it is
 * drawn the screen scrolls by what is left to bring it into the upper part of
 * the window. `scrollTo` is the scroller's own, and `offset` is where it is.
 */
export function usePlaceLight(scroller: { offset: () => number; scrollTo: (offset: number) => void; held: () => boolean }) {
  const [id, setId] = useState<string | null>(null);
  const latest = useRef(scroller);
  latest.current = scroller;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const shown = useRef(false);
  const slideLeft = useSlideLeft();
  const endIn = useCallback((ms: number) => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setId(null), ms);
  }, []);
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const light = useCallback(
    (next: string) => {
      shown.current = false;
      setId(next);
      endIn(UNSEEN_MS);
    },
    [endIn],
  );
  const seen = useCallback(
    (y: number) => {
      if (!shown.current) {
        shown.current = true;
        // Drawn while the screen still slides in, and a panel's sheet out over it: its time starts after that.
        endIn(slideLeft() + LIT_MS);
      }
      const { offset, scrollTo, held } = latest.current;
      const { height } = Dimensions.get("window");
      // A finger on the list has taken over.
      if (held() || (y >= height * COMFORTABLE.from && y <= height * COMFORTABLE.to)) return;
      scrollTo(Math.max(0, offset() + y - height * REST));
    },
    [endIn, slideLeft],
  );
  return { lit: useMemo(() => ({ id, seen }), [id, seen]), light };
}

const createStyles = ({ colors }: Theme) =>
  StyleSheet.create({
    light: { backgroundColor: colors.bgSelected, borderRadius: radius.control },
    // A little outside what it lights, so that its edge crosses no words.
    over: {
      position: "absolute",
      top: -space["2xs"],
      right: -space["2xs"],
      bottom: -space["2xs"],
      left: -space["2xs"],
      zIndex: 1,
      backgroundColor: colors.toneNeutralSoft,
      borderRadius: radius.shell,
      borderWidth: 1.5,
      borderColor: colors.textSubtle,
    },
  });
