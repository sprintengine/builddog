import { createContext, useContext, useLayoutEffect, useMemo, useState } from "react";
import { Platform } from "react-native";

import { usePanelView } from "./context";
import { createSheetHolds, sheetVisible, type SheetHolds } from "./sheetHolds";

// A panel's sheets close from the inside out. When iOS is told to hide a sheet
// that has another one open over it, it takes away only the inner one. The
// outer one stays over the app, empty, and takes every touch. So a sheet hides
// only once the ones inside it are gone.
//
// A sheet that was told to hide shows again only once it is gone, too. When it
// is shown while it still slides away, iOS keeps that showing for after the
// slide. A hide that comes before then is lost, and iOS puts the sheet back
// empty, for good.

type SheetAround = { shows: boolean; holds: SheetHolds };

/** The Dialog or Drawer that a component is drawn in, which provides it around its children. */
export const SheetAroundContext = createContext<SheetAround | null>(null);

/**
 * Whether one of a panel's sheets is visible. `wanted` is its own reason to
 * show. It also needs the view and every sheet around it to show, and an
 * earlier hide to be over. It stays while a sheet inside it is up. `onDismiss`
 * goes on the sheet.
 */
export function useNestedSheet(wanted: boolean): { visible: boolean; onDismiss: () => void; inside: SheetAround } {
  const view = usePanelView();
  const around = useContext(SheetAroundContext);
  const outer = around?.holds;
  const [innerUp, setInnerUp] = useState(false);
  const [holds] = useState(() => createSheetHolds(setInnerUp));
  const [leaving, setLeaving] = useState(false);
  const [own] = useState(() => createSheetHolds(setLeaving));
  const shows = wanted && view.sheets && !view.inert && (around?.shows ?? true);
  const visible = sheetVisible({ shows, leaving, innerUp });
  useLayoutEffect(() => {
    if (!visible) return;
    outer?.up(holds);
    return () => {
      outer?.leaving(holds);
      // Android's sheets go at once and never report it.
      if (Platform.OS === "ios") own.leaving(holds);
      else outer?.gone(holds);
    };
  }, [visible, outer, own, holds]);
  const inside = useMemo(() => ({ shows: shows && !leaving, holds }), [shows, leaving, holds]);
  const onDismiss = () => {
    own.gone(holds);
    outer?.gone(holds);
  };
  return { visible, onDismiss, inside };
}
