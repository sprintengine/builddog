// Which chat a piece of the transcript belongs to. The window loads this file
// when it starts (the subagent badge and tabs read it), and conversationLinks.tsx,
// which provides it and draws the links, only with a chat.

import { createContext, useContext } from 'react'

export type ConversationLinkContext = {
  workspaceId: string
  cwd: string
  workspaceRoot: string
  agentId?: string
  /** What the view's memory (its open rows, where it was left) is filed under: the chat's `chatMemoryKey`. */
  viewKey: string
  /** The chat's provider, as its binding has it: a chat on a paired machine has no record here to read it from. */
  providerId?: string
}

export const ConversationLinkReactContext = createContext<ConversationLinkContext | null>(null)

export function useConversationLinkContext(): ConversationLinkContext | null {
  return useContext(ConversationLinkReactContext)
}
