import {
  chatReferenceMarkdown,
  pullRequestReferenceRows,
  type ReferenceRow,
} from "../../../../src/shared/chat-reference";
import { chatRecencyAt, chatRowTitle, type ChatListRow } from "./conversationListLogic";
import type { ConversationThread } from "../../api/desktopConversations";

// What an open chat's box offers after `@` and `#`, from the lists that the
// phone holds already. No React Native, so the regression suite reads the same
// rules.

type OpenChat = { deviceId: string; workspaceId: string; agentId: string };

/**
 * The chats that the agent can read: those of its own desktop. The phone does
 * not know which other machines that desktop reaches, so it offers none.
 */
export function chatReferences(chats: readonly ChatListRow[], open: OpenChat): ReferenceRow[] {
  const listed = new Map<string, ReferenceRow>();
  const newestFirst = chats
    .filter((row) => row.deviceId === open.deviceId && row.thread.workspaceId !== open.workspaceId)
    .sort((a, b) => chatRecencyAt(b) - chatRecencyAt(a));
  for (const row of newestFirst) {
    const chatId = row.thread.workspaceId;
    if (listed.has(chatId) || !row.environmentId) continue;
    const label = row.workspaceTitle?.trim() || chatRowTitle(row).title;
    const markdown = chatReferenceMarkdown(label, { environmentId: row.environmentId, chatId });
    if (!markdown) continue;
    listed.set(chatId, {
      key: chatId,
      mark: { kind: "chat" },
      label,
      ...(row.projectName ? { detail: row.projectName } : {}),
      markdown,
    });
  }
  return [...listed.values()];
}

/** The pull requests of the chat's project on its desktop, the ones that the chat itself opened first. */
export function pullRequestReferences(
  chats: readonly ChatListRow[],
  open: OpenChat,
  own: ConversationThread["pullRequests"],
): ReferenceRow[] {
  const here = chats.filter((row) => row.deviceId === open.deviceId);
  const projectKey = here.find((row) => row.thread.workspaceId === open.workspaceId)?.projectKey;
  const project = here.filter(
    (row) => row.thread.workspaceId === open.workspaceId || (projectKey && row.projectKey === projectKey),
  );
  return pullRequestReferenceRows(own ?? [], project.flatMap((row) => row.thread.pullRequests ?? []));
}
