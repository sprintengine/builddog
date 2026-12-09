import { createContext, useContext, useMemo, useRef } from "react";

import {
  COMPONENT_SETTLE_MS,
  createComponentGestureStability,
  type ComponentGestureStability,
} from "../../../../../packages/surface-reader/src/stationary";

// The stationary rule on the phone. A tap on a Button, IconButton, ListItem,
// Link or MenuItem grants the panel one call that needs a press (opening a
// web address, a chat or a file) only when that control has stood still for
// 500 ms. The tree half is every client's (stationary.ts). This is the
// screen half: where each tracked control sits in the window, measured after
// each draw and on a timer, with the panel's own scroll taken out, so the
// person scrolling is not a move and a sibling that grows above a control
// is one.

/** Something drawn that can say where it is in the window. */
export type Measurable = { measureInWindow(callback: (x: number, y: number, width: number, height: number) => void): void };

type Placement = { id: string; view: Measurable | null; rect: string | null; since: number };

export type PhoneGestureGeometry = {
  /** A ref for one drawn control under `id`, kept by its token. */
  attach(token: object, id: string, view: Measurable | null): void
  /** The panel's own vertical scroll now. */
  setScroll(y: number): void
  /** Measure every control again. */
  sample(now: number): void
  /** True when every control under this id has kept its place for the wait (and one exists). */
  isSettled(id: string, now: number): boolean
};

export function createPhoneGestureGeometry(clock: () => number): PhoneGestureGeometry {
  const placements = new Map<object, Placement>();
  let scroll = 0;
  return {
    attach(token, id, view) {
      if (!view) {
        placements.delete(token);
        return;
      }
      const held = placements.get(token);
      if (held && held.view === view && held.id === id) return;
      placements.set(token, { id, view, rect: null, since: clock() });
    },
    setScroll(y) {
      scroll = y;
    },
    sample(now) {
      for (const [token, placement] of placements) {
        const view = placement.view;
        if (!view) continue;
        // The offset is read when the answer comes, which is the scroll that the measure saw.
        view.measureInWindow((x, y, width, height) => {
          if (placements.get(token) !== placement) return;
          const rect = `${Math.round(x)},${Math.round(y + scroll)},${Math.round(width)},${Math.round(height)}`;
          if (placement.rect === null) placement.rect = rect;
          else if (placement.rect !== rect) {
            placement.rect = rect;
            placement.since = now;
          }
        });
      }
    },
    isSettled(id, now) {
      let found = false;
      for (const placement of placements.values()) {
        if (placement.id !== id) continue;
        if (placement.rect === null || now - placement.since < COMPONENT_SETTLE_MS) return false;
        found = true;
      }
      return found;
    },
  };
}

/** Both halves, judged together: the one question a tap asks. */
export type PhoneGestures = {
  stability: ComponentGestureStability;
  geometry: PhoneGestureGeometry;
  clock: () => number;
};

export function createPhoneGestures(clock: () => number = () => Date.now()): PhoneGestures {
  return { stability: createComponentGestureStability(), geometry: createPhoneGestureGeometry(clock), clock };
}

/** Whether a control under `id` stood still, by the tree and on screen. */
export function isControlSettled(gestures: PhoneGestures, id: string): boolean {
  const now = gestures.clock();
  return gestures.stability.isSettled(id, now) && gestures.geometry.isSettled(id, now);
}

export const PhoneGesturesContext = createContext<PhoneGestures | null>(null);

/**
 * The ref that tracks where this control sits under `id`, while the panel
 * tracks gestures. A run of text that holds links passes every link's id: a
 * link inside a line of text cannot be measured alone, so the line stands in.
 */
export function useGestureRef(id: string | null | readonly string[]): ((view: Measurable | null) => void) | undefined {
  const gestures = useContext(PhoneGesturesContext);
  const tokens = useRef(new Map<string, object>()).current;
  const ids = id === null ? [] : typeof id === "string" ? [id] : id;
  const key = ids.join("\n");
  return useMemo(() => {
    if (!gestures || ids.length === 0) return undefined;
    const tokenOf = (each: string) => {
      let token = tokens.get(each);
      if (!token) tokens.set(each, (token = {}));
      return token;
    };
    return (view: Measurable | null) => {
      for (const each of ids) gestures.geometry.attach(tokenOf(each), each, view);
    };
    // `key` stands for the ids, so a new array with the same ids keeps the ref.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gestures, key, tokens]);
}
