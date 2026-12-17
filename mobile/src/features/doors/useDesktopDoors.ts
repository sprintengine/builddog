import { useCallback, useMemo, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";

import type { MobileSession } from "../../api/types";
import type { PhoneDoor } from "./doorLogic";
import { useDoorSource } from "./DoorSourceContext";

/** One door of one paired desktop, as Settings lists it. */
export type DesktopDoor = { session: MobileSession; door: PhoneDoor };

/**
 * The doors of every paired desktop, read each time the screen comes into
 * view, in the order of the desktops and then of each desktop's rail. A
 * desktop that does not answer keeps the doors it listed last.
 */
export function useDesktopDoors(sessions: MobileSession[]): DesktopDoor[] {
  const source = useDoorSource();
  // The same desktops from one session read to the next: a status or a
  // last-seen stamp moving is no reason to ask them again.
  const reach = sessions.map((session) => [session.deviceId, session.baseUrl, session.deviceToken].join("\u0000")).join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const desktops = useMemo(() => sessions, [reach]);
  const [doors, setDoors] = useState<Record<string, PhoneDoor[]>>({});

  useFocusEffect(
    useCallback(() => {
      let live = true;
      for (const session of desktops)
        void source.list(session).then((listed) => {
          if (live && listed.ok && listed.data)
            setDoors((current) => ({ ...current, [session.deviceId]: listed.data! }));
        });
      return () => {
        live = false;
      };
    }, [desktops, source]),
  );

  return useMemo(
    () => desktops.flatMap((session) => (doors[session.deviceId] ?? []).map((door) => ({ session, door }))),
    [desktops, doors],
  );
}
