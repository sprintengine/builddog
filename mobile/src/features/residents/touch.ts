import type { ComputerInput } from "../../../../packages/studio-protocol/src/public";

// How fingers on the picture of an agent's page become what the page is sent.
//
// The page's picture is fitted into the space on the screen, and the person
// may zoom that picture. One finger works on the page while the person has
// control: a tap is a click, a press that is held is a right click, and a drag
// scrolls. Two fingers move and zoom the picture, and the page is told nothing.
// Without control, one finger moves the picture.
//
// Pure, with no React Native, so the regression suite reads the same rules.

export type Size = { width: number; height: number };
export type Point = { x: number; y: number };

/** How the fitted picture is enlarged and moved, about its top left corner. */
export type Zoom = { scale: number; x: number; y: number };
export const NO_ZOOM: Zoom = { scale: 1, x: 0, y: 0 };
const MAX_SCALE = 6;

/** Where the page's picture stands in the space, before any zoom. */
export function fitted(frame: Size, space: Size): Zoom {
  if (frame.width <= 0 || frame.height <= 0) return NO_ZOOM;
  const scale = Math.min(space.width / frame.width, space.height / frame.height);
  return { scale, x: (space.width - frame.width * scale) / 2, y: (space.height - frame.height * scale) / 2 };
}

/** A point on the screen in the page's own pixels, or null beside the page. */
export function pagePoint(point: Point, frame: Size, space: Size, zoom: Zoom): Point | null {
  const fit = fitted(frame, space);
  if (fit.scale <= 0) return null;
  const x = ((point.x - zoom.x) / zoom.scale - fit.x) / fit.scale;
  const y = ((point.y - zoom.y) / zoom.scale - fit.y) / fit.scale;
  if (x < 0 || y < 0 || x > frame.width || y > frame.height) return null;
  return { x: Math.min(Math.round(x), frame.width - 1), y: Math.min(Math.round(y), frame.height - 1) };
}

/** The zoom held to its limits, so that the picture never leaves the space. */
export function heldZoom(zoom: Zoom, frame: Size, space: Size): Zoom {
  const scale = Math.min(MAX_SCALE, Math.max(1, zoom.scale));
  const fit = fitted(frame, space);
  const along = (offset: number, start: number, length: number, room: number) => {
    const drawn = length * fit.scale * scale;
    // Narrower than the space, it stands in the middle. Wider, an edge never comes inside.
    if (drawn <= room) return (room - drawn) / 2 - start * scale;
    return Math.min(-start * scale, Math.max(room - drawn - start * scale, offset));
  };
  return {
    scale,
    // Adding nothing turns a minus zero into a plain one.
    x: along(zoom.x, fit.x, frame.width, space.width) + 0,
    y: along(zoom.y, fit.y, frame.height, space.height) + 0,
  };
}

/** How far a finger may move and still be a tap. */
export const TAP_SLOP = 10;
/** How long a finger rests before it is a right click. */
export const HOLD_MS = 500;

export type Touching =
  | { kind: "none" }
  /** One finger down that has not moved: a tap, or a hold, to be. */
  | { kind: "press"; from: Point }
  | { kind: "drag"; at: Point; from: Point }
  | { kind: "pinch"; middle: Point; apart: number }
  /** What the fingers did is over, and nothing more comes of them until all are lifted. */
  | { kind: "spent" };

export const NOT_TOUCHING: Touching = { kind: "none" };

export type TouchContext = { frame: Size; space: Size; zoom: Zoom; control: boolean };
export type TouchStep = { touching: Touching; zoom: Zoom; events: ComputerInput[] };

function click(at: Point, button: "left" | "right"): ComputerInput[] {
  return [
    { kind: "pointer", type: "move", ...at },
    { kind: "pointer", type: "down", ...at, button, clicks: 1 },
    { kind: "pointer", type: "up", ...at, button, clicks: 1 },
  ];
}

const middleOf = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
const apartOf = (a: Point, b: Point) => Math.max(1, Math.hypot(a.x - b.x, a.y - b.y));

/** Fingers went down or moved. `fingers` is where each one is now. */
export function touched(touching: Touching, fingers: readonly Point[], context: TouchContext): TouchStep {
  const { frame, space, zoom, control } = context;
  const still = (next: Touching): TouchStep => ({ touching: next, zoom, events: [] });
  const [first, second] = fingers;
  if (!first) return still(touching);
  if (second) {
    const middle = middleOf(first, second);
    const apart = apartOf(first, second);
    if (touching.kind !== "pinch") return still({ kind: "pinch", middle, apart });
    const scale = Math.min(MAX_SCALE, Math.max(1, zoom.scale * (apart / touching.apart)));
    const grown = scale / zoom.scale;
    return {
      touching: { kind: "pinch", middle, apart },
      // The point of the picture that was between the fingers stays between them.
      zoom: heldZoom(
        {
          scale,
          x: middle.x - (touching.middle.x - zoom.x) * grown,
          y: middle.y - (touching.middle.y - zoom.y) * grown,
        },
        frame,
        space,
      ),
      events: [],
    };
  }
  switch (touching.kind) {
    case "none":
      return still({ kind: "press", from: first });
    case "press":
      if (Math.hypot(first.x - touching.from.x, first.y - touching.from.y) <= TAP_SLOP) return still(touching);
      return dragged(touching.from, touching.from, first);
    case "drag":
      return dragged(touching.from, touching.at, first);
    // One of two fingers was lifted: the other does not start to scroll the page.
    case "pinch":
      return still({ kind: "spent" });
    case "spent":
      return still(touching);
  }

  function dragged(from: Point, before: Point, at: Point): TouchStep {
    const moved = { x: at.x - before.x, y: at.y - before.y };
    const next: Touching = { kind: "drag", from, at };
    if (!control)
      return {
        touching: next,
        zoom: heldZoom({ ...zoom, x: zoom.x + moved.x, y: zoom.y + moved.y }, frame, space),
        events: [],
      };
    const on = pagePoint(from, frame, space, zoom);
    if (!on) return still(next);
    // The page follows the finger, so it scrolls the other way, by the page's own pixels.
    const unit = fitted(frame, space).scale * zoom.scale;
    return {
      touching: next,
      zoom,
      events: [{ kind: "wheel", ...on, dx: -moved.x / unit, dy: -moved.y / unit }],
    };
  }
}

/** One finger rested where it went down for `HOLD_MS`. */
export function held(touching: Touching, context: TouchContext): TouchStep {
  if (touching.kind !== "press" || !context.control) return { touching, zoom: context.zoom, events: [] };
  const on = pagePoint(touching.from, context.frame, context.space, context.zoom);
  return { touching: { kind: "spent" }, zoom: context.zoom, events: on ? click(on, "right") : [] };
}

/** The last finger was lifted. */
export function lifted(touching: Touching, context: TouchContext): TouchStep {
  const on =
    touching.kind === "press" && context.control
      ? pagePoint(touching.from, context.frame, context.space, context.zoom)
      : null;
  return { touching: NOT_TOUCHING, zoom: context.zoom, events: on ? click(on, "left") : [] };
}

/** Events waiting to be sent, with scrolling at one place added up, so that a fast finger sends a few and not hundreds. */
export function queued(waiting: readonly ComputerInput[], more: readonly ComputerInput[]): ComputerInput[] {
  const out = [...waiting];
  for (const event of more) {
    const last = out[out.length - 1];
    if (event.kind === "wheel" && last?.kind === "wheel" && last.x === event.x && last.y === event.y)
      out[out.length - 1] = { ...last, dx: last.dx + event.dx, dy: last.dy + event.dy };
    else out.push(event);
  }
  return out;
}

/** The width to ask for pictures at: the screen's own pixels, within what the protocol takes. */
export function frameWidth(points: number, pixelRatio: number, limits: { min: number; max: number }): number {
  return Math.min(limits.max, Math.max(limits.min, Math.round(points * pixelRatio)));
}
