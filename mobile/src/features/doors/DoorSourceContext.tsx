import { createContext, useContext } from "react";

import { doorRailIcon, doorStudio, listDoors } from "../../api/extensionDoors";
import { studioTargetOf } from "../../api/desktopStudio";
import type { ApiResult, MobileSession } from "../../api/types";
import type { SanitizedSvg } from "../../components/document/rich/svgSanitizer";
import type { DoorStudio } from "./doorHost";
import type { PhoneDoor } from "./doorLogic";

/**
 * Where the doors come from: the desktop's Studio, unless the screenshot
 * harness hands in a fixture desktop of the same shape.
 */
export interface DoorSource {
  list(session: MobileSession): Promise<ApiResult<PhoneDoor[]>>;
  railIcon(session: MobileSession, door: PhoneDoor): Promise<SanitizedSvg | null>;
  studio(session: MobileSession): DoorStudio;
}

// A door belongs to the desktop itself, never to one of its chat containers.
const desktopOf = (session: MobileSession) => studioTargetOf({ baseUrl: session.baseUrl, deviceToken: session.deviceToken });

const desktopDoorSource: DoorSource = {
  list: (session) => listDoors(desktopOf(session)),
  railIcon: (session, door) => doorRailIcon(desktopOf(session), door),
  studio: (session) => doorStudio(desktopOf(session)),
};

export const DoorSourceContext = createContext<DoorSource>(desktopDoorSource);

export function useDoorSource(): DoorSource {
  return useContext(DoorSourceContext);
}
