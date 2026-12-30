import type { ConversationSubagentAnsweredPayload } from '../../packages/conversation-protocol/src/events'
import { readQuestions, readAnswers } from '../../packages/conversation-timeline/src/conversationProjection'
import type { AgentState } from '../shared/agent-state'
import type { ConversationEvent } from '../shared/conversation-runtime'

// What the person answers to a sub-agent is kept in the chat that started it.
//
// The question is in the sub-agent's own chat, and its parent's shows it while
// it waits, since that is where the person is. Without this it would be gone
// from there the moment it is answered, and the person who asks "what did I
// choose?" would have to know which thread asked. A request that closed by
// itself (its turn ended, a rule or the chat's mode answered it) leaves
// nothing: nobody said anything.

type Asked = Pick<ConversationSubagentAnsweredPayload, 'questions' | 'summary'>
/** `heldBy` is the turn that a question goes on without: it outlives that turn's end, though not its failure. */
type Open = { asked: Asked; heldBy?: unknown }

/** What each sub-agent's open requests ask, by their ids, read off the events of its chat. */
function createOpenRequests() {
  const open = new Map<string, Map<string, Open>>()
  return {
    /** Take the next event. A request that it answers is no longer open, and what it asked is returned. */
    hear(event: ConversationEvent): Asked | undefined {
      const id = JSON.stringify([event.workspaceId, event.agentId])
      // A turn that was stopped takes its question with it, unanswered.
      // One that the agent did not wait for is answered after the turn as well.
      if (event.type === 'turn_completed' || event.type === 'turn_failed')
        for (const [requestId, { heldBy }] of open.get(id) ?? [])
          if (heldBy === undefined || (event.type === 'turn_failed' && heldBy === event.payload?.turnId))
            open.get(id)?.delete(requestId)
      const requestId = event.payload?.requestId
      if (typeof requestId !== 'string') return undefined
      if (event.type === 'approval_resolved') {
        const asked = open.get(id)?.get(requestId)?.asked
        open.get(id)?.delete(requestId)
        return asked
      }
      if (event.type !== 'approval_requested') return undefined
      const questions = event.payload?.kind === 'question' ? readQuestions(event.payload) : undefined
      const summary = event.payload?.summary ?? event.payload?.action
      const asked = questions
        ? { questions }
        : typeof summary === 'string' && summary.trim()
          ? { summary: summary.trim() }
          : null
      const heldBy = event.payload?.blocking === false ? { heldBy: event.payload.turnId ?? null } : {}
      if (asked) open.set(id, (open.get(id) ?? new Map<string, Open>()).set(requestId, { asked, ...heldBy }))
      return undefined
    },
  }
}

export function createSubagentAnswers(deps: {
  onEvent(listener: (event: ConversationEvent) => void): () => void
  agentOf(chat: { workspaceId: string; agentId: string }): AgentState | undefined
  /**
   * The chat's log. It is read only for an answer to a question that was not
   * heard here, which is one that was asked before this server last started.
   */
  before?(chat: { workspaceId: string; agentId: string }): Promise<readonly ConversationEvent[]>
  keep(
    parent: { workspaceId: string; agentId: string },
    answered: ConversationSubagentAnsweredPayload,
  ): Promise<void> | void
}): {
  /** Take an event from before this server last started, in order. What was answered then was kept then. */
  heardBefore(event: ConversationEvent): void
} {
  const open = createOpenRequests()

  async function askedBefore(answer: ConversationEvent): Promise<Asked | undefined> {
    const past = createOpenRequests()
    for (const event of (await deps.before?.(answer)) ?? []) {
      const asked = past.hear(event)
      if (event.type === 'approval_resolved' && event.payload?.requestId === answer.payload?.requestId) return asked
    }
    return undefined
  }

  deps.onEvent((event) => {
    const chat = { workspaceId: event.workspaceId, agentId: event.agentId }
    if (event.type === 'approval_requested' && !deps.agentOf(chat)?.subagentOf) return
    const heard = open.hear(event)
    const requestId = event.payload?.requestId
    if (event.type !== 'approval_resolved' || typeof requestId !== 'string') return
    const agent = deps.agentOf(chat)
    const parentId = agent?.subagentOf?.agentId
    if (!agent || !parentId || event.payload?.cancelled === true || event.payload?.autoApproved === true) return
    const answers = readAnswers(event.payload)
    const keep = (asked: Asked) =>
      deps.keep(
        { workspaceId: chat.workspaceId, agentId: parentId },
        {
          subagentId: chat.agentId,
          name: agent.name,
          providerId: event.providerId,
          requestId,
          approved: event.payload?.approved === true,
          ...asked,
          ...(answers ? { answers } : {}),
        },
      )
    if (heard) void keep(heard)
    else
      void askedBefore(event)
        .then((asked) => asked && keep(asked))
        // The log could not be read: the answer reached the sub-agent all the same.
        .catch(() => undefined)
  })

  return { heardBefore: (event) => void open.hear(event) }
}
