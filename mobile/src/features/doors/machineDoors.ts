import type { SharedPlaces } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import { sharedPlacesOf } from "../../../../src/shared/shared-places";
import { tailnetDeviceIsOwners } from "../../../../src/shared/tailnet";
import type { DesktopTarget } from "../../api/desktopStudio";
import type { MobileSession } from "../../api/types";

// The doors of a paired desktop's WSL distributions and SSH machines.
//
// Every BuildDog server hosts its own extensions. A desktop starts a server in
// each WSL distribution that it runs chats in, and on each SSH machine, and
// the desktop's window shows the doors of those servers beside its own, named
// for their machine ("Tasks on Ubuntu"). The phone reaches only the desktop,
// so it asks the desktop to carry its connection to each of those servers, as
// it does for a chat container: the ticket names the server's environment id,
// and every call for one of its doors goes over that carried connection.
//
// The phone learns the machines from the shared list of places, which it reads
// only through an owner's own pairing, and the desktop carries only an owner's
// device there. A WSL distribution is matched to its desktop by `via`, the
// desktop that runs it, and an SSH machine by `addedBy`, the desktop that
// added it. A chat container is left out, as the desktop's window leaves it
// out, since it carries a copy of the desktop's own extensions.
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
 * The WSL distributions and SSH machines of one paired desktop that the shared
 * list names, in the list's order (by name). None for a pairing that is not
 * the owner's own, or whose desktop has not said its environment id.
 */
export function doorMachinesOf(shared: SharedPlaces | null, session: MobileSession): DoorMachine[] {
  const desktop = session.environmentId;
  if (!shared || !desktop || session.container || session.status === "revoked") return [];
  if (!tailnetDeviceIsOwners(session.tailnetScopes)) return [];
  return sharedPlacesOf(shared).flatMap((place) =>
    (place.kind === "wsl" && place.via === desktop) || (place.kind === "ssh" && place.addedBy === desktop)
      ? [{ environmentId: place.id, name: place.name }]
      : [],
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

/**
 * The key that keeps what one origin's doors hold apart from another's: the
 * desktop's device id, and the machine's environment id beside it. An
 * extension of the same id on the desktop and on one of its machines is never
 * confused, in a list, a navigation list or the links that a person allowed.
 */
export function doorOriginKey(origin: Pick<DoorOrigin, "machine"> & { session: Pick<MobileSession, "deviceId"> }): string {
  return origin.machine ? `${origin.session.deviceId}\n${origin.machine.environmentId}` : origin.session.deviceId;
}

/** A door's title as the person reads it: a machine's door is named for its machine, as the desktop's rail names it. */
export function doorTitleOf(title: string, machine: DoorMachine | null): string {
  return machine ? copy.modules.machineDoors.onMachine(title, machine.name) : title;
}
