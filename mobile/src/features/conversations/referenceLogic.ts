import {
  chatReferenceMarkdown,
  pullRequestReferenceRows,
  type ReferenceRow,
} from "../../../../src/shared/chat-reference";
import { chatCliMark, chatRecencyAt, chatRowTitle, type ChatListRow } from "./conversationListLogic";
import type { ConversationThread } from "../../api/desktopConversations";

// What an open chat's box offers after `@` and `#`, from the lists that the
// phone holds already. No React Native, so the regression suite reads the same
// rules.

type OpenChat = { deviceId: string; workspaceId: string; agentId: string };

/**
 * The chats that a message may name: every one that the phone lists, on any
 * machine. Those of the chat's own desktop come first, since its agent can
 * always read them. It can read another machine's where its desktop reaches
 * that machine, and is told why where it does not.
 */
export function chatReferences(chats: readonly ChatListRow[], open: OpenChat): ReferenceRow[] {
  const listed = new Map<string, ReferenceRow>();
  const here = (row: ChatListRow) => row.deviceId === open.deviceId;
  const nearestFirst = chats
    // A project's thread is its project's to name, whichever machine it is on.
    .filter((row) => !row.threadOf && !(here(row) && row.thread.workspaceId === open.workspaceId))
    .sort((a, b) => Number(here(b)) - Number(here(a)) || chatRecencyAt(b) - chatRecencyAt(a));
  for (const row of nearestFirst) {
    const chatId = row.thread.workspaceId;
    const key = `${row.environmentId}:${chatId}`;
    if (listed.has(key) || !row.environmentId) continue;
    const label = row.workspaceTitle?.trim() || chatRowTitle(row).title;
    const markdown = chatReferenceMarkdown(label, { environmentId: row.environmentId, chatId });
    if (!markdown) continue;
    const mark = chatCliMark(row.thread);
    const detail = here(row) ? row.projectName : row.desktopName;
    listed.set(key, {
      key,
      mark: { kind: "chat", ...(mark.kind === "chat" ? {} : { cli: mark.cli }) },
      label,
      ...(detail ? { detail } : {}),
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
