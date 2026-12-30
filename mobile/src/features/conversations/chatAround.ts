import { createContext, createElement, useMemo, type ReactElement, type ReactNode } from "react";

import type { ArtifactOwner } from "./chatArtifacts";
import { environmentOfRow } from "./containerChats";
import type { ChatLink } from "./conversationLogic";

/** The chat that a reply is drawn in: how the phone reaches it, and its id there. */
export type ChatAround = { deviceId: string; workspaceId: string };

/**
 * The chat around a link. A dog bot's chat is in no list of chats, so a link
 * to something of its own is known by the chat that it stands in.
 */
export const ChatAroundContext = createContext<ChatAround | null>(null);

/** Says which chat a screen's replies are drawn in. */
export function ChatAroundProvider({
  chat: { deviceId, workspaceId },
  children,
}: {
  chat: ChatAround;
  children: ReactNode;
}): ReactElement {
  const value = useMemo(() => ({ deviceId, workspaceId }), [deviceId, workspaceId]);
  return createElement(ChatAroundContext.Provider, { value }, children);
}

/** Whether a link names the chat that it stands in. */
export const namesChatAround = (
  link: { environmentId: string | null; chatId: string },
  around: ChatAround | null,
): around is ChatAround =>
  around !== null &&
  link.environmentId !== null &&
  link.chatId === around.workspaceId &&
  environmentOfRow(around) === link.environmentId;

/**
 * The sub-agent that a link names, of the chat that the link stands in, as its
 * screen is opened. Null for a link to any other chat, and for a sub-agent
 * that is gone, which are left to the screen that looks for a link's chat.
 */
export async function subagentAround(
  link: ChatLink,
  around: ChatAround | null,
  find: (
    deviceId: string,
    target: { workspaceId: string; agentId: string; under: string[] },
  ) => Promise<ArtifactOwner | null>,
): Promise<(ArtifactOwner & { deviceId: string }) | null> {
  if (!link.agentId || !link.under?.length || !namesChatAround(link, around)) return null;
  const { deviceId, workspaceId } = around;
  const found = await find(deviceId, { workspaceId, agentId: link.agentId, under: [...link.under] });
  return found && !found.environmentId ? { deviceId, ...found } : null;
}
