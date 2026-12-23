// Which sheets inside a sheet are still up, apart from react-native, so
// `node --test` can pin it (`nestedSheet.ts` uses it in a sheet).

/**
 * The longest that a sheet waits for one inside it that was told to hide and
 * has not said that it is gone. It is twice as long as a sheet's slide.
 */
export const SHEET_GONE_MS = 1_000;

export type SheetHolds = {
  /** An inner sheet shows. */
  up(inner: object): void;
  /** It was told to hide, or it was unmounted: it lets go when it is gone, or after `SHEET_GONE_MS`. */
  leaving(inner: object): void;
  /** It is gone. Word of an earlier close says nothing about one that shows again. */
  gone(inner: object): void;
};

/** Counts the sheets that are up inside one sheet, and tells it whether there are any. */
export function createSheetHolds(changed: (anyUp: boolean) => void): SheetHolds {
  /** Each inner sheet, with its timer while it is leaving. */
  const inside = new Map<object, ReturnType<typeof setTimeout> | null>();
  const gone = (inner: object) => {
    const timer = inside.get(inner);
    if (!timer) return;
    clearTimeout(timer);
    inside.delete(inner);
    changed(inside.size > 0);
  };
  return {
    up: (inner) => {
      const timer = inside.get(inner);
      if (timer) clearTimeout(timer);
      inside.set(inner, null);
      changed(true);
    },
    leaving: (inner) => {
      if (inside.get(inner) === null) inside.set(inner, setTimeout(() => gone(inner), SHEET_GONE_MS));
    },
    gone,
  };
}
