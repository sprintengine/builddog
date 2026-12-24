import { useMemo, useSyncExternalStore } from 'react'

import { chatSourcesAvailable } from '../../../studio/environmentStudio'
import { onFollowedEnvironmentChats } from '../../../studio/environmentChats'
import { remoteProjectOfChat, type RemoteProject } from '../agentComposer/remoteProjects'
import { environmentChatSourceViews } from './environmentChatsNow'
import type { ChatLink } from '../../../../../shared/deep-link'
import type { ChatView } from '../../../../../shared/chat-views'
import type { ChatLayoutRow, Workspace } from '../../../../../shared/workspace'
import { meshConversationPresence } from '../../../../../shared/tailnet-mesh'
import { layerIdOfChatView } from '../../../store/windowChatViews'
import { useWorkspaceStore } from '../../../store/workspaceStore'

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

/**
 * The layout that `route`'s environment lists chat `chatId` as opening with
 * (`workspaces.list`'s `openLayout`); null when it lists none, or has not
 * listed the chat yet.
 */
export function listedOpenLayoutOfChat(route: string, chatId: string): ChatLayoutRow | null {
  const source = environmentChatSourceViews().find((candidate) => candidate.route === route)
  return source?.entry.browse?.workspaces.find((workspace) => workspace.id === chatId)?.row?.openLayout ?? null
}

/** What `route`'s environment lists an agent of chat `chatId` as running on: the agent asked for, else the chat's first listed. */
export function listedAgentEngine(
  route: string,
  chatId: string,
  agentId: string | null,
): {
  cli: undefined
  conversation: { providerId: string; modelId: string }
  conversationReasoningEffort?: string
} | null {
  const source = environmentChatSourceViews().find((candidate) => candidate.route === route)
  const chat = (source?.entry.conversations ?? []).filter((conversation) => conversation.workspaceId === chatId)
  const agent = chat.find((conversation) => conversation.agentId === agentId) ?? chat[0]
  if (!agent) return null
  return {
    cli: undefined,
    conversation: { providerId: agent.providerId, modelId: agent.modelId },
    ...(agent.reasoningEffort ? { conversationReasoningEffort: agent.reasoningEffort } : {}),
  }
}

const noSubscription = () => () => undefined

/** One of a chat's agents as its tab is named: `chatAgentTitle` reads it as it reads a conversation here. */
export type ListedAgentTitle = { agentId: string; createdAt: number; firstUserText: string }
const NO_TITLES: readonly ListedAgentTitle[] = []

/**
 * What `route`'s environment calls each agent of chat `chatId`, followed as
 * its list moves; none for a null route. The same array while nothing moved.
 */
export function useListedAgentTitles(route: string | null, chatId: string): readonly ListedAgentTitle[] {
  const read = (): string => {
    if (!route || !chatSourcesAvailable()) return ''
    const source = environmentChatSourceViews().find((candidate) => candidate.route === route)
    const titles: ListedAgentTitle[] = (source?.entry.conversations ?? [])
      .filter((conversation) => conversation.workspaceId === chatId)
      .map((conversation) => ({
        agentId: conversation.agentId,
        createdAt: conversation.createdAt,
        firstUserText: conversation.agentTitle?.trim() || conversation.title,
      }))
    return JSON.stringify(titles)
  }
  const key = useSyncExternalStore(route && chatSourcesAvailable() ? onFollowedEnvironmentChats : noSubscription, read)
  return useMemo(() => (key === '' || key === '[]' ? NO_TITLES : (JSON.parse(key) as ListedAgentTitle[])), [key])
}

/**
 * Where a new agent of another machine's chat runs, and whether this window
 * may start one there: not over a connection that only follows its chats.
 * Null for a null route. A machine that has not answered yet is taken to allow
 * it, and refuses it in its own words if it does not.
 */
export function useNewAgentPlaceIn(
  route: string | null,
  chatId: string | null,
): { allowed: boolean; project: RemoteProject } | null {
  const read = (): string => {
    if (!route || !chatId) return ''
    const source = environmentChatSourceViews().find((candidate) => candidate.route === route)
    const workspace = source?.entry.browse?.workspaces.find((candidate) => candidate.id === chatId)
    return JSON.stringify({
      allowed: source?.entry.access === undefined || source.entry.access === 'operate',
      project: remoteProjectOfChat(chatId, workspace),
    })
  }
  const key = useSyncExternalStore(route && chatSourcesAvailable() ? onFollowedEnvironmentChats : noSubscription, read)
  return useMemo(() => (key ? (JSON.parse(key) as { allowed: boolean; project: RemoteProject }) : null), [key])
}

/**
 * `listedAgentsOfChat`, followed as its environment's list moves; none for a
 * null route. The same array while the list names the same agents.
 */
export function useListedAgentsOfChat(route: string | null, chatId: string): readonly ListedChatAgent[] {
  const key = useSyncExternalStore(route && chatSourcesAvailable() ? onFollowedEnvironmentChats : noSubscription, () =>
    route && chatSourcesAvailable() ? JSON.stringify(listedAgentsOfChat(route, chatId)) : '',
  )
  return useMemo(() => (key === '' || key === '[]' ? NONE : (JSON.parse(key) as ListedChatAgent[])), [key])
}

/**
 * The layers of this desktop's windows showing another machine's chat that
 * its machine lists as at work (a turn running, or waiting on the person):
 * held like a busy chat of this computer's, so switching away does not
 * unmount it. Read now, from each environment's list and the window's views.
 */
export function workingLayerIdsNow(state: {
  workspaces: readonly Workspace[]
  chatViews: readonly ChatView[]
  ownEnvironmentId?: string | null
}): string[] {
  const remote = state.chatViews.filter((view) => view.route !== null)
  if (remote.length === 0) return []
  const sources = new Map(environmentChatSourceViews().map((source) => [source.route, source]))
  const working: string[] = []
  for (const view of remote) {
    const conversations = sources.get(view.route!)?.entry.conversations ?? []
    const busy = conversations.some(
      (conversation) =>
        conversation.workspaceId === view.chatId &&
        meshConversationPresence(conversation.phase, conversation.backgroundWork) !== 'idle',
    )
    const layer = busy ? layerIdOfChatView(state, view) : null
    if (layer) working.push(layer)
  }
  return working
}

const subscribeWorking = (listener: () => void) => {
  const stops = [useWorkspaceStore.subscribe(listener)]
  if (chatSourcesAvailable()) stops.push(onFollowedEnvironmentChats(listener))
  return () => {
    for (const stop of stops) stop()
  }
}

/** `workingLayerIdsNow`, followed; the same array while the same layers are at work. */
export function useWorkingLayerIds(): readonly string[] {
  const key = useSyncExternalStore(subscribeWorking, () =>
    chatSourcesAvailable() ? workingLayerIdsNow(useWorkspaceStore.getState()).join('\u0000') : '',
  )
  return useMemo(() => (key === '' ? [] : key.split('\u0000')), [key])
}

/** The title `route`'s environment lists chat `chatId` by now (its chat title, else its first agent's); null when it lists none. */
export function listedChatTitleOf(route: string, chatId: string): string | null {
  const source = environmentChatSourceViews().find((candidate) => candidate.route === route)
  const listed = source?.entry.conversations?.find((conversation) => conversation.workspaceId === chatId)
  return listed ? listed.chatTitle?.trim() || listed.title || null : null
}

/** `listedChatTitleOf`, followed as the list moves; null for a null route. */
export function useListedChatTitle(route: string | null, chatId: string | null): string | null {
  return useSyncExternalStore(
    route && chatId && chatSourcesAvailable() ? onFollowedEnvironmentChats : noSubscription,
    () => (route && chatId && chatSourcesAvailable() ? listedChatTitleOf(route, chatId) : null),
  )
}

/** A chat that a link names, as its machine lists it now. */
export type LinkedChat = { title: string; machineName: string }

/**
 * The chat at a link's address, settled or not, as its row in the sidebar is
 * titled; null while no machine that this window follows lists it.
 */
export function linkedChatOf(link: Pick<ChatLink, 'environmentId' | 'chatId'>): LinkedChat | null {
  if (!chatSourcesAvailable()) return null
  for (const source of environmentChatSourceViews()) {
    if (link.environmentId !== null && source.environmentId !== link.environmentId) continue
    const { conversations, browse } = source.entry
    const listed = conversations?.find((conversation) => conversation.workspaceId === link.chatId)
    const workspace = browse?.workspaces.find((candidate) => candidate.id === link.chatId)
    const title = listed?.chatTitle?.trim() || workspace?.name.trim() || listed?.title.trim()
    if (title) return { title, machineName: source.machineName }
  }
  return null
}

/** `linkedChatOf`, followed as the lists move, so a renamed chat's link says its new name. */
export function useLinkedChat(link: Pick<ChatLink, 'environmentId' | 'chatId'>): LinkedChat | null {
  const key = useSyncExternalStore(chatSourcesAvailable() ? onFollowedEnvironmentChats : noSubscription, () =>
    JSON.stringify(linkedChatOf(link)),
  )
  return useMemo(() => JSON.parse(key) as LinkedChat | null, [key])
}
