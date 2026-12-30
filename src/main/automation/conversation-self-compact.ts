import type { ConversationSessionSummary } from '../../shared/conversation-runtime'
import { cliForConversationProvider } from '../../shared/conversation-harness'
import { createHeldForTurnEnd } from './held-for-turn-end'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'

// An agent compacting its own chat (`conversation.compact`). The case it is
// for: an agent about to wait a long while (a CI run, a review, a slow build)
// would come back to a prompt cache that went cold, and its next turn would
// re-read the whole conversation at full price. Compacted first, while the
// cache is still warm, it comes back to a summary instead.
//
// The agent asks from inside its own turn, and a compaction cannot run in the
// middle of one: Claude Code and Codex each run `/compact` as a turn of its
// own. So the request is held until the asking agent's turn completes and
// then sent through the same door as the auto compaction before a cache
// expires (`studio-auto-compact.ts`): the CLI's own `/compact`, as Studio's
// message (`origin.reason` 'agent-compact'), which the chat draws as its
// compaction divider, "at the agent's request", and nothing more. It is let go, as a settle the agent asked for is
// (held-for-turn-end.ts), when the chat moves on first: the turn fails or
// is stopped, a message reaches the chat, a new turn starts, or the session
// closes. Background work the turn left running (a monitor, a shell waiting
// on CI) does not hold it back: waiting on that work is the reason to compact.

/** The CLIs whose chats run a compaction of their own, as `/compact`. */
export const SELF_COMPACT_CLIS: ReadonlySet<string> = new Set(['claude-code', 'codex'])

export type SelfCompactDeps = {
  /** The caller's own chat session here, or null when it has none (an agent in a terminal, or no agent at all). */
  sessionOf(workspaceId: string, agentId: string): ConversationSessionSummary | null
  /** Whether a message is waiting on the end of a turn in the workspace (a queued or scheduled one). */
  messageWaiting?(workspaceId: string): boolean
  /** Send the CLI's `/compact` to the session, as Studio's own message. */
  send(session: ConversationSessionSummary, commandId: string): Promise<{ ok: boolean; message?: string }>
  /** Run `job` after `ms`; returns the cancel. Injected so tests drive the clock. */
  schedule?: (job: () => void, ms: number) => () => void
  log?: (message: string) => void
}

export type SelfCompactFailure = {
  ok: false
  code: 'not_an_agent' | 'not_a_chat' | 'cannot_compact' | 'send_failed'
  message: string
}

export type SelfCompactResult =
  | { ok: true; workspaceId: string; agentId: string; cli: string; compactsWhenTurnEnds: true }
  | { ok: true; workspaceId: string; agentId: string; cli: string; compacting: true }
  | SelfCompactFailure

type Pending = { workspaceId: string; agentId: string }

/**
 * Whether a turn of the session is under way: starting, running, or stopped on
 * the person's answer. Not the work a finished turn left running in the
 * background, which a compaction does not wait for.
 */
function turnRunning(session: ConversationSessionSummary): boolean {
  if (session.status === 'starting' || session.status === 'active' || session.status === 'awaiting_approval')
    return true
  const phase = session.phase
  return (
    phase === 'starting' || phase === 'running' || phase === 'waiting_for_approval' || phase === 'waiting_for_input'
  )
}

export type ConversationSelfCompact = ReturnType<typeof createConversationSelfCompact>

export function createConversationSelfCompact(deps: SelfCompactDeps) {
  const pending = createHeldForTurnEnd<Pending>({
    keyOf: (event) => event.sessionId,
    carryOut: compactAfterTurn,
    schedule: deps.schedule,
  })
  let sent = 0

  const sendNow = (session: ConversationSessionSummary): Promise<{ ok: boolean; message?: string }> =>
    deps.send(session, `self-compact:${session.sessionId}:${Date.now()}:${(sent += 1)}`).catch((error: unknown) => ({
      ok: false,
      message: errorMessage(error),
    }))

  /**
   * The calling agent asks to compact its own chat. `caller` is the agent the
   * request came from, or null when it came from no agent of this app.
   */
  async function request(caller: { workspaceId: string; agentId: string } | null): Promise<SelfCompactResult> {
    if (!caller)
      return {
        ok: false,
        code: 'not_an_agent',
        message: copy.main.automation.conversationSelfCompact.onlyAnAgentOfThis,
      }
    const session = deps.sessionOf(caller.workspaceId, caller.agentId)
    if (!session)
      return {
        ok: false,
        code: 'not_a_chat',
        message: copy.main.automation.conversationSelfCompact.yourConversationIsNotA,
      }
    const cli = cliForConversationProvider(session.providerId) ?? session.providerId
    if (!SELF_COMPACT_CLIS.has(cli))
      return {
        ok: false,
        code: 'cannot_compact',
        message: copy.main.automation.conversationSelfCompact.thisChatRunsWhichHas(cli),
      }
    const answer = { workspaceId: caller.workspaceId, agentId: caller.agentId, cli }
    // Mid-turn, as an agent asking always is: held for the turn's end. The
    // same agent asking again is told the same.
    const held = pending.get(session.sessionId) !== undefined
    if (held || turnRunning(session)) {
      if (!held) pending.hold(session.sessionId, { workspaceId: caller.workspaceId, agentId: caller.agentId })
      return { ok: true, ...answer, compactsWhenTurnEnds: true }
    }
    // Between turns (a call no turn of the chat made): sent now.
    const sentNow = await sendNow(session)
    if (!sentNow.ok)
      return {
        ok: false,
        code: 'send_failed',
        message: sentNow.message ?? copy.main.automation.conversationSelfCompact.theCompactionCouldNotBe,
      }
    return { ok: true, ...answer, compacting: true }
  }

  function compactAfterTurn(sessionId: string, { workspaceId, agentId }: Pending): void {
    if (deps.messageWaiting?.(workspaceId)) {
      deps.log?.('A chat its agent asked to compact was left as it is: a message waits to go in.')
      return
    }
    const session = deps.sessionOf(workspaceId, agentId)
    if (!session || session.sessionId !== sessionId || turnRunning(session)) {
      deps.log?.('A chat its agent asked to compact was left as it is: it had moved on.')
      return
    }
    void sendNow(session).then((answer) => {
      if (!answer.ok) deps.log?.(`A chat its agent asked to compact was not compacted: ${answer.message ?? 'refused'}`)
    })
  }

  return {
    request,
    onConversationEvent: pending.onConversationEvent,
    /** Whether a compaction waits on the session's turn. Exposed for tests. */
    compactsWhenTurnEnds: (sessionId: string) => pending.get(sessionId) !== undefined,
  }
}
