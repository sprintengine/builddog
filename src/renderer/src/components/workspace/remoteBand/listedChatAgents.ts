import { useMemo, useSyncExternalStore } from 'react'

import { chatSourcesAvailable } from '../../../studio/environmentStudio'
import { onFollowedEnvironmentChats } from '../../../studio/environmentChats'
import { environmentChatSourceViews } from './environmentChatsNow'

// The agents another environment lists in one of its chats: what a window
// opens that chat on when no record here keeps its agents (a paired desktop's
// chat, opened by its address). Read from the same sources the sidebar's rows
// are (`environmentChatsNow.ts`).

/** One agent a chat's environment lists in it, as its tab is named. */
export type ListedChatAgent = { agentId: string; name: string }

const NONE: readonly ListedChatAgent[] = []

/** The agents `route`'s environment lists in chat `chatId` now, in its list's order. */
export function listedAgentsOfChat(route: string, chatId: string): ListedChatAgent[] {
  const source = environmentChatSourceViews().find((candidate) => candidate.route === route)
  const agents: ListedChatAgent[] = []
  for (const conversation of source?.entry.conversations ?? []) {
    if (conversation.workspaceId !== chatId || agents.some((agent) => agent.agentId === conversation.agentId)) continue
    agents.push({ agentId: conversation.agentId, name: conversation.title || conversation.agentId })
  }
  return agents
}

const noSubscription = () => () => undefined

/**
 * `listedAgentsOfChat`, followed as its environment's list moves; none for a
 * null route. The same array while the list names the same agents.
 */
export function useListedAgentsOfChat(route: string | null, chatId: string): readonly ListedChatAgent[] {
  const key = useSyncExternalStore(
    route && chatSourcesAvailable() ? onFollowedEnvironmentChats : noSubscription,
    () => (route && chatSourcesAvailable() ? JSON.stringify(listedAgentsOfChat(route, chatId)) : ''),
  )
  return useMemo(() => (key === '' || key === '[]' ? NONE : (JSON.parse(key) as ListedChatAgent[])), [key])
}
