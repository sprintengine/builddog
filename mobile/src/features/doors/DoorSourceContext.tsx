import { createContext, useContext } from "react";

import { copy } from "../../../../src/shared/copy";
import { holdCarriedStudio } from "../../api/desktopStudio";
import { doorRailIcon, doorStudio, listDoors } from "../../api/extensionDoors";
import type { ApiResult } from "../../api/types";
import type { SanitizedSvg } from "../../components/document/rich/svgSanitizer";
import type { DoorStudio } from "./doorHost";
import type { PhoneDoor } from "./doorLogic";
import { doorTargetOf, type DoorOrigin } from "./machineDoors";

/**
 * Where the doors come from: the Studio of the desktop, or of one of its
 * machines, unless the screenshot harness hands in a fixture desktop of the
 * same shape.
 */
export interface DoorSource {
  list(origin: DoorOrigin): Promise<ApiResult<PhoneDoor[]>>;
  railIcon(origin: DoorOrigin, door: PhoneDoor): Promise<SanitizedSvg | null>;
  studio(origin: DoorOrigin): DoorStudio;
  /**
   * Hold the connection that an open door uses until the returned release is
   * called. A machine's connection is open only while something holds it.
   */
  hold(origin: DoorOrigin): () => void;
}

// A door belongs to the desktop itself or to one of its WSL distributions and
// SSH machines, never to one of its chat containers (`doorTargetOf`).
const desktopDoorSource: DoorSource = {
  list: (origin) =>
    listDoors(doorTargetOf(origin), origin.machine ? { didNotAnswer: copy.phone.doors.onMachine.didNotAnswer(origin.machine.name) } : {}),
  railIcon: (origin, door) => doorRailIcon(doorTargetOf(origin), door),
  studio: (origin) => doorStudio(doorTargetOf(origin)),
  hold: (origin) => holdCarriedStudio(doorTargetOf(origin)),
};

export const DoorSourceContext = createContext<DoorSource>(desktopDoorSource);

export function useDoorSource(): DoorSource {
  return useContext(DoorSourceContext);
}
