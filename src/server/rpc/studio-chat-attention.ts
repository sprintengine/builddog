import type { StudioChatAttention } from '../../../packages/studio-protocol/src/public'
import type { ConversationEvent, ConversationSessionSummary } from '../../shared/conversation-runtime'
import { createConversationAttentionListener } from '../../main/conversation-attention'

// Every chat's phase as it moves, served as `conversation.attention`. The
// desktop that holds this server (a WSL distribution, an SSH machine or a
// container of its own) follows it, so that a chat here raises the desktop's
// banners, its dock badge and its keep-awake exactly as a chat on the desktop
// does. The phases are worked out here, from each chat's whole events, by the
// same adapter that the desktop runs over its own chats: the lifecycle stream
// (`conversation.events`) carries no payloads, and without them an approval
// that a rule answered or a steered turn would read as the person being asked.
//
// One adapter is shared by every subscriber, and it runs only while someone
// follows the topic.

/** A workspace as a chat list holds it: its id, its name and its kind. */
type ListedWorkspace = { id: string; name?: string | null; mode?: string | null }

/**
 * The chat's title as the sidebar lists it, empty when it has none; null for
 * a workspace that the rail hides (a module's background host). A banner
 * never names one of those, since clicking it would leave the person
 * somewhere that the rail cannot take them back from.
 */
export function listedChatTitle(workspaces: readonly ListedWorkspace[], workspaceId: string): string | null {
  const workspace = workspaces.find((candidate) => candidate.id === workspaceId)
  if (!workspace || (workspace.mode && workspace.mode !== 'standard')) return null
  return workspace.name ?? ''
}

export type ChatAttentionFeedDeps = {
  /** Every event of every chat on this server, payloads included. */
  onEvent(listener: (event: ConversationEvent) => void): () => void
  /** The session an event is of, as it stands now. */
  sessionOf(event: ConversationEvent): ConversationSessionSummary | undefined
  /** The chat's title (`listedChatTitle`). */
  titleOf(workspaceId: string): string | null
}

/** Hear every chat's phase move; returns the unsubscriber. */
export function createChatAttentionFeed(
  deps: ChatAttentionFeedDeps,
): (listener: (attention: StudioChatAttention) => void) => () => void {
  const listeners = new Set<(attention: StudioChatAttention) => void>()
  let stop: (() => void) | null = null
  const start = (): (() => void) => {
    const adapter = createConversationAttentionListener({
      sessionOf: deps.sessionOf,
      onAgentPhase: (event) => {
        if (!event.workspaceId) return
        const attention: StudioChatAttention = {
          workspaceId: event.workspaceId,
          agentId: event.agentId,
          executionId: event.executionId,
          phase: event.phase,
          previousPhase: event.previousPhase,
          event: event.event,
          turnEnd: event.turnEnd,
          turnFailure: event.turnFailure,
          ...(event.backgroundWork ? { backgroundWork: true } : {}),
          ts: event.ts,
          title: deps.titleOf(event.workspaceId),
        }
        for (const listener of [...listeners]) listener(attention)
      },
    })
    const unsubscribe = deps.onEvent(adapter)
    return () => {
      unsubscribe()
      adapter.dispose()
    }
  }
  return (listener) => {
    listeners.add(listener)
    stop ??= start()
    return () => {
      listeners.delete(listener)
      if (listeners.size > 0 || !stop) return
      stop()
      stop = null
    }
  }
}
