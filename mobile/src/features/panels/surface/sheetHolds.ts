// When a panel's sheet shows, and which sheets are still up, apart from
// react-native, so `node --test` can pin it (`nestedSheet.ts` uses it).

/**
 * The longest that a sheet waits for one that was told to hide and has not
 * said that it is gone. It is twice as long as a sheet's slide.
 */
export const SHEET_GONE_MS = 1_000;

/**
 * Whether a sheet is visible: while it should show, though not before an
 * earlier hide of its own is over, and while a sheet inside it is up.
 */
export function sheetVisible(sheet: { shows: boolean; leaving: boolean; innerUp: boolean }): boolean {
  return (sheet.shows && !sheet.leaving) || sheet.innerUp;
}

export type SheetHolds = {
  /** A sheet shows. */
  up(sheet: object): void;
  /** It was told to hide, or it was unmounted: it lets go when it is gone, or after `SHEET_GONE_MS`. */
  leaving(sheet: object): void;
  /** It is gone. Word of an earlier close says nothing about one that shows again. */
  gone(sheet: object): void;
};

/** Counts the sheets that are up, or still on their way out, and tells whether there are any. */
export function createSheetHolds(changed: (anyUp: boolean) => void): SheetHolds {
  /** Each sheet, with its timer while it is leaving. */
  const sheets = new Map<object, ReturnType<typeof setTimeout> | null>();
  const gone = (sheet: object) => {
    const timer = sheets.get(sheet);
    if (!timer) return;
    clearTimeout(timer);
    sheets.delete(sheet);
    changed(sheets.size > 0);
  };
  return {
    up: (sheet) => {
      const timer = sheets.get(sheet);
      if (timer) clearTimeout(timer);
      sheets.set(sheet, null);
      changed(true);
    },
    leaving: (sheet) => {
      if (sheets.get(sheet)) return;
      sheets.set(sheet, setTimeout(() => gone(sheet), SHEET_GONE_MS));
      changed(true);
    },
    gone,
  };
}
