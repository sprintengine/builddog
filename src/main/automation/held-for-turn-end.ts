import type { ConversationEvent } from '../../shared/conversation-runtime'

// What an agent asks to have done to its own chat (settle it, move it, compact
// it) while its turn still runs. The request is held until that turn completes,
// and let go when the chat moves on first.
//
// In memory only: a restart ends the turn that a request waits on, and the
// request with it. The chat stays as it was, and the agent, told that it waits
// on the turn, can ask again in its next one.

/**
 * After the turn of the agent that asked ends, how long the request still
 * waits. The runtime lets go of the turn just after it says the turn ended, and
 * a message the person queued in the chat's composer goes in then: that message
 * is heard as the chat's next `user_message` inside this wait, and the request
 * stands down for it.
 */
export const OWN_SETTLE_GRACE_MS = 2_000

/** Run `job` after `ms`; returns the cancel. */
export type Schedule = (job: () => void, ms: number) => () => void

const onTimer: Schedule = (job, ms) => {
  const timer = setTimeout(job, ms)
  timer.unref?.()
  return () => clearTimeout(timer)
}

export function createHeldForTurnEnd<Request extends { agentId: string }>(deps: {
  /** What a request is held by: the chat's workspace, or its session. */
  keyOf(event: ConversationEvent): string
  /** The turn completed and nothing new came: do what was asked. */
  carryOut(key: string, request: Request): void
  /** Injected so tests drive the clock. */
  schedule?: Schedule
}) {
  const schedule = deps.schedule ?? onTimer
  /** `cancel` stops the grace's timer, once the turn has ended. */
  const held = new Map<string, { request: Request; cancel: (() => void) | null }>()

  function drop(key: string): void {
    held.get(key)?.cancel?.()
    held.delete(key)
  }

  return {
    get: (key: string): Request | undefined => held.get(key)?.request,
    drop,

    /** Hold a request, in place of one already held there. */
    hold(key: string, request: Request): void {
      drop(key)
      held.set(key, { request, cancel: null })
    },

    /** Carry out a held request once its agent's turn completes, or let it go when the chat moves on first. */
    onConversationEvent(event: ConversationEvent): void {
      const key = deps.keyOf(event)
      const waiting = held.get(key)
      if (!waiting) return
      const own = event.agentId === waiting.request.agentId
      switch (event.type) {
        case 'user_message':
          // The person's message, one steered into the turn, or one a paired
          // machine queued: the chat has more to do.
          drop(key)
          return
        case 'turn_started':
          // The asking turn had started before it asked; a turn starting now is new work.
          if (!own || waiting.cancel) drop(key)
          return
        case 'turn_failed':
        case 'session_closed':
          if (own) drop(key)
          return
        case 'turn_completed':
          // A turn a steered message ended goes straight on, and the message
          // that steered it has already let the request go.
          if (!own || event.payload?.steered === true || waiting.cancel) return
          waiting.cancel = schedule(() => {
            if (held.get(key) !== waiting) return
            held.delete(key)
            deps.carryOut(key, waiting.request)
          }, OWN_SETTLE_GRACE_MS)
          return
      }
    },
  }
}
