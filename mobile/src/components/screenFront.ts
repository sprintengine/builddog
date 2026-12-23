// The slide that brings a screen to the front, apart from react-native, so
// `node --test` can pin it (`useScreenFront.ts` reads it in a screen).

/** A screen's slide, and that of a sheet which leaves at the same time, with a little to spare. */
export const SCREEN_SLIDE_MS = 500;

/** How much of the slide is left at `now`, on a screen that came to the front at `cameAt`. */
export function slideLeft(now: number, cameAt: number): number {
  return Math.min(SCREEN_SLIDE_MS, Math.max(0, cameAt + SCREEN_SLIDE_MS - now));
}
