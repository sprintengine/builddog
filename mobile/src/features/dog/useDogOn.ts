import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { dogOffered, watchDogOn } from "../../api/dogChat";
import { desktopStudio, desktopWelcome, onDesktopWelcome, studioTargetOf, type DesktopTarget } from "../../api/desktopStudio";
import type { MobileSession } from "../../api/types";

/** Whether the desktop's Studio, by its latest welcome, offers Dog to this pairing. */
function useDogOffered(target: DesktopTarget | null): boolean {
  const baseUrl = target?.baseUrl;
  const deviceToken = target?.deviceToken;
  // Kept for the desktop, so that each drawing does not subscribe again.
  const studio = useMemo(
    () => (baseUrl !== undefined && deviceToken !== undefined ? studioTargetOf({ baseUrl, deviceToken }) : null),
    [baseUrl, deviceToken],
  );
  const subscribe = useCallback(
    (changed: () => void) => (studio ? onDesktopWelcome(studio, changed) : () => {}),
    [studio],
  );
  const welcome = useSyncExternalStore(subscribe, () => (studio ? desktopWelcome(studio) : null));
  useEffect(() => {
    if (baseUrl === undefined || deviceToken === undefined || welcome) return;
    // Only to hear its welcome: a desktop that cannot be reached shows no Dog.
    desktopStudio(studioTargetOf({ baseUrl, deviceToken })).catch(() => undefined);
  }, [baseUrl, deviceToken, welcome]);
  return dogOffered(welcome);
}

/**
 * Whether Dog is offered to this phone by a desktop and is turned on there. A
 * pairing that was revoked has no Dog, and neither has a chat's container.
 */
export function useDogOn(session: MobileSession | null): boolean {
  const usable = session && session.status !== "revoked" && !session.container ? session : null;
  const offered = useDogOffered(usable);
  const baseUrl = usable?.baseUrl;
  const deviceToken = usable?.deviceToken;
  const [on, setOn] = useState(false);
  useEffect(() => {
    setOn(false);
    if (!offered || baseUrl === undefined || deviceToken === undefined) return;
    return watchDogOn({ baseUrl, deviceToken }, setOn);
  }, [offered, baseUrl, deviceToken]);
  return usable !== null && offered && on;
}
