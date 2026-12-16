import type { StudioClient } from "../../../packages/client-runtime/src/public";
import type { ConversationHighlightColor } from "../../../packages/conversation-protocol/src/public";
import {
  STUDIO_CHAT_MOVE_ANSWER_MS,
  STUDIO_CHAT_MOVE_CAPABILITY,
  STUDIO_CHAT_REST_SEEN_CAPABILITY,
  type StudioChatSeen,
} from "../../../packages/studio-protocol/src/public";
import { copy } from "../../../src/shared/copy";
import { desktopStudio, studioFailure, type DesktopStudioOptions } from "./desktopStudio";
import type { ApiResult } from "./types";

// A chat's rest, visit clock and marks on its desktop, from the phone: the
// desktop's `conversation.settle`, `.visit`, `.markUnread` and `.snooze` on its
// Studio protocol (desktopStudio.ts), written to the same record its own
// sidebar writes. Each acts on a workspace, which on the desktop is one chat:
// settling it moves it to the sidebar's Settled shelf and off every list; a
// visit tells the desktop a person had it on screen, so a turn read here stops
// showing as finished-and-unseen there too; mark unread moves the visit clock
// back to just before the chat's latest finish; a snooze sleeps it on its
// Snoozed shelf until a time, or wakes it now; a move files it under another
// of the desktop's projects (`conversation.move`, `chat-move`), its agent
// starting there on the next turn.
//
// Each change carries a command id, so one retried after the connection
// dropped is carried out once: a settle retried after an Undo does not settle
// the chat again. A visit is a stamp the desktop only moves forward, so it
// carries none. A settle or snooze from a row carries the chat as the row drew
// it (`seen`), to a desktop that reads it (`chat-rest-seen`), which refuses
// one asked on a chat that has moved on since.

/** A settle waits on the desktop writing the chat's state; a visit is a stamp and no more. */
export const CONVERSATION_SETTLE_TIMEOUT_MS = 10_000;
export const CONVERSATION_VISIT_TIMEOUT_MS = 5_000;

export interface SettledConversation {
  workspaceId: string;
  /** When the desktop settled it; null when the call un-settled it. */
  settledAt: number | null;
}

export interface VisitedConversation {
  workspaceId: string;
  /** The desktop's visit clock after the stamp; it only moves forward. */
  lastVisitedAt: number;
}

export interface SnoozedConversation {
  workspaceId: string;
  /** When it wakes; null when the call woke it. */
  snoozedUntil: number | null;
}

export interface MovedConversation {
  workspaceId: string;
  /** The folder it is in now, on the desktop, and the project that folder is in. */
  folderPath: string;
  project: string;
}

/** A move ends the chat's sessions and carries its history: longer than a mark. */
export const CONVERSATION_MOVE_TIMEOUT_MS = STUDIO_CHAT_MOVE_ANSWER_MS;

export interface MarkedUnreadConversation {
  workspaceId: string;
  /** The desktop's visit clock after the mark: just before the chat's latest finish, or earlier still. */
  lastVisitedAt: number;
}

/** What the chat surfaces need from the desktop; a harness may supply a fake of the same shape. */
export interface ChatLifecycleApi {
  settle(workspaceId: string, settled?: boolean, seen?: StudioChatSeen | null): Promise<ApiResult<SettledConversation>>;
  /** No instant is sent: the desktop stamps its own clock, the one its turn ends are on. */
  visit(workspaceId: string): Promise<ApiResult<VisitedConversation>>;
  /** Refused when no agent in the chat has finished anything, in the desktop's words. */
  markUnread(workspaceId: string): Promise<ApiResult<MarkedUnreadConversation>>;
  /**
   * `until` is a time still ahead; null wakes the chat now. Refused while an
   * agent in it works and for a settled chat, in the desktop's words.
   */
  snooze(workspaceId: string, until: number | null, seen?: StudioChatSeen | null): Promise<ApiResult<SnoozedConversation>>;
  /**
   * Move the chat to `folder`, a folder of one of the desktop's projects.
   * Refused while an agent in it works and for a chat in a worktree, in the
   * desktop's words; a desktop that does not serve the move says it cannot.
   */
  move(workspaceId: string, folder: string): Promise<ApiResult<MovedConversation>>;
  /**
   * The chat's marks, its switches and its name, as the desktop's row menu
   * changes them (`conversation.highlight`, `.setAutoSettle`,
   * `.setAutoCompact`, `.rename`). Answers whether the desktop took it.
   */
  change(workspaceId: string, change: ChatChange): Promise<ApiResult<{ workspaceId: string }>>;
}

/** One change to a chat's marks, switches or name, from its row's sheet. */
export type ChatChange =
  | { kind: "star"; starred: boolean }
  | { kind: "color"; color: ConversationHighlightColor | null }
  | { kind: "auto-settle"; enabled: boolean }
  | { kind: "auto-compact"; enabled: boolean }
  | { kind: "rename"; name: string };

/** `seen`, for a desktop that reads it; nothing for one that does not, or a row that cannot say. */
function seenFor(client: StudioClient, seen: StudioChatSeen | null | undefined): { seen?: StudioChatSeen } {
  return seen && client.supports(STUDIO_CHAT_REST_SEEN_CAPABILITY) ? { seen } : {};
}

/** `conversation.snooze`'s instant: a whole millisecond to wake at, or null to wake now. */
export function snoozeInstant(until: number | null): number | null {
  return until === null ? null : Math.trunc(until);
}

function newCommandId(): string {
  return `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createChatLifecycleApi(
  target: { baseUrl: string; deviceToken: string },
  studio: DesktopStudioOptions = {},
): ChatLifecycleApi {
  /** One ask of the desktop's Studio, answered or failed in the phone's words within `timeoutMs`. */
  async function ask<T>(work: (client: StudioClient) => Promise<T>, timeoutMs: number): Promise<ApiResult<T>> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const data = await Promise.race([
        desktopStudio(target, studio).then(work),
        new Promise<never>((_resolve, reject) => {
          timer = setTimeout(() => reject(new Error(copy.phone.api.chatLifecycle.theDesktopDidNotAnswer)), timeoutMs);
        }),
      ]);
      return { ok: true, data };
    } catch (error) {
      const failed = studioFailure(error);
      return { ok: false, errorCode: failed.errorCode, message: failed.message };
    } finally {
      clearTimeout(timer);
    }
  }
  /** An answer the desktop gave, named for the chat it was about; a failure as it came. */
  function about<T, R>(workspaceId: string, done: ApiResult<T>, shape: (data: T) => R): ApiResult<R & { workspaceId: string }> {
    return done.ok ? { ok: true, data: { workspaceId, ...shape(done.data as T) } } : { ok: false, errorCode: done.errorCode, message: done.message };
  }
  return {
    async settle(workspaceId, settled = true, seen) {
      const commandId = newCommandId();
      const done = await ask(
        (client) =>
          client.rpc["conversation.settle"]({
            workspaceId,
            commandId,
            ...(settled ? {} : { settled: false }),
            ...seenFor(client, seen),
          }),
        CONVERSATION_SETTLE_TIMEOUT_MS,
      );
      return about(workspaceId, done, (data) => ({ settledAt: data.settledAt }));
    },
    async visit(workspaceId) {
      const done = await ask((client) => client.rpc["conversation.visit"]({ workspaceId }), CONVERSATION_VISIT_TIMEOUT_MS);
      return about(workspaceId, done, (data) => ({ lastVisitedAt: data.lastVisitedAt }));
    },
    async markUnread(workspaceId) {
      const commandId = newCommandId();
      const done = await ask(
        (client) => client.rpc["conversation.markUnread"]({ workspaceId, commandId }),
        CONVERSATION_SETTLE_TIMEOUT_MS,
      );
      return about(workspaceId, done, (data) => ({ lastVisitedAt: data.lastVisitedAt }));
    },
    async snooze(workspaceId, until, seen) {
      const commandId = newCommandId();
      const done = await ask(
        (client) =>
          client.rpc["conversation.snooze"]({
            workspaceId,
            commandId,
            until: snoozeInstant(until),
            ...seenFor(client, seen),
          }),
        CONVERSATION_SETTLE_TIMEOUT_MS,
      );
      return about(workspaceId, done, (data) => ({ snoozedUntil: data.snoozedUntil }));
    },
    async move(workspaceId, folder) {
      const commandId = newCommandId();
      const done = await ask(async (client) => {
        if (!client.supports(STUDIO_CHAT_MOVE_CAPABILITY)) return null;
        return client.rpc["conversation.move"]({ workspaceId, commandId, folder });
      }, CONVERSATION_MOVE_TIMEOUT_MS);
      if (done.ok && done.data === null)
        return { ok: false, errorCode: "command_not_supported", message: copy.phone.api.chatLifecycle.desktopCannotMove };
      return about(workspaceId, done, (data) => ({ folderPath: data!.folderPath, project: data!.project }));
    },
    async change(workspaceId, change) {
      const commandId = newCommandId();
      const done = await ask(async (client): Promise<unknown> => {
        switch (change.kind) {
          case "star":
            return client.rpc["conversation.highlight"]({ workspaceId, commandId, starred: change.starred });
          case "color":
            return client.rpc["conversation.highlight"]({ workspaceId, commandId, color: change.color });
          case "auto-settle":
            return client.rpc["conversation.setAutoSettle"]({ workspaceId, commandId, enabled: change.enabled });
          case "auto-compact":
            return client.rpc["conversation.setAutoCompact"]({ workspaceId, commandId, enabled: change.enabled });
          case "rename":
            return client.rpc["conversation.rename"]({ workspaceId, commandId, name: change.name });
        }
      }, CONVERSATION_SETTLE_TIMEOUT_MS);
      return about(workspaceId, done, () => ({}));
    },
  };
}
