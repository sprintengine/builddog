import { useIsFocused } from "@react-navigation/native";
import { useCallback, useEffect, useRef, useState } from "react";

import { SCREEN_SLIDE_MS, slideLeft } from "./screenFront";

/**
 * Whether this screen may show its native sheets, which iOS draws over every
 * screen of the stack: not while another screen covers it. On the way back
 * they return once the slide is over, because iOS may drop a sheet that is
 * opened during it.
 */
export function useShowsSheets(): boolean {
  const focused = useIsFocused();
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    if (!focused) {
      setCovered(true);
      return;
    }
    const timer = setTimeout(() => setCovered(false), SCREEN_SLIDE_MS);
    return () => clearTimeout(timer);
  }, [focused]);
  return focused && !covered;
}

/** Reads how much is left of the slide that brought this screen to the front. */
export function useSlideLeft(): () => number {
  const focused = useIsFocused();
  const cameAt = useRef(0);
  useEffect(() => {
    if (focused) cameAt.current = Date.now();
  }, [focused]);
  return useCallback(() => slideLeft(Date.now(), cameAt.current), []);
}
