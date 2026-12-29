import type { StudioContainerChat } from "../../../../packages/studio-protocol/src/public";
import type { MobileSession } from "../../api/types";
import { readDesktopWorkspaces } from "../../api/tailnetWorkspaces";
import { buildChatRows, type ChatListRow } from "./conversationListLogic";
import { machineOfDeviceId } from "./machineChats";
import { copy } from "../../../../src/shared/copy";

// The chats in a paired desktop's chat containers (docs/design/container-chats.md).
// A chat that owns a container runs on the server inside it, which only its
// desktop reaches, so the desktop lists it (`containerChats.list`) and carries
// the phone's socket there. The phone lists such a chat, and opens it, under
// an id of its own: the desktop's device id with the container's environment
// id beside it. Every screen that reaches a chat by its device id then reaches
// the server in the container, and nothing else needs to know that it is one.
// The desktop's own session is never changed, and no session is stored for a
// container.
//
// Pure, with no React Native, so the regression suite reads the same rules.

const SEPARATOR = "#";
const ENVIRONMENT_ID = /^[A-Za-z0-9_-]{1,128}$/u;

/** The id that a chat in one of a desktop's chat containers is listed and opened under. */
export function containerChatDeviceId(deviceId: string, environmentId: string): string {
  return `${deviceId}${SEPARATOR}${environmentId}`;
}

/** The desktop and the container that a chat's id names, or null for a desktop's own id. */
export function containerOfDeviceId(id: string): { deviceId: string; environmentId: string } | null {
  const at = id.lastIndexOf(SEPARATOR);
  if (at <= 0) return null;
  const environmentId = id.slice(at + 1);
  return ENVIRONMENT_ID.test(environmentId) ? { deviceId: id.slice(0, at), environmentId } : null;
}

/**
 * The paired desktop that a chat's id belongs to: the desktop itself, or the
 * one that carries its container or its machine (machineChats.ts).
 */
export function desktopIdOf(id: string): string {
  return machineOfDeviceId(id)?.deviceId ?? containerOfDeviceId(id)?.deviceId ?? id;
}

/** The environment that a chat's row is of: what the row says, or what its id names for a container's or a machine's. */
export const environmentOfRow = (row: { deviceId: string; environmentId?: string }): string | null =>
  row.environmentId ?? (machineOfDeviceId(row.deviceId) ?? containerOfDeviceId(row.deviceId))?.environmentId ?? null;

/**
 * Whose list a chat's row comes from: a machine's own, for a chat on one of
 * the desktop's machines, and the desktop's otherwise, which lists its chat
 * containers' chats beside its own.
 */
export function chatListIdOf(id: string): string {
  return machineOfDeviceId(id) ? id : desktopIdOf(id);
}

/**
 * The session that a chat's screens reach it by. For a desktop's own chat it
 * is the desktop's session. For a chat in one of its containers, or on one of
 * its machines, it is the desktop's session under the chat's id, naming the
 * container or the machine, so that every read and command goes to the
 * server there. Undefined while the desktop is not paired.
 */
export function chatSessionOf(sessions: readonly MobileSession[], id: string): MobileSession | undefined {
  const machine = machineOfDeviceId(id);
  const container = machine ? null : containerOfDeviceId(id);
  const desktopId = (machine ?? container)?.deviceId ?? id;
  const desktop = sessions.find((session) => session.deviceId === desktopId);
  if (!desktop) return undefined;
  if (machine) return { ...desktop, deviceId: id, machine: machine.environmentId };
  if (container) return { ...desktop, deviceId: id, container: container.environmentId };
  return desktop;
}

/** Where a container chat runs, as the desktop's sidebar names it: "Container on mac-mini". */
export function containerChatPlace(chat: Pick<StudioContainerChat, "place">, desktopName: string): string {
  return copy.phone.conversations.containerChats.containerOn(chat.place ?? desktopName);
}

/**
 * One desktop's container chats as list rows. Each row is drawn as any other
 * chat's, and its thread wears the container as the machine it runs on, which
 * the row shows as the desktop's sidebar does: the container's glyph before
 * the project, and "Container on <place>" in its spoken label. Settle, Snooze,
 * Mark unread and Move are not offered, since the desktop keeps no rest for a
 * chat that runs elsewhere.
 */
export function containerChatRows(input: {
  deviceId: string;
  desktopName: string;
  chats: readonly StudioContainerChat[];
}): ChatListRow[] {
  return input.chats.flatMap((chat) => {
    const label = containerChatPlace(chat, input.desktopName);
    return buildChatRows({
      deviceId: containerChatDeviceId(input.deviceId, chat.environmentId),
      desktopName: input.desktopName,
      threads: chat.conversations.map((thread) => ({
        ...thread,
        // not-copy: the machine kind and colour are names that the phone's glyph table matches, and no person reads them.
        host: { id: chat.environmentId, kind: "container", label, color: "neutral" },
      })),
      workspaces: chat.workspace ? readDesktopWorkspaces([chat.workspace]) : null,
      manage: false,
    });
  });
}
