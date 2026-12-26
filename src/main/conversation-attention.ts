import type { AgentPhaseEvent } from '../shared/agent-runtime'
import {
  isStudioCompactionReason,
  readConversationMessageOrigin,
  type ConversationEvent,
  type ConversationSessionSummary,
} from '../shared/conversation-runtime'
import type { ConversationBackend } from '../server/core/conversation-backend'
import type { AgentAttention } from './agent-attention'
import { conversationBackgroundWork, conversationSessionWorking } from '../shared/conversation/phase'
import { isTurnlessSubagentStep } from '../shared/conversation/subagents'

/** Stands in a session's `pending` for what the chat asked the person outside its log, a secret say. */
const ASKED_OUTSIDE = 'asked-outside'

// How long after a chat's last background agent ends its finish waits, for the
// turn in which its agent reads what that one said. Claude Code opens it by
// itself, and BuildDog opens it for the others (background-agent-wakes.ts).
export const FOLLOW_UP_WAIT_MS = 5_000

// How often a chat that still works is said again. Keep-awake drops an agent
// that has said nothing for 20 minutes, and one slow step says nothing for
// longer than that.
export const STILL_WORKING_EVERY_MS = 5 * 60 * 1000

// A chat with no event at all for this long is not said again: a turn that
// hangs must not keep the computer awake for good.
export const SILENT_CHAT_MS = 2 * 60 * 60 * 1000

/** Reads the session that an event is of, as it stands now. */
export function conversationSessionReader(
  conversations: Pick<ConversationBackend, 'listSessions'>,
): (event: ConversationEvent) => ConversationSessionSummary | undefined {
  return ({ workspaceId, agentId, sessionId }) => {
    const listed = conversations.listSessions({ workspaceId, agentId })
    return listed.ok ? listed.sessions.find((session) => session.sessionId === sessionId) : undefined
  }
}

export type ConversationAttentionDeps = Pick<AgentAttention, 'onAgentPhase'> & {
  sessionOf(event: ConversationEvent): ConversationSessionSummary | undefined
  now?(): number
}

type Tracked = {
  /** The last event of it that was said, for whose chat it is. */
  event: ConversationEvent
  phase: AgentPhaseEvent['phase']
  pending: Set<string>
  turnOver?: boolean
  backgroundWork: boolean
  /** Its turn finished while its background agents work on: said once they are done. */
  finishHeld: boolean
  heardAt: number
  /** Its background work ended, and the turn that may follow is waited for. */
  wait: ReturnType<typeof setTimeout> | null
}

/** Adapt live conversation events into the same passive OS attention channel
 * as terminal agents. Tokens/tool output never notify, and concurrent approval
 * callbacks keep attention until the final human decision resolves.
 *
 * A chat is done when its background agents are too, so a turn that finishes
 * over them is announced after the last one, or after the turn that reads what
 * it said. A failure and a question are said at once.
 *
 * A session is remembered while it works, waits on an approval it raised or
 * has background work. Settle, Snooze and the idle sweep end a chat's child
 * without a `session_closed`, so while any is remembered each is checked
 * against its live session every few minutes: one that still works is said
 * again, and one that does not is let go.
 */
export function createConversationAttentionListener(deps: ConversationAttentionDeps) {
  const now = deps.now ?? Date.now
  const sessions = new Map<string, Tracked>()
  let beat: ReturnType<typeof setTimeout> | null = null
  // The turn Studio opened in each session with its own `/compact`, just
  // before the cache expired: the chat sat idle and still does, so the turn
  // neither badges nor notifies. Remembered only until it ends.
  const quietTurns = new Map<string, string>()

  const worksBehind = (event: ConversationEvent): boolean => {
    const session = deps.sessionOf(event)
    return session !== undefined && session.status !== 'stopped' && conversationBackgroundWork(session)
  }

  function stopWait(state: Tracked): void {
    if (state.wait) clearTimeout(state.wait)
    state.wait = null
  }

  /** Remember a session only while there is something to remember of it, and check on them while there are any. */
  function keep(state: Tracked): void {
    const { sessionId } = state.event
    if (isWorking(state.phase) || state.pending.size || state.backgroundWork || state.wait)
      sessions.set(sessionId, state)
    else sessions.delete(sessionId)
    checkLater()
  }

  /** The next check, while there is a session to check. */
  function checkLater(): void {
    if (sessions.size && !beat) {
      beat = setTimeout(() => {
        beat = null
        checkAll()
        checkLater()
      }, STILL_WORKING_EVERY_MS)
      beat.unref?.()
    } else if (!sessions.size && beat) {
      clearTimeout(beat)
      beat = null
    }
  }

  function say(state: Tracked, phase: AgentPhaseEvent['phase'], said: Partial<AgentPhaseEvent> = {}): void {
    const { event } = state
    const previousPhase = state.phase
    state.phase = phase
    deps.onAgentPhase({
      workspaceId: event.workspaceId,
      agentId: event.agentId,
      executionId: event.sessionId,
      phase,
      previousPhase,
      event: event.type,
      turnEnd: false,
      turnFailure: false,
      ts: event.createdAt,
      pendingWakeupAt: null,
      ...(state.backgroundWork ? { backgroundWork: true } : {}),
      ...said,
    })
  }

  /** Nothing of the chat works any more: say so, with the finish that waited for it. */
  function rest(state: Tracked): void {
    stopWait(state)
    state.backgroundWork = false
    // One that was settled or closed meanwhile has nobody waiting to hear of it.
    const session = deps.sessionOf(state.event)
    const finished = state.finishHeld && session !== undefined && session.status !== 'stopped'
    state.finishHeld = false
    if (state.phase === 'awaiting_input') say(state, 'awaiting_input')
    else say(state, 'idle', { turnEnd: finished })
    keep(state)
  }

  /** Background work began or ended. In a turn that is only noted, since the turn's end reads it. */
  function backgroundWorkMoved(state: Tracked): void {
    const working = worksBehind(state.event)
    if (working === state.backgroundWork) return
    state.backgroundWork = working
    stopWait(state)
    if (!isWorking(state.phase)) {
      if (working) say(state, state.phase)
      else {
        state.wait = setTimeout(() => rest(state), FOLLOW_UP_WAIT_MS)
        state.wait.unref?.()
      }
    }
    keep(state)
  }

  function checkAll(): void {
    for (const state of [...sessions.values()]) {
      if (state.wait) continue
      const session = deps.sessionOf(state.event)
      const gone = !session || session.status === 'stopped'
      if (gone) state.pending.clear()
      const works = !gone && conversationSessionWorking(session) && now() - state.heardAt < SILENT_CHAT_MS
      if (!works) {
        // A question stands for as long as the person leaves it.
        if (state.phase !== 'awaiting_input' || state.backgroundWork || gone) {
          if (gone) state.phase = 'idle'
          rest(state)
        }
      } else if (isWorking(state.phase) || state.backgroundWork) say(state, state.phase, { event: 'still_working' })
    }
  }

  const listener = (event: ConversationEvent): void => {
    const known = sessions.get(event.sessionId)
    if (known) known.heardAt = now()
    const turnId = typeof event.payload?.turnId === 'string' ? event.payload.turnId : undefined
    if (
      event.type === 'user_message' &&
      turnId &&
      isStudioCompactionReason(readConversationMessageOrigin(event.payload?.origin)?.reason)
    )
      quietTurns.set(event.sessionId, turnId)
    const quiet = quietTurns.get(event.sessionId)
    if (quiet !== undefined && quiet === turnId) {
      if (event.type === 'turn_completed' || event.type === 'turn_failed') quietTurns.delete(event.sessionId)
      return
    }
    const state: Tracked = known ?? {
      event,
      phase: 'idle',
      pending: new Set<string>(),
      backgroundWork: false,
      finishHeld: false,
      heardAt: now(),
      wait: null,
    }
    if (event.type === 'subagent_status' || Array.isArray(event.payload?.backgroundTasks)) {
      state.event = event
      backgroundWorkMoved(state)
    }
    let phase: AgentPhaseEvent['phase']
    let turnEnd = false
    // Answered with no turn running: the badge clears as when work goes on,
    // and then the chat is idle, so that keeping awake lets go.
    let letGo = false
    switch (event.type) {
      case 'session_started':
        phase = 'starting'
        break
      case 'user_message':
      case 'turn_started':
        // A message steered in while a card was being raised: the card is
        // still what the agent waits on.
        state.turnOver = false
        // Its own end is what the chat finishes with now.
        state.finishHeld = false
        if (state.pending.size) return
        phase = 'thinking'
        break
      case 'tool_started':
        if (state.pending.size) return
        // A background agent working after its turn ended: no turn end will
        // follow to put the conversation back to idle.
        if (isTurnlessSubagentStep(event)) return
        phase = 'tool_use'
        break
      case 'approval_requested':
        if (event.payload?.autoApproved === true) return
        if (typeof event.payload?.requestId !== 'string') return
        state.pending.add(event.payload.requestId)
        phase = 'awaiting_input'
        break
      case 'approval_resolved':
        if (typeof event.payload?.requestId !== 'string') return
        if (!state.pending.has(event.payload.requestId)) return
        state.pending.delete(event.payload.requestId)
        if (state.pending.size) return
        phase = 'thinking'
        break
      case 'session_updated':
        if (event.payload?.awaitingPerson === true) {
          state.pending.add(ASKED_OUTSIDE)
          phase = 'awaiting_input'
          break
        }
        if (event.payload?.awaitingPerson !== false || !state.pending.delete(ASKED_OUTSIDE)) return
        if (state.pending.size) return
        phase = 'thinking'
        letGo = state.turnOver === true
        break
      case 'turn_completed':
      case 'turn_failed':
        // A turn a steered message ended: the agent carries straight on.
        if (event.payload?.steered === true) return
        // It ended its turn to wait for the person, which has been said.
        if (event.type === 'turn_completed' && state.pending.has(ASKED_OUTSIDE)) {
          state.pending = new Set([ASKED_OUTSIDE])
          state.turnOver = true
          state.backgroundWork = worksBehind(event)
          if (state.backgroundWork) say(state, state.phase)
          return
        }
        state.pending.clear()
        phase = 'idle'
        // A turn stopped by Stop or Settle ended because the person, or an
        // agent acting for them, asked it to: nothing to come back for, and
        // not an error. It still goes idle, so keeping awake lets go.
        turnEnd = !isInterruptedTurnEnd(event)
        state.backgroundWork = worksBehind(event)
        state.finishHeld = turnEnd && state.backgroundWork && event.type === 'turn_completed'
        if (state.finishHeld) turnEnd = false
        break
      case 'session_closed':
        // A deliberate close clears any stale badge through the existing
        // working transition; it must not create another completion notice.
        phase = 'thinking'
        state.pending.clear()
        state.backgroundWork = false
        state.finishHeld = false
        break
      default:
        return
    }
    state.event = event
    stopWait(state)
    say(state, phase, { turnEnd, turnFailure: event.type === 'turn_failed' })
    if (letGo) say(state, 'idle')
    if (event.type === 'session_closed') state.phase = 'idle'
    keep(state)
  }
  return Object.assign(listener, {
    /** How many sessions are remembered. Exposed for tests. */
    trackedSessions: () => sessions.size,
    /** Nobody listens any more: forget every session. */
    dispose(): void {
      for (const state of sessions.values()) stopWait(state)
      sessions.clear()
      if (beat) clearTimeout(beat)
      beat = null
    },
  })
}

function isWorking(phase: AgentPhaseEvent['phase']): boolean {
  return phase === 'thinking' || phase === 'tool_use'
}

// How each runtime says a turn was stopped: Codex completes it marked
// `interrupted`; the others fail it with that reason or, an ACP agent
// cancelled mid-prompt, the bare word as its message.
export function isInterruptedTurnEnd(event: ConversationEvent): boolean {
  if (event.type === 'turn_completed') return event.payload?.interrupted === true
  return event.payload?.reason === 'interrupted' || event.payload?.message === 'interrupted'
}
