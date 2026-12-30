import { useSyncExternalStore } from "react";
import {
  StudioError,
  carryChat,
  keepChat,
  type ChatTransferProgress,
  type ChatTransferResult,
  type ChatTransferSide,
} from "../../../../packages/client-runtime/src/public";
import type { ConversationTransfer } from "../../../../packages/conversation-protocol/src/public";
import { copy } from "../../../../src/shared/copy";
import { desktopStudio, holdCarriedStudio, type DesktopStudioOptions, type DesktopTarget } from "../../api/desktopStudio";
import type { DesktopWorkspace } from "../../api/tailnetWorkspaces";

// "Continue on another machine" on the phone. The phone reads the chat from
// one desktop and hands it to the other (`carryChat`, as the desktop's window
// does), so a move stops when the app is closed. The chat then says that the
// move did not finish, and offers to go on.

const words = copy.panels.agentChat.chatTransfer;

/** A server whose chats the phone lists, as a move needs it. */
export type TransferPlace = {
  deviceId: string;
  name: string;
  environmentId: string;
  target: DesktopTarget;
};

/** A machine that a chat can continue on, with a workspace there in the chat's repository. */
export type TransferMachine = { place: TransferPlace; project: string };

/** A chat by the server that keeps it. */
export type TransferChat = { deviceId: string; workspaceId: string; agentId: string; title: string };

/** The repository that a workspace is a clone of, or null: a folder's own path says nothing on another machine. */
function repositoryOf(workspace: DesktopWorkspace | undefined): string | null {
  return workspace?.projectKey?.startsWith("repo:") ? workspace.projectKey : null;
}

/**
 * The workspace of `there` in the repository of the chat `workspaceId` of
 * `here`: the clone itself over a worktree of it, as the desktop picks it.
 */
export function transferProject(
  here: readonly DesktopWorkspace[],
  workspaceId: string,
  there: readonly DesktopWorkspace[],
): string | null {
  const repository = repositoryOf(here.find((workspace) => workspace.workspaceId === workspaceId));
  if (!repository) return null;
  const copies = there.filter((workspace) => repositoryOf(workspace) === repository);
  return (copies.find((workspace) => !workspace.worktree) ?? copies[0])?.workspaceId ?? null;
}

// The moves that this phone carries now, by the chat they carry.
type Running = { machine: string; progress: ChatTransferProgress; cancel: () => void };
const running = new Map<string, Running>();
const listeners = new Set<() => void>();
const keyOf = (chat: { deviceId: string; workspaceId: string }) => `${chat.deviceId}\n${chat.workspaceId}`;

function setRunning(key: string, value: Running | null): void {
  if (value) running.set(key, value);
  else running.delete(key);
  for (const listener of [...listeners]) listener();
}
function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The move of a chat that this phone carries now, or null. */
export function useRunningTransfer(chat: { deviceId: string; workspaceId: string }): Running | null {
  const read = () => running.get(keyOf(chat)) ?? null;
  return useSyncExternalStore(subscribe, read, read);
}

export function sideOf(place: TransferPlace, studio: DesktopStudioOptions = {}): ChatTransferSide {
  return {
    place: { environmentId: place.environmentId, name: place.name },
    async ask(work, timeoutMs) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        return await Promise.race([
          desktopStudio(place.target, studio).then(work),
          new Promise<never>((_resolve, reject) => {
            timer = setTimeout(
              () => reject(new StudioError("unavailable", words.machineNotConnected(place.name))),
              timeoutMs,
            );
          }),
        ]);
      } finally {
        clearTimeout(timer);
      }
    },
  };
}

function commandId(): string {
  return `move-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Move a chat to a machine. Null when this phone is already carrying it. */
export async function moveChatToMachine(
  chat: TransferChat,
  source: TransferPlace,
  machine: TransferMachine,
  studio: DesktopStudioOptions = {},
): Promise<ChatTransferResult | null> {
  const key = keyOf(chat);
  if (running.has(key)) return null;
  const stop = new AbortController();
  const cancel = () => stop.abort();
  const name = machine.place.name;
  setRunning(key, { machine: name, progress: { stage: "packing" }, cancel });
  // A desktop carries the connection to one of its machines only while something holds it.
  const holds = [source, machine.place].map((place) => holdCarriedStudio(place.target));
  try {
    return await carryChat({
      chat: { workspaceId: chat.workspaceId, agentId: chat.agentId },
      source: sideOf(source, studio),
      destination: sideOf(machine.place, studio),
      project: machine.project,
      commandId,
      signal: stop.signal,
      onProgress: (progress) => setRunning(key, { machine: name, progress, cancel }),
    });
  } finally {
    for (const release of holds) release();
    setRunning(key, null);
  }
}

/** Give a chat back to its machine after a move that did not finish, unless the other machine has it. */
export async function keepChatHere(
  chat: TransferChat,
  source: TransferPlace,
  transfer: ConversationTransfer,
  destination: TransferPlace | null,
  studio: DesktopStudioOptions = {},
): Promise<ChatTransferResult> {
  const holds = [source, ...(destination ? [destination] : [])].map((place) => holdCarriedStudio(place.target));
  try {
    return await keepChat({
      chat: { workspaceId: chat.workspaceId, agentId: chat.agentId },
      source: sideOf(source, studio),
      destination: destination
        ? sideOf(destination, studio)
        : {
            place: transfer.to,
            ask: () => Promise.reject(new StudioError("unavailable", words.machineNotConnected(transfer.to.name))),
          },
      commandId,
      transferId: transfer.transferId,
    });
  } finally {
    for (const release of holds) release();
  }
}

/** What the person is told once a move is over, or null when there is nothing to say. */
export function transferNotice(
  title: string,
  machine: string,
  result: ChatTransferResult,
): { title: string; message?: string; tone: "success" | "warn" | "error" } | null {
  if (result.ok) {
    const leftBehind = words.leftBehind(result.arrival);
    return {
      title: words.moved(title, machine),
      ...(leftBehind ? { message: leftBehind } : {}),
      tone: leftBehind ? "warn" : "success",
    };
  }
  if (result.mayBeInBoth) return { title: words.keptHere(title), message: words.mayBeInBoth(machine), tone: "warn" };
  if (result.cancelled) return null;
  return {
    title: words.couldNotMove(title, machine),
    message: result.stayed ? result.message : words.mayHaveArrived(result.message),
    tone: "error",
  };
}

/** How far a move is, in the desktop's words. */
export function transferProgressWords(machine: string, progress: ChatTransferProgress): string {
  switch (progress.stage) {
    case "waiting":
      return words.waiting(machine, progress.message);
    case "packing":
      return words.packing(machine);
    case "sending":
      return words.sending(machine, Math.floor((progress.sent / Math.max(1, progress.total)) * 100));
    case "arriving":
      return words.arriving(machine);
  }
}
