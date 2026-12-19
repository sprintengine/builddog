import type { StudioClient } from "../../../packages/client-runtime/src/public";
import {
  STUDIO_EXTENSION_FRAMES_CAPABILITY,
  studioGrantAllows,
} from "../../../packages/studio-protocol/src/public";
import { copy } from "../../../src/shared/copy";
import type { SanitizedSvg } from "../components/document/rich/svgSanitizer";
import type { DoorStudio } from "../features/doors/doorHost";
import { doorsOf, readRailIcon, type PhoneDoor } from "../features/doors/doorLogic";
import {
  carriedEnvironmentOf,
  desktopStudio,
  holdCarriedForRead,
  studioFailure,
  type DesktopStudioOptions,
  type DesktopTarget,
} from "./desktopStudio";
import type { ApiResult } from "./types";

// The doors of a paired desktop's extensions, on the Studio protocol that
// every client speaks (desktopStudio.ts). The phone is one more client of the
// desktop's extension frames, as a paired desktop window is
// (src/renderer/src/studio/extensionFrameStudio.ts): it lists the doors
// (`extension.contributions`), reads a door's rail glyph
// (`extension.content`), asks for a door's document (`extension.frame`),
// and passes each host call that the door's frame makes (`extension.call`),
// with the frame's pushes and the desktop's events followed on the same
// connection. The desktop holds every call to the extension's approval and to
// this phone's pairing. Nothing here is decided by the fact that this is a
// phone.
//
// The same calls reach the doors of a desktop's WSL distributions and SSH
// machines, when the target names one (`machine`): the desktop carries the
// connection to the server there, which hosts its own extensions and answers
// for them. An extension of the same id on the desktop and on one of its
// machines is two extensions, so everything that is kept here is kept by the
// server that it came from. A machine's connection is open only while it is
// used: a list or a glyph holds it for its read and a moment after, and an
// open door holds it while the door is on screen (`holdCarriedStudio`).

/** How a door's list or glyph is read. */
export type DoorReadOptions = DesktopStudioOptions & {
  /** How long a machine's connection stays open after the read; `CARRIED_LINGER_MS` unless given. */
  lingerMs?: number;
  /** What a list that took too long says; the desktop's words unless given, such as a machine's own. */
  didNotAnswer?: string;
};

const LIST_TIMEOUT_MS = 15_000;

/** Whether this desktop draws its extensions' frames for this pairing. */
export function servesDoors(client: Pick<StudioClient, "supports" | "welcome">): boolean {
  return (
    client.supports(STUDIO_EXTENSION_FRAMES_CAPABILITY) &&
    ["extension.contributions", "extension.frame", "extension.call"].every((method) =>
      studioGrantAllows(client.welcome.grant, method),
    )
  );
}

/** The doors of the desktop's extensions. A desktop that draws none for this pairing is answered with none. */
export async function listDoors(target: DesktopTarget, options: DoorReadOptions = {}): Promise<ApiResult<PhoneDoor[]>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const release = holdCarriedForRead(target, options.lingerMs);
  try {
    const data = await Promise.race([
      desktopStudio(target, options).then(async (client) =>
        servesDoors(client) ? doorsOf(await client.request("extension.contributions", {})) : [],
      ),
      new Promise<never>((_resolve, reject) => {
        const silence = options.didNotAnswer ?? copy.phone.api.tailnetControlClient.theDesktopDidNotAnswer;
        timer = setTimeout(() => reject(new Error(silence)), LIST_TIMEOUT_MS);
      }),
    ]);
    return { ok: true, data };
  } catch (error) {
    const failed = studioFailure(error);
    return { ok: false, errorCode: failed.errorCode, message: failed.message };
  } finally {
    clearTimeout(timer);
    release();
  }
}

// One read per glyph and revision of its extension, on the server that hosts
// it. A failed read is forgotten, so the next time the glyph is drawn it is
// asked for again.
const railIcons = new Map<string, Promise<SanitizedSvg | null>>();

/** A door's rail glyph, ready to draw, or null when the desktop does not serve one. */
export function doorRailIcon(target: DesktopTarget, door: PhoneDoor, options: DoorReadOptions = {}): Promise<SanitizedSvg | null> {
  if (!door.railIcon) return Promise.resolve(null);
  const key = JSON.stringify([
    target.baseUrl,
    target.deviceToken,
    carriedEnvironmentOf(target),
    door.extensionId,
    door.doorId,
    door.revision,
  ]);
  let icon = railIcons.get(key);
  if (!icon) {
    const release = holdCarriedForRead(target, options.lingerMs);
    icon = desktopStudio(target, options)
      .then((client) => client.request("extension.content", { moduleId: door.extensionId, kind: "railIcon", id: door.doorId }))
      .then(readRailIcon, () => null)
      .then((read) => {
        if (read === null) railIcons.delete(key);
        return read;
      })
      .finally(release);
    railIcons.set(key, icon);
  }
  return icon;
}

/** A fresh id for each host call, which names it in the desktop's audit. */
function commandId(): string {
  return `door-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * The desktop's Studio as a door's frame reaches it, over the phone's one
 * connection there. A push is followed once the connection is open, and the
 * client follows it again on each new connection. A machine's connection is
 * opened only while the door holds it (`holdCarriedStudio`).
 */
export function doorStudio(target: DesktopTarget, options: DesktopStudioOptions = {}): DoorStudio {
  const client = () => desktopStudio(target, options);
  const follow = (start: (opened: StudioClient) => () => void): (() => void) => {
    let stop: (() => void) | null = null;
    let ended = false;
    client().then(
      (opened) => {
        if (!ended) stop = start(opened);
      },
      () => undefined,
    );
    return () => {
      ended = true;
      stop?.();
    };
  };
  return {
    frame: async (request) => (await client()).request("extension.frame", request),
    onDoorNav: (moduleId, doorId, deliver) =>
      follow((opened) => opened.subscribe("extension.doorNav", { moduleId, doorId }, { onPayload: (heard) => deliver(heard.nav) })),
    async call(request) {
      try {
        return await (await client()).request("extension.call", { ...request, commandId: commandId() });
      } catch (error) {
        return { ok: false, code: "unavailable", message: studioFailure(error).message };
      }
    },
    onEvents: (moduleId, listener) =>
      follow((opened) => opened.subscribe("extension.events", { moduleId }, { onPayload: listener })),
    onStudioEvents: (moduleId, event, deliver) =>
      follow((opened) =>
        opened.subscribe("extension.studioEvents", { moduleId, event }, { onPayload: (heard) => deliver(heard.payload) }),
      ),
    onSettingsChanged: (listener) =>
      follow((opened) =>
        opened.subscribe("extension.settingsChanged", {}, { onPayload: (changed) => listener(changed.moduleId) }),
      ),
  };
}
