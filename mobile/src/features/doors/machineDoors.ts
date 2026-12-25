import type { SharedPlaces } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import { sharedPlacesOf } from "../../../../src/shared/shared-places";
import { tailnetDeviceIsOwners } from "../../../../src/shared/tailnet";
import type { DesktopTarget } from "../../api/desktopStudio";
import type { MobileSession } from "../../api/types";
import { machineChatDeviceId } from "../conversations/machineChats";
import type { PhoneDoor } from "./doorLogic";

// Where the phone's doors come from, and how they are put together into one
// list (docs/decisions/0002-one-door-for-each-extension.md).
//
// Every BuildDog server hosts its own extensions. The phone reaches each
// paired desktop, and each desktop's WSL distributions and SSH machines,
// which the desktop carries the phone's connection to, as it does for a chat
// container: the ticket names the server's environment id, and every call for
// one of its doors goes over that carried connection. Each of these servers is
// an origin of doors.
//
// The phone learns the machines from the shared list of places, which it reads
// only through an owner's own pairing, and the desktop carries only an owner's
// device there. A WSL distribution is matched to its desktop by `via`, the
// desktop that runs it, and an SSH machine by `addedBy`, the desktop that
// added it. A chat container is left out, as the desktop's window leaves it
// out, since it carries a copy of the desktop's own extensions.
//
// The phone shows one door for each extension and door, drawn from every
// origin of the owner's own that has it, with the door's own title. A surface
// door is merged from all of them (DoorScreen.tsx). A frame door cannot be
// merged, since its page is the extension's own code, so it stays one door for
// each origin, named for its machine ("Tasks on Ubuntu"). The exception is a
// frame door whose worker sets its list (`sidebarFromWorker`): it is one door,
// whose list joins every origin's rows, and whose page is the chosen row's
// origin's. A door of a desktop that is not the owner's own stays apart as
// well: someone else's machine does not join the owner's.
//
// Pure, with no React Native, so the regression suite reads the same rules.

/** A WSL distribution or an SSH machine of a paired desktop: its server's environment id, and its name. */
export type DoorMachine = { environmentId: string; name: string };

/** Where a door comes from: a paired desktop, and one of its machines, or null for the desktop's own door. */
export type DoorOrigin = {
  session: Pick<MobileSession, "deviceId" | "baseUrl" | "deviceToken">;
  machine: DoorMachine | null;
};

/**
 * A server of a paired desktop that the phone reads chats from: a WSL
 * distribution, an SSH machine, or a container made by hand, which the
 * desktop carries an owner's own pairing to as it does a machine's.
 */
export type ChatMachine = DoorMachine & { kind: "wsl" | "ssh" | "container" };

/**
 * The machines of one paired desktop that the shared list names, in the
 * list's order (by name): its WSL distributions, its SSH machines, and the
 * containers that it made by hand, wherever they run. A chat's own
 * container is never in the list, since the desktop lists its chats itself.
 * None for a pairing that is not the owner's own, or whose desktop has not
 * said its environment id.
 */
export function chatMachinesOf(shared: SharedPlaces | null, session: MobileSession): ChatMachine[] {
  const desktop = session.environmentId;
  if (!shared || !desktop || session.container || session.machine || session.status === "revoked") return [];
  if (!tailnetDeviceIsOwners(session.tailnetScopes)) return [];
  // A container is the desktop's that made it and carries a device there,
  // wherever it runs, as an SSH machine is.
  return sharedPlacesOf(shared).flatMap((place): ChatMachine[] =>
    (place.kind === "wsl" && place.via === desktop) ||
    ((place.kind === "ssh" || place.kind === "container") && place.addedBy === desktop)
      ? [{ environmentId: place.id, name: place.name, kind: place.kind }]
      : [],
  );
}

/**
 * The WSL distributions and SSH machines of one paired desktop that the shared
 * list names, in the list's order (by name). None for a pairing that is not
 * the owner's own, or whose desktop has not said its environment id.
 */
export function doorMachinesOf(shared: SharedPlaces | null, session: MobileSession): DoorMachine[] {
  return chatMachinesOf(shared, session).flatMap((machine) =>
    machine.kind === "container" ? [] : [{ environmentId: machine.environmentId, name: machine.name }],
  );
}

/** Every place that a desktop's doors come from: the desktop itself first, then each of its machines. */
export function doorOriginsOf(
  sessions: readonly MobileSession[],
  shared: SharedPlaces | null,
): (DoorOrigin & { session: MobileSession })[] {
  return sessions.flatMap((session) => [
    { session, machine: null },
    ...doorMachinesOf(shared, session).map((machine) => ({ session, machine })),
  ]);
}

/**
 * The Studio that a door is drawn from: the desktop's own, or the server of one
 * of its machines, which the desktop carries the connection to. Never a chat
 * container.
 */
export function doorTargetOf(origin: DoorOrigin): DesktopTarget {
  const { baseUrl, deviceToken } = origin.session;
  return origin.machine ? { baseUrl, deviceToken, machine: origin.machine.environmentId } : { baseUrl, deviceToken };
}

/** The id that a chat which an origin's door names is opened under: the desktop's, or its machine's (machineChats.ts). */
export function doorChatDeviceId(origin: Pick<DoorOrigin, "machine"> & { session: Pick<MobileSession, "deviceId"> }): string {
  return origin.machine
    ? machineChatDeviceId(origin.session.deviceId, origin.machine.environmentId)
    : origin.session.deviceId;
}

/**
 * The key that keeps what one origin's doors hold apart from another's: the
 * desktop's device id, and the machine's environment id beside it. An
 * extension of the same id on the desktop and on one of its machines is never
 * confused, in a list, a navigation list or the links that a person allowed.
 */
export function doorOriginKey(origin: Pick<DoorOrigin, "machine"> & { session: Pick<MobileSession, "deviceId"> }): string {
  return origin.machine ? `${origin.session.deviceId}\n${origin.machine.environmentId}` : origin.session.deviceId;
}

/** A door's title as the person reads it: a machine's frame door is named for its machine, as the desktop's rail names it. */
export function doorTitleOf(title: string, machine: DoorMachine | null): string {
  return machine ? copy.modules.machineDoors.onMachine(title, machine.name) : title;
}

/** What the person calls the server of an origin: the desktop's name, or its machine's. */
export function doorOriginName(origin: { session: Pick<MobileSession, "desktopName">; machine: DoorMachine | null }): string {
  return origin.machine ? origin.machine.name : origin.session.desktopName;
}

/**
 * Whether the doors of a pairing join the doors of the owner's other
 * machines: an owner's own pairing that is not revoked and is not a chat
 * container's. A machine of a desktop is reached only through such a pairing.
 */
export function joinsDoors(session: Pick<MobileSession, "tailnetScopes" | "container" | "status">): boolean {
  return !session.container && session.status !== "revoked" && tailnetDeviceIsOwners(session.tailnetScopes);
}

/** An origin as the list of doors reads it. */
type ListedOrigin = DoorOrigin & { session: Pick<MobileSession, "deviceId" | "tailnetScopes" | "container" | "status"> };

/**
 * The key of one entry of the list of doors. A merged door is keyed by its
 * extension and door alone, whichever origins have it. A door that is not
 * merged is keyed by its origin as well (`doorOriginKey`).
 */
export function doorEntryKey(extensionId: string, doorId: string, originKey: string | null): string {
  return originKey === null ? `${extensionId}\n${doorId}` : `${originKey}\n${extensionId}\n${doorId}`;
}

/** One entry of the phone's list of doors. */
export type DoorEntry<O extends ListedOrigin = ListedOrigin> = {
  /** What keeps the entry apart from every other (`doorEntryKey`). */
  key: string;
  /** The door as the first origin that has it lists it: its title, its extension's name, its glyph and its merge. */
  door: PhoneDoor;
  /** Every origin that has the door, in the phone's order. A door that is not merged has one. */
  origins: O[];
  /**
   * Whether the door is one door for all of `origins`: a surface door, or a
   * frame door whose worker sets its list, of the owner's own origins.
   */
  merged: boolean;
};

/**
 * The phone's list of doors, from what each origin listed, in the phone's
 * order of origins. A surface door of the owner's own origins is one entry,
 * whichever of them have it, and so is a frame door whose worker sets its
 * list. Any other frame door, and a door of a pairing that is not the owner's
 * own, is one entry for each origin. The entries are ordered as
 * the desktop's app rail orders its glyphs: by the extension's name, then by
 * its install key, then by the door's place in its extension.json, and the
 * entries of one door in the order of their origins.
 */
export function doorEntriesOf<O extends ListedOrigin>(
  listed: readonly { origin: O; doors: readonly PhoneDoor[] }[],
): DoorEntry<O>[] {
  const entries = new Map<string, DoorEntry<O> & { place: number; at: number }>();
  listed.forEach(({ origin, doors }, at) => {
    // A door's place among its extension's doors, which an origin lists in the order of its extension.json.
    const places = new Map<string, number>();
    for (const door of doors) {
      const place = places.get(door.extensionId) ?? 0;
      places.set(door.extensionId, place + 1);
      const merged = (door.surface || door.joinsFrames) && joinsDoors(origin.session);
      const key = doorEntryKey(door.extensionId, door.doorId, merged ? null : doorOriginKey(origin));
      const held = entries.get(key);
      if (held) {
        if (!held.origins.includes(origin)) held.origins.push(origin);
        continue;
      }
      entries.set(key, { key, door, origins: [origin], merged, place, at });
    }
  });
  return [...entries.values()]
    .sort(
      (a, b) =>
        a.door.extensionName.localeCompare(b.door.extensionName) ||
        a.door.extensionId.localeCompare(b.door.extensionId) ||
        a.place - b.place ||
        a.at - b.at,
    )
    .map(({ place: _place, at: _at, ...entry }) => entry);
}

/** An entry's title: a merged door's own, or a frame door's named for its machine. */
export function doorEntryTitle(entry: Pick<DoorEntry, "door" | "origins" | "merged">): string {
  return entry.merged ? entry.door.title : doorTitleOf(entry.door.title, entry.origins[0]?.machine ?? null);
}

/**
 * A door to open. A merged door names only its extension and door, and the
 * screen finds every origin that has it. A door that is not merged names its
 * origin as well: a paired desktop by its device id, and one of its machines
 * when `machine` names one. `title` is shown until the door is found.
 */
export type DoorToOpen = { extensionId: string; doorId: string; title?: string; deviceId?: string; machine?: DoorMachine };

/** What opens an entry of the list of doors. */
export function doorToOpenOf(entry: DoorEntry): DoorToOpen {
  const origin = entry.origins[0];
  return {
    extensionId: entry.door.extensionId,
    doorId: entry.door.doorId,
    title: doorEntryTitle(entry),
    ...(entry.merged || !origin
      ? {}
      : { deviceId: origin.session.deviceId, ...(origin.machine ? { machine: origin.machine } : {}) }),
  };
}
