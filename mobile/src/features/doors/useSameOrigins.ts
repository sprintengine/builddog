import { useMemo } from "react";

import type { MobileSession } from "../../api/types";
import { doorOriginKey, doorOriginName, type DoorOrigin } from "./machineDoors";

/** An origin of a door, with the pairing that reaches it. */
export type SessionOrigin = DoorOrigin & { session: MobileSession };

export const NO_ORIGINS: readonly SessionOrigin[] = [];

/**
 * The same array while it names the same servers. A pairing is read again
 * whenever its status or its last-seen stamp moves, which is no reason to ask
 * a server for its doors again, or to draw a door again.
 */
export function useSameOrigins(origins: readonly SessionOrigin[]): readonly SessionOrigin[] {
  const reach = origins
    .map((origin) => [doorOriginKey(origin), origin.session.baseUrl, origin.session.deviceToken, doorOriginName(origin)].join("\u0000"))
    .join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  return useMemo(() => origins, [reach]);
}
