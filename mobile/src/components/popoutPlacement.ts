// Where a pop-out stands: just above the button that opened it, lined up with
// one of its edges, inside the screen's margins. Pure, so that the regression
// suite reads the same rules that the pop-out is drawn by. Every measure is in
// points from the top left of the screen that the pop-out is drawn in.

/** The room between the pop-out and its button. */
export const POPOUT_GAP = 8;
/** The room kept between the pop-out and the screen's edges, past the safe area. */
export const POPOUT_MARGIN = 12;
/** A pop-out stays a small thing over the screen, however tall the screen is. */
export const POPOUT_MAX_HEIGHT = 440;
/** Below this height the foot scrolls with the rows, so that the rows keep some room. */
const FOOT_STAYS_FROM = 360;
/** Below this height the top scrolls with them too. */
const HEAD_STAYS_FROM = 240;

export type PopoutRect = { x: number; y: number; width: number; height: number };

export type PopoutPlacement = {
  left: number;
  /** From the screen's bottom edge, so that a pop-out that grows does it upwards. */
  bottom: number;
  width: number;
  maxHeight: number;
};

export function placePopout(input: {
  button: PopoutRect;
  screen: { width: number; height: number };
  insets: { top: number; left: number; right: number };
  /** The edge of the button that the pop-out lines up with. */
  align: "left" | "right";
  width: number;
}): PopoutPlacement {
  const { button, screen, insets, align } = input;
  const from = insets.left + POPOUT_MARGIN;
  const to = screen.width - insets.right - POPOUT_MARGIN;
  const width = Math.min(input.width, Math.max(0, to - from));
  const wanted = align === "left" ? button.x : button.x + button.width - width;
  const room = button.y - POPOUT_GAP - insets.top - POPOUT_MARGIN;
  return {
    left: Math.max(from, Math.min(wanted, to - width)),
    bottom: screen.height - button.y + POPOUT_GAP,
    width,
    maxHeight: Math.max(0, Math.min(POPOUT_MAX_HEIGHT, room)),
  };
}

/** Which of the pop-out's top and foot stay put while its rows scroll. */
export function popoutParts(maxHeight: number): { headStays: boolean; footStays: boolean } {
  return { headStays: maxHeight >= HEAD_STAYS_FROM, footStays: maxHeight >= FOOT_STAYS_FROM };
}
