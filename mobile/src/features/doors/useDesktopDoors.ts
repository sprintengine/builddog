import { useCallback, useMemo, useState } from "react";
import { useFocusEffect } from "@react-navigation/native";

import type { SharedPlaces } from "../../../../packages/studio-protocol/src/public";
import type { MobileSession } from "../../api/types";
import type { PhoneDoor } from "./doorLogic";
import { useDoorSource } from "./DoorSourceContext";
import { doorOriginKey, doorOriginsOf, type DoorMachine } from "./machineDoors";

/**
 * One door, as Settings lists it: of a paired desktop, and of one of its WSL
 * distributions or SSH machines when `machine` names one.
 */
export type DesktopDoor = { session: MobileSession; machine: DoorMachine | null; door: PhoneDoor };

/**
 * The doors of every paired desktop and of its machines (machineDoors.ts),
 * read each time the screen comes into view, in the order of the desktops,
 * each desktop's own doors before its machines', and then of each rail. A
 * desktop that does not answer keeps the doors it listed last. A machine that
 * does not answer shows none, since the desktop does not start a server that
 * is stopped, and its doors could not be opened.
 */
export function useDesktopDoors(sessions: MobileSession[], shared: SharedPlaces | null): DesktopDoor[] {
  const source = useDoorSource();
  const all = useMemo(() => doorOriginsOf(sessions, shared), [sessions, shared]);
  // The same places from one session read to the next: a status or a
  // last-seen stamp moving is no reason to ask them again.
  const reach = all
    .map(({ session, machine }) =>
      [session.deviceId, session.baseUrl, session.deviceToken, machine?.environmentId ?? "", machine?.name ?? ""].join("\u0000"),
    )
    .join("\n");
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const origins = useMemo(() => all, [reach]);
  const [doors, setDoors] = useState<Record<string, PhoneDoor[]>>({});

  useFocusEffect(
    useCallback(() => {
      let live = true;
      for (const origin of origins)
        void source.list(origin).then((listed) => {
          if (!live) return;
          const key = doorOriginKey(origin);
          if (listed.ok && listed.data) setDoors((current) => ({ ...current, [key]: listed.data! }));
          else if (origin.machine) setDoors((current) => ({ ...current, [key]: [] }));
        });
      return () => {
        live = false;
      };
    }, [origins, source]),
  );

  return useMemo(
    () =>
      origins.flatMap((origin) =>
        (doors[doorOriginKey(origin)] ?? []).map((door) => ({ session: origin.session, machine: origin.machine, door })),
      ),
    [origins, doors],
  );
}
