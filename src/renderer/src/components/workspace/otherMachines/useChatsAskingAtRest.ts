import { useMemo, useSyncExternalStore } from 'react'

import type { ConversationSessionSummary } from '../../../../../shared/conversation-runtime'
import { onFollowedEnvironmentChats } from '../../../studio/environmentChats'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { environmentChatSourceViews } from './environmentChatsNow'
import type { EnvironmentChatSourceView } from './remoteSessionsModel'

/**
 * This computer's agents whose question still waits for an answer, by chat, as
 * its own list says them. An agent can ask and end its turn. Its session goes
 * when the app restarts, and the question does not, so the sessions alone said
 * nothing of a chat that still waits on the person.
 */
export function chatsAskingAtRest(
  sources: readonly EnvironmentChatSourceView[],
): Record<string, ConversationSessionSummary[]> {
  const asking: Record<string, ConversationSessionSummary[]> = {}
  for (const chat of sources.find(({ route }) => route === WINDOW_STUDIO_ROUTE)?.entry.conversations ?? []) {
    if (chat.phase !== 'waiting_for_input') continue
    ;(asking[chat.workspaceId] ??= []).push({
      sessionId: `listed:${chat.workspaceId}:${chat.agentId}`,
      workspaceId: chat.workspaceId,
      agentId: chat.agentId,
      providerId: chat.providerId,
      modelId: chat.modelId,
      status: 'stopped',
      phase: 'waiting_for_input',
      createdAt: chat.updatedAt,
      updatedAt: chat.updatedAt,
    })
  }
  return asking
}

// As text, so that a window draws again only when the answer changes, and not each time that a list is read.
const read = () => JSON.stringify(chatsAskingAtRest(environmentChatSourceViews()))

export function useChatsAskingAtRest(): Record<string, readonly ConversationSessionSummary[]> {
  const text = useSyncExternalStore(onFollowedEnvironmentChats, read)
  return useMemo(() => JSON.parse(text) as Record<string, ConversationSessionSummary[]>, [text])
}
