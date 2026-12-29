import type { ConversationThread } from "../../api/desktopConversations";
import type { MobileSession } from "../../api/types";
import type { ChatMachine } from "../doors/machineDoors";

// The chats on a paired desktop's WSL distributions, SSH machines and
// containers made by hand. Each of these machines runs its own server, which
// keeps its own chats, and the desktop carries the phone's socket there for an
// owner's own pairing (`machine` in desktopStudio.ts). The phone learns the
// machines from the shared list of places (`chatMachinesOf`), reads each one's
// chats from its own server, and lists and opens them under an id of its own:
// the desktop's device id with the machine's environment id beside it. Every
// screen that reaches a chat by its device id then reaches the machine's
// server, as a container chat's id reaches its container (containerChats.ts).
// No session is stored for a machine.
//
// Pure, with no React Native, so the regression suite reads the same rules.

// The `:` keeps a machine's id apart from a chat container's, whose
// environment id after the `#` is never allowed one.
const SEPARATOR = "#m:";
const ENVIRONMENT_ID = /^[A-Za-z0-9_-]{1,128}$/u;

/** The id that a chat on one of a desktop's machines is listed and opened under. */
export function machineChatDeviceId(deviceId: string, environmentId: string): string {
  return `${deviceId}${SEPARATOR}${environmentId}`;
}

/** The desktop and the machine that a chat's id names, or null for any other id. */
export function machineOfDeviceId(id: string): { deviceId: string; environmentId: string } | null {
  const at = id.lastIndexOf(SEPARATOR);
  if (at <= 0) return null;
  const environmentId = id.slice(at + SEPARATOR.length);
  return ENVIRONMENT_ID.test(environmentId) ? { deviceId: id.slice(0, at), environmentId } : null;
}

/**
 * The sessions that one paired desktop's machines are read through: the
 * desktop's own session under each machine's chat id, naming the machine. A
 * machine whose environment id could not be carried in a chat id is left out.
 */
export function machineChatSessionsOf(
  desktop: MobileSession,
  machines: readonly ChatMachine[],
): { session: MobileSession; machine: ChatMachine }[] {
  return machines
    .filter((machine) => ENVIRONMENT_ID.test(machine.environmentId))
    .map((machine) => ({
      session: { ...desktop, deviceId: machineChatDeviceId(desktop.deviceId, machine.environmentId), machine: machine.environmentId },
      machine,
    }));
}

/**
 * A machine's chats as the phone's list draws them: each thread wears the
 * machine as the place that it runs on, with the machine's glyph and its name,
 * as a container chat wears its container. The machine's own server calls
 * every chat local, which would leave the row with no mark at all.
 */
export function machineChatThreads(machine: ChatMachine, threads: readonly ConversationThread[]): ConversationThread[] {
  const host = machineHost(machine);
  return threads.map((thread) => ({ ...thread, host }));
}

/** The machine as the place that something of its own is on. */
export function machineHost(machine: ChatMachine): NonNullable<ConversationThread["host"]> {
  // not-copy: the machine kind is a name that the phone's glyph table matches, and no person reads it.
  const kind = machine.kind === "ssh" ? "server" : machine.kind;
  // not-copy: the colour is a name that the phone's glyph table matches, and no person reads it.
  return { id: machine.environmentId, kind, label: machine.name, color: "neutral" };
}
