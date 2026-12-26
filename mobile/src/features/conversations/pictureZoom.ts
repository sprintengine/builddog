// How a picture held in two fingers moves: where it is after a pinch, a drag
// or a double tap. Points are measured from the middle of the frame. No
// react-native import, so `node --test` can pin it.

export type Point = { x: number; y: number };
export type Size = { width: number; height: number };
/** How far the picture is from its own place, and how much larger. */
export type Zoom = { scale: number; x: number; y: number };

export const WHOLE: Zoom = { scale: 1, x: 0, y: 0 };
/** As far as the picture goes, the same as the iPhone's own zoom here. */
export const MAX_ZOOM = 5;
/** What a double tap goes to: close enough to read a screenshot's text. */
export const TAP_ZOOM = 2.5;

/** The size a whole picture is drawn at in its frame. */
export function drawnSize(natural: Size | null, frame: Size): Size {
  if (!natural || !(natural.width > 0) || !(natural.height > 0)) return frame;
  const fit = Math.min(frame.width / natural.width, frame.height / natural.height);
  return { width: natural.width * fit, height: natural.height * fit };
}

/** Its edges never come inside the frame's, so it cannot be dragged out of sight. */
function kept(zoom: Zoom, drawn: Size, frame: Size): Zoom {
  const within = (at: number, size: number, room: number) => {
    const most = Math.max(0, (size * zoom.scale - room) / 2);
    return Math.min(most, Math.max(-most, at)) || 0;
  };
  return { scale: zoom.scale, x: within(zoom.x, drawn.width, frame.width), y: within(zoom.y, drawn.height, frame.height) };
}

/**
 * The picture once the fingers' middle went from `from` to `to` and they
 * spread by `spread`: what was under them stays under them. One finger is a
 * drag, with a spread of 1.
 */
export function moved(start: Zoom, from: Point, to: Point, spread: number, drawn: Size, frame: Size): Zoom {
  const scale = Math.min(MAX_ZOOM, Math.max(1, start.scale * spread));
  const by = scale / start.scale;
  return kept({ scale, x: to.x - (from.x - start.x) * by, y: to.y - (from.y - start.y) * by }, drawn, frame);
}

/** A double tap goes closer to where it was made, and back from any zoom. */
export function doubleTapped(now: Zoom, at: Point, drawn: Size, frame: Size): Zoom {
  return now.scale > 1.01 ? WHOLE : moved(WHOLE, at, at, TAP_ZOOM, drawn, frame);
}

/** The middle of the fingers, and how far apart the first two are; 0 for one. */
export function fingers(touches: readonly Point[]): { middle: Point; apart: number } {
  const [a, b] = touches;
  if (!a) return { middle: { x: 0, y: 0 }, apart: 0 };
  if (!b) return { middle: a, apart: 0 };
  return { middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, apart: Math.hypot(a.x - b.x, a.y - b.y) };
}
