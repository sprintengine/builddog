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

export function createSubagentAnswers(deps: {
  onEvent(listener: (event: ConversationEvent) => void): () => void
  agentOf(chat: { workspaceId: string; agentId: string }): AgentState | undefined
  keep(
    parent: { workspaceId: string; agentId: string },
    answered: ConversationSubagentAnsweredPayload,
  ): Promise<void> | void
}): void {
  /** What each sub-agent's open requests ask, by their ids. */
  const open = new Map<string, Map<string, Open>>()
  deps.onEvent((event) => {
    const id = JSON.stringify([event.workspaceId, event.agentId])
    // A turn that was stopped takes its question with it, unanswered.
    // One that the agent did not wait for is answered after the turn as well.
    if (event.type === 'turn_completed' || event.type === 'turn_failed')
      for (const [requestId, { heldBy }] of open.get(id) ?? [])
        if (heldBy === undefined || (event.type === 'turn_failed' && heldBy === event.payload?.turnId))
          open.get(id)?.delete(requestId)
    if (event.type !== 'approval_requested' && event.type !== 'approval_resolved') return
    const requestId = event.payload?.requestId
    if (typeof requestId !== 'string') return
    const chat = { workspaceId: event.workspaceId, agentId: event.agentId }
    if (event.type === 'approval_requested') {
      if (!deps.agentOf(chat)?.subagentOf) return
      const questions = event.payload?.kind === 'question' ? readQuestions(event.payload) : undefined
      const summary = event.payload?.summary ?? event.payload?.action
      const asked = questions
        ? { questions }
        : typeof summary === 'string' && summary.trim()
          ? { summary: summary.trim() }
          : null
      const heldBy = event.payload?.blocking === false ? { heldBy: event.payload.turnId ?? null } : {}
      if (asked) open.set(id, (open.get(id) ?? new Map<string, Open>()).set(requestId, { asked, ...heldBy }))
      return
    }
    const asked = open.get(id)?.get(requestId)?.asked
    if (!asked) return
    open.get(id)?.delete(requestId)
    const agent = deps.agentOf(chat)
    if (!agent?.subagentOf || event.payload?.cancelled === true || event.payload?.autoApproved === true) return
    const answers = readAnswers(event.payload)
    void deps.keep(
      { workspaceId: chat.workspaceId, agentId: agent.subagentOf.agentId },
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
  })
}
