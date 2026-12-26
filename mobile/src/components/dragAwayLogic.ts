// A sheet pulled down or a toast swiped off, as rules: when a touch is a drag
// rather than a tap, how far the panel follows the finger, and whether lifting
// it there puts the panel away. Kept free of React Native so that the
// regression suite runs the same rules the panels do (`BottomSheet.tsx`,
// `Toast.tsx`).

/** How far a finger moves before a touch is a drag and not a tap. */
export const DRAG_START = 6;
/** A lift faster than this (px/ms) throws the panel away, wherever it is. */
export const DRAG_FLING_VELOCITY = 0.7;
/** Past this share of its own size a panel goes when it is let go. */
export const DRAG_AWAY_SHARE = 0.35;
/** The wrong way, a drag meets this much give and no more. */
export const DRAG_GIVE = 12;

/** Whether a move is a drag down the screen. */
export const dragsDown = (dx: number, dy: number): boolean => dy > DRAG_START && dy > Math.abs(dx);

/** Whether a move is a drag to either side. */
export const dragsAcross = (dx: number, dy: number): boolean =>
  Math.abs(dx) > DRAG_START && Math.abs(dx) > Math.abs(dy);

/** Where a sheet sits for a drag of `dy`: with the finger going down, hardly at all going up. */
export const sheetOffset = (dy: number): number => (dy >= 0 ? dy : Math.max(-DRAG_GIVE, dy / 6));

/** Whether a sheet of `height` let go at `dy`, moving at `vy`, goes. */
export const sheetGoes = (dy: number, vy: number, height: number): boolean =>
  dy > 0 && (vy >= DRAG_FLING_VELOCITY || (height > 0 && dy >= height * DRAG_AWAY_SHARE && vy > -DRAG_FLING_VELOCITY));

/**
 * Which way a toast of `width` let go at `dx`, moving at `vx`, goes: -1 to the
 * left, 1 to the right, 0 back to where it was. A flick against the drag
 * brings it back.
 */
export function toastGoes(dx: number, vx: number, width: number): -1 | 0 | 1 {
  if (dx === 0) return 0;
  const side = dx > 0 ? 1 : -1;
  const speed = vx * side;
  if (speed >= DRAG_FLING_VELOCITY) return side;
  if (speed <= -DRAG_FLING_VELOCITY) return 0;
  return width > 0 && Math.abs(dx) >= width * DRAG_AWAY_SHARE ? side : 0;
}
