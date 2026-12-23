import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AppState, PixelRatio } from "react-native";

import { createComputerApi, watchComputer, type ComputerApi } from "../../api/residents";
import { holdCarriedWhileInFront, studioTargetOf, type DesktopTarget } from "../../api/desktopStudio";
import {
  COMPUTER_FRAME_MAX_WIDTH,
  COMPUTER_FRAME_MIN_WIDTH,
  type ComputerFrame,
  type ComputerView,
} from "../../../../packages/studio-protocol/src/public";
import { frameWidth } from "./touch";

/** A picture of the page under a key of its own, since the server's numbers may start again. */
export type DrawnFrame = ComputerFrame & { key: number };

export type Computer = {
  /** How the tab stands; null until it was heard. */
  view: ComputerView | null;
  setView: (view: ComputerView) => void;
  /** The picture on screen, and after it the one that is being drawn over it. */
  frames: DrawnFrame[];
  /** A picture was drawn, or could not be: the next may be sent. */
  onDrawn: (frame: DrawnFrame, ok: boolean) => void;
  api: ComputerApi | null;
  /** Whether it is followed now: the screen is in view and the app in front. */
  following: boolean;
};

/** Whether the app is in front, as state. A glance at the control centre does not count as leaving. */
function useAppInFront(): boolean {
  const [front, setFront] = useState(AppState.currentState !== "background");
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (next) => {
      if (next === "background") setFront(false);
      else if (next === "active") setFront(true);
    });
    return () => subscription.remove();
  }, []);
  return front;
}

/**
 * An agent's tab of the browser, followed while `shown` says that it is on
 * screen and the app is in front. It stops the moment that either ends, so
 * that nothing is captured for a phone in a pocket.
 */
export function useComputer(
  target: DesktopTarget | null,
  resident: string,
  { shown, width }: { shown: boolean; /** How wide the picture is drawn, in points. */ width: number },
): Computer {
  const baseUrl = target?.baseUrl;
  const deviceToken = target?.deviceToken;
  const container = target?.container;
  const studio = useMemo(
    () => (baseUrl && deviceToken && container ? studioTargetOf({ baseUrl, deviceToken, container }) : null),
    [baseUrl, deviceToken, container],
  );
  const api = useMemo(() => (studio ? createComputerApi(studio, resident) : null), [studio, resident]);
  const [view, setView] = useState<ComputerView | null>(null);
  const [frames, setFrames] = useState<DrawnFrame[]>([]);
  const seen = useRef<(seq: number) => void>(() => undefined);
  const keys = useRef(0);
  const following = useAppInFront() && shown;
  const maxWidth = frameWidth(width, PixelRatio.get(), {
    min: COMPUTER_FRAME_MIN_WIDTH,
    max: COMPUTER_FRAME_MAX_WIDTH,
  });

  useEffect(() => (studio ? holdCarriedWhileInFront(AppState, studio) : undefined), [studio]);
  // Control ends with the connection, so a page that is not followed is not the person's any more.
  useEffect(() => {
    if (!following) setView((last) => (last?.control === "you" ? { ...last, control: "agent" } : last));
  }, [following]);
  const measured = width > 0;
  useEffect(() => {
    if (!studio || !following || !measured) return;
    const watch = watchComputer(studio, resident, {
      onView: setView,
      maxWidth,
      onFrame: (frame) => setFrames((shownNow) => [...shownNow.slice(-1), { ...frame, key: ++keys.current }]),
    });
    seen.current = watch.seen;
    return () => {
      seen.current = () => undefined;
      watch.stop();
    };
  }, [studio, resident, following, maxWidth, measured]);

  const onDrawn = useCallback((frame: DrawnFrame, ok: boolean) => {
    setFrames((all) =>
      ok ? all.filter((other) => other.key >= frame.key) : all.filter((other) => other.key !== frame.key),
    );
    seen.current(frame.seq);
  }, []);
  return { view, setView, frames, onDrawn, api, following };
}
