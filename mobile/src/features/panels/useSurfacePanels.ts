import { useEffect, useState } from "react";

import { studioTargetOf } from "../../api/desktopStudio";
import { listSurfacePanels } from "../../api/surfacePanels";
import type { MobileSession } from "../../api/types";
import type { PhonePanel } from "./panelLogic";

/**
 * The surface panels of a paired desktop's extensions, read each time `active`
 * turns on (the chat's page opening), so a panel that an extension added
 * since shows. None while unread, and none when the desktop serves none or
 * the pairing may not see them.
 */
export function useSurfacePanels(session: MobileSession | undefined, active: boolean): PhonePanel[] {
  const [panels, setPanels] = useState<PhonePanel[]>([]);
  const baseUrl = session?.baseUrl;
  const deviceToken = session?.deviceToken;
  useEffect(() => {
    if (!active || !baseUrl || !deviceToken) return;
    let live = true;
    void listSurfacePanels(studioTargetOf({ baseUrl, deviceToken })).then((result) => {
      if (live && result.ok) setPanels(result.data ?? []);
    });
    return () => {
      live = false;
    };
  }, [active, baseUrl, deviceToken]);
  return panels;
}
