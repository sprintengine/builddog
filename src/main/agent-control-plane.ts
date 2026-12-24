import type { AgentPhase, AgentStateSource, TerminalSessionSnapshot } from '../shared/electron-api'
import type {
  ConversationMessageOrigin,
  ConversationPromptHookAs,
  ConversationSessionSummary,
} from '../shared/conversation-runtime'
import { bracketedTerminalPaste } from '../shared/terminal-paste'
import { errorMessage } from '../shared/errors'
import { copy } from '../shared/copy'

/**
 * The one main-process path that drives an agent session on someone's behalf.
 *
 * What Studio or an extension sends — a launch notice, text an extension types
 * into a terminal — goes through this service instead of reaching for
 * `pty.write()` on its own. What that buys:
 *
 * - **Single writer per session.** Concurrent callers are serialized on a
 *   per-session queue, so two prompts can never interleave their bytes into
 *   one garbled line. A whole `send` (paste + submit) is ONE queue entry, so
 *   nothing slips between the text and its carriage return.
 * - **Submit determinism in one place.** Bracketed paste for the text and a
 *   separately-dispatched carriage return for submit, instead of each feature
 *   reinventing the pair.
 * - **Per-transport dispatch.** PTY sessions take the write queue,
 *   conversation sessions (`conversation-runtime.ts`) take a structured
 *   message send. Routing by transport is the point — writing `\r` at a
 *   conversation session does nothing and reports success.
 * - **Headless safety.** It lives in main and holds no window reference, so it
 *   works with every window closed.
 */

/**
 * A session as the control plane sees it, normalized across the two runtimes
 * so a caller has one shape to look through.
 */
export type ControlPlaneSession = {
  sessionId: string
  transport: 'terminal' | 'conversation'
  alive: boolean
  workspaceId?: string
  /**
   * The workspace a terminal agent was launched in, when it has since been
   * moved to another chat: the one its MCP calls go on naming.
   */
  launchWorkspaceId?: string
  agentId?: string
  cli?: string
  /**
   * The agent's lifecycle phase: hook-reported once frames arrive, lifecycle-
   * stamped (`starting`/`stalled`/`exited`/`failed`) otherwise — never guessed
   * from output timing (see `agent-state.ts`). Absent for plain shell
   * terminals, which have no agent to be idle or working.
   */
  phase?: AgentPhase
  /**
   * Where a terminal agent's phase came from: `hook` for the CLI's own
   * lifecycle hooks, `lifecycle` for a stamp (`starting` at spawn, `stalled`
   * from the watchdog). Only a hook-reported phase moves when a turn ends.
   * Absent for a chat, whose phase is its runtime's, and a plain shell.
   */
  phaseSource?: AgentStateSource
  lastInputAt?: number | null
  /** When something was last typed or pasted into a terminal (not a focus report). */
  lastKeyInputAt?: number | null
  /** When a terminal agent's last turn ended, by its hooks. */
  lastTurnEndedAt?: number | null
  /** A chat's conversation provider (`claude-agent`, `codex-agent`…). */
  providerId?: string
}

type ControlPlaneFailureReason =
  | 'not_found'
  | 'not_alive'
  | 'busy'
  | 'user_typing'
  | 'unsupported'
  | 'write_failed'
  /** An extension's hook refused it; the message names the extension and why. */
  | 'refused'
  /** Whoever asked for a write may no longer make it, as asked right before it went out (`stillMay`). */
  | 'withdrawn'

type ControlPlaneFailure = { ok: false; sessionId: string; reason: ControlPlaneFailureReason; message: string }

export type ControlPlaneResult = { ok: true } | ControlPlaneFailure

export type ControlPlaneSendOptions = {
  /**
   * Hold a terminal send, for this long at most, until the session is idle or
   * awaiting input and no one has typed into it recently. Without it the text
   * is pasted as things stand.
   *
   * The gate waits INSIDE the session's queue, so ordering is preserved — and
   * so anything else queued for that session waits behind it. Gating outside
   * the queue would let a sibling send make the agent busy again between the
   * gate and the paste, which is the collision the gate exists to prevent.
   */
  readyTimeoutMs?: number
  /**
   * Checked INSIDE the session's queue, immediately before the text is typed:
   * a reason the send must not happen now, or null. For a send whose safety
   * depends on the prompt as it stands (compacting types `/compact` at an
   * empty prompt), a check made before the send is queued can be stale by the
   * time the send before it in the queue has finished.
   */
  precondition?: () => string | null
  /**
   * Who the message is from, for a chat: a chat records it on the turn's
   * `user_message`, so a notice Studio sends is drawn as Studio's and never
   * counted as the person writing. A terminal has no record to mark; its
   * agent reads the words alone.
   */
  origin?: ConversationMessageOrigin
  /**
   * A terminal send that must not land on a draft: refused as `user_typing`
   * when anyone has typed into the session since its agent's last turn ended
   * (this service's own writes aside), however long ago. The typing gate only
   * looks back a moment, and a person who paused mid-sentence has a draft at
   * the prompt that a submitted send would take with it.
   */
  holdForDraft?: boolean
}

type ControlPlaneTerminalPort = {
  list(): TerminalSessionSnapshot[]
  write(sessionId: string, data: string): void
}

export type ControlPlaneConversationPort = {
  list(): ConversationSessionSummary[]
  /** `code: 'busy'` is a turn already running (or awaiting approval): the message was not sent. */
  sendTurn(input: {
    sessionId: string
    message: string
    origin?: ConversationMessageOrigin
    hookAs?: ConversationPromptHookAs
  }): Promise<{ ok: boolean; message?: string; code?: string }>
}

/** What extensions' hooks make of something about to be sent: null when none hooks it. */
export type ControlPlaneHookAnswer = Promise<{ ok: true; text: string } | { ok: false; message: string }> | null

/**
 * Extensions' hooks on what the plane hands an agent or types into a terminal
 * (`agent.prompt.before`, `terminal.write.before`), asked inside the
 * session's queue so writes to one session stay in order while a hook decides.
 * A chat's message is checked by the runtime's own door instead, which every
 * send to a chat comes through: the plane says what it is (`chatPrompt`).
 */
export type ControlPlaneHooks = {
  /** A terminal agent's prompt. */
  prompt(session: ControlPlaneSession, text: string): ControlPlaneHookAnswer
  /** A raw write: its text, and whether it ends with Enter (a trailing `\r`), each of which a hook may change. */
  write(session: ControlPlaneSession, text: string, enter: boolean): ControlPlaneWriteHookAnswer
  /** What a message to a chat is, for the runtime's prompt hooks. */
  chatPrompt(): ConversationPromptHookAs
}

/** What extensions' hooks make of a raw write: null when none hooks it. */
export type ControlPlaneWriteHookAnswer = Promise<
  { ok: true; text: string; enter: boolean } | { ok: false; message: string }
> | null

export type AgentControlPlaneDeps = {
  terminal: ControlPlaneTerminalPort
  /**
   * Absent in hosts that run no conversation sessions. A target that resolves
   * to nothing then fails as `not_found`, which is the truth — it never
   * silently falls through to a PTY write.
   */
  conversation?: ControlPlaneConversationPort
  now?: () => number
  delay?: (ms: number) => Promise<void>
  hooks?: ControlPlaneHooks
}

/** Gap between the pasted text and the carriage return that submits it. */
const SUBMIT_DELAY_MS = 50
const READY_POLL_INTERVAL_MS = 100
/**
 * How long after someone else's keystroke an automated send stands down. The
 * race the item names: a queue flush and a human typing in the same pane
 * collide into one unreadable prompt line, and the human's text is the one
 * that gets mangled.
 */
const USER_TYPING_QUIET_MS = 1_500

const READY_PHASES: ReadonlySet<AgentPhase> = new Set<AgentPhase>(['idle', 'awaiting_input'])

export class AgentControlPlane {
  private readonly deps: AgentControlPlaneDeps
  private readonly now: () => number
  private readonly delay: (ms: number) => Promise<void>
  /** Per-session tail of the write chain. One writer per session, always. */
  private readonly queues = new Map<string, Promise<void>>()
  /**
   * The input timestamps this service itself put on a session. Both a human's
   * keystrokes and our own writes bump them, so without remembering ours we
   * would read every automated send as someone typing.
   */
  private readonly ownInput = new Map<string, Pick<ControlPlaneSession, 'lastInputAt' | 'lastKeyInputAt'>>()

  constructor(deps: AgentControlPlaneDeps) {
    this.deps = deps
    this.now = deps.now ?? (() => Date.now())
    this.delay = deps.delay ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)))
  }

  /** Every session the plane can address, both transports, newest runtime state. */
  listSessions(): ControlPlaneSession[] {
    const terminals = this.deps.terminal.list().map(toTerminalSession)
    const conversations = this.deps.conversation?.list().map(toConversationSession) ?? []
    return [...terminals, ...conversations]
  }

  /**
   * Deliver `text` to a session as a turn. The whole delivery occupies one
   * queue slot, so a concurrent caller cannot land between the text and its
   * carriage return.
   */
  async send(
    { sessionId }: { sessionId: string },
    text: string,
    options: ControlPlaneSendOptions = {},
  ): Promise<ControlPlaneResult> {
    const session = this.findSession(sessionId)
    if (!session) return notFound(sessionId)
    if (!session.alive) return notAlive(sessionId)
    if (session.transport === 'conversation') {
      return this.enqueue(sessionId, () => this.sendConversationTurn(sessionId, text, options.origin))
    }
    return this.enqueue(sessionId, async () => {
      // Nothing is awaited when no extension hooks it.
      const pending = this.deps.hooks?.prompt(session, text)
      const answer = pending ? await pending : { ok: true as const, text }
      if (!answer.ok) return failure(sessionId, 'refused', answer.message)
      return this.sendTerminalPrompt(sessionId, answer.text, options)
    })
  }

  /**
   * Raw ordered write, for callers that own their own byte sequence (keystroke
   * forwarding, control characters). It takes the same per-session queue as
   * `send`, so a raw write and a prompt delivery cannot interleave — but it
   * carries none of the determinism: no bracketed paste, no separate submit.
   * Prefer `send` for anything that is a prompt. `stillMay`, given, is asked
   * right before the bytes go out, after the queue and the write hooks.
   */
  async write(
    { sessionId }: { sessionId: string },
    data: string,
    options: { stillMay?: () => string | null } = {},
  ): Promise<ControlPlaneResult> {
    const session = this.findSession(sessionId)
    if (!session) return notFound(sessionId)
    if (session.transport === 'conversation') {
      return failure(sessionId, 'unsupported', copy.main.agentControlPlane.aConversationSessionTakesMessages)
    }
    if (!session.alive) return notAlive(sessionId)
    return this.enqueue(sessionId, async () => {
      // Enter is its own field for the hooks, as the bytes end with it or not.
      const enter = data.endsWith('\r')
      const pending = this.deps.hooks?.write(session, enter ? data.slice(0, -1) : data, enter)
      const answer = pending ? await pending : null
      if (answer && !answer.ok) return failure(sessionId, 'refused', answer.message)
      // Asked last, after the queue and the hooks: the writer may have lost the right meanwhile.
      const withdrawn = options.stillMay?.()
      if (withdrawn) return failure(sessionId, 'withdrawn', withdrawn)
      return this.writeTerminal(sessionId, answer ? `${answer.text}${answer.enter ? '\r' : ''}` : data)
    })
  }

  // ── Internals ─────────────────────────────────────────────────────────────

  private async sendTerminalPrompt(
    sessionId: string,
    text: string,
    options: ControlPlaneSendOptions,
  ): Promise<ControlPlaneResult> {
    if (options.readyTimeoutMs !== undefined) {
      const gate = await this.awaitReady(sessionId, options.readyTimeoutMs)
      if (!gate.ok) return gate
    }

    const before = this.findTerminal(sessionId)
    if (!before?.alive) return notAlive(sessionId)
    const blocked = options.precondition?.()
    if (blocked) return failure(sessionId, 'unsupported', blocked)
    if (options.holdForDraft && this.hasDraftSinceTurnEnd(before)) {
      return failure(sessionId, 'user_typing', copy.main.agentControlPlane.agentSessionWasTypedInto(sessionId))
    }

    const pasted = this.writeTerminal(sessionId, bracketedTerminalPaste(text))
    if (!pasted.ok) return pasted

    // The carriage return is dispatched separately from the paste on purpose:
    // a CR inside the bracketed block is literal text to the agent's line
    // editor, not the Enter key that submits the turn.
    await this.delay(SUBMIT_DELAY_MS)
    return this.writeTerminal(sessionId, '\r')
  }

  private async sendConversationTurn(
    sessionId: string,
    message: string,
    origin: ConversationMessageOrigin | undefined,
  ): Promise<ControlPlaneResult> {
    const conversation = this.deps.conversation
    if (!conversation) {
      return failure(sessionId, 'unsupported', copy.main.agentControlPlane.thisHostRunsNoConversation)
    }
    const hookAs = this.deps.hooks?.chatPrompt()
    const result = await conversation.sendTurn({
      sessionId,
      message,
      ...(origin ? { origin } : {}),
      ...(hookAs ? { hookAs } : {}),
    })
    if (result.ok) return { ok: true }
    return failure(
      sessionId,
      // A chat refuses a second turn rather than queueing it: that is "not
      // now", which a caller retries, not a failed write. An extension's
      // refusal is the send's, in its words.
      result.code === 'busy' ? 'busy' : result.code === 'refused_by_extension' ? 'refused' : 'write_failed',
      result.message ?? copy.main.agentControlPlane.conversationTurnWasRejected,
    )
  }

  /**
   * Hold until the session is idle/awaiting input AND nobody else has typed
   * into it recently, or the window expires. Both halves matter: pasting into
   * a working agent buffers the text into its next turn, and pasting over
   * someone's half-typed line mangles what they were writing.
   */
  private async awaitReady(sessionId: string, timeoutMs: number): Promise<ControlPlaneResult> {
    const deadline = this.now() + timeoutMs
    for (;;) {
      const session = this.findTerminal(sessionId)
      if (!session) return notFound(sessionId)
      if (!session.alive) return notAlive(sessionId)

      const typing = this.isUserTyping(session)
      // No phase at all is a plain shell terminal: there is no agent turn to be
      // mid-way through, so readiness is only about the person at the keyboard.
      const ready = session.phase === undefined || READY_PHASES.has(session.phase)
      if (ready && !typing) return { ok: true }

      if (this.now() >= deadline) {
        return typing
          ? failure(sessionId, 'user_typing', copy.main.agentControlPlane.agentSessionIsBeingTyped(sessionId))
          : failure(sessionId, 'busy', copy.main.agentControlPlane.agentSessionWasStillBusy(sessionId, timeoutMs))
      }
      await this.delay(READY_POLL_INTERVAL_MS)
    }
  }

  private hasDraftSinceTurnEnd(session: ControlPlaneSession): boolean {
    const typed = session.lastKeyInputAt
    if (typed == null) return false
    if (this.ownInput.get(session.sessionId)?.lastKeyInputAt === typed) return false
    return session.lastTurnEndedAt == null || typed > session.lastTurnEndedAt
  }

  private isUserTyping(session: ControlPlaneSession): boolean {
    if (session.lastInputAt == null) return false
    if (this.ownInput.get(session.sessionId)?.lastInputAt === session.lastInputAt) return false
    return this.now() - session.lastInputAt < USER_TYPING_QUIET_MS
  }

  private writeTerminal(sessionId: string, data: string): ControlPlaneResult {
    // The runtime's write is a no-op for a session that has exited or been
    // disposed, so without this check the plane would report a delivery that
    // never happened. Re-checked per write, not once per send: the second half
    // of a paste+submit pair can land after the agent died.
    if (!this.findTerminal(sessionId)?.alive) return notAlive(sessionId)
    try {
      this.deps.terminal.write(sessionId, data)
    } catch (error) {
      return failure(sessionId, 'write_failed', errorMessage(error))
    }
    // Re-read the timestamps our own write just stamped, so the user-typing
    // guards can tell this service's input apart from a person's.
    const after = this.findTerminal(sessionId)
    if (after) this.ownInput.set(sessionId, { lastInputAt: after.lastInputAt, lastKeyInputAt: after.lastKeyInputAt })
    return { ok: true }
  }

  private findSession(sessionId: string): ControlPlaneSession | undefined {
    return this.listSessions().find((session) => session.sessionId === sessionId)
  }

  /** As `findSession`, without listing every chat: the terminal path looks several times per send. */
  private findTerminal(sessionId: string): ControlPlaneSession | undefined {
    const snapshot = this.deps.terminal.list().find((session) => session.sessionId === sessionId)
    return snapshot && toTerminalSession(snapshot)
  }

  /**
   * One writer per session. Each job runs only after the previous one settles,
   * and a job that throws does not poison the chain for the next caller.
   */
  private enqueue(sessionId: string, job: () => Promise<ControlPlaneResult>): Promise<ControlPlaneResult> {
    const run = (this.queues.get(sessionId) ?? Promise.resolve()).then(job)
    const settled = run.then(
      () => undefined,
      () => undefined,
    )
    this.queues.set(sessionId, settled)
    void settled.then(() => {
      if (this.queues.get(sessionId) !== settled) return
      // Drop the chain once it is drained so a long-lived app does not retain
      // a promise per session that ever received a write. The typing-guard
      // timestamps outlive the chain (they are what tells the NEXT send that
      // the last keystroke was ours), so they are dropped only once the
      // session itself is gone from the runtime.
      this.queues.delete(sessionId)
      if (this.ownInput.has(sessionId) && !this.findTerminal(sessionId)) this.ownInput.delete(sessionId)
    })
    return run
  }
}

export function createAgentControlPlane(deps: AgentControlPlaneDeps): AgentControlPlane {
  return new AgentControlPlane(deps)
}

function failure(sessionId: string, reason: ControlPlaneFailureReason, message: string): ControlPlaneFailure {
  return { ok: false, sessionId, reason, message }
}

function notAlive(sessionId: string): ControlPlaneFailure {
  return failure(sessionId, 'not_alive', copy.main.agentControlPlane.agentSessionIsNoLonger(sessionId))
}

function notFound(sessionId: string): ControlPlaneFailure {
  return failure(sessionId, 'not_found', copy.main.agentControlPlane.noAgentSessionMatches(sessionId))
}

function toTerminalSession(snapshot: TerminalSessionSnapshot): ControlPlaneSession {
  return {
    sessionId: snapshot.sessionId,
    transport: 'terminal',
    alive: snapshot.processAlive,
    workspaceId: snapshot.workspaceId,
    ...(snapshot.launchWorkspaceId ? { launchWorkspaceId: snapshot.launchWorkspaceId } : {}),
    agentId: snapshot.agentId,
    cli: snapshot.cli,
    phase: snapshot.agentState?.phase,
    ...(snapshot.agentState ? { phaseSource: snapshot.agentState.source } : {}),
    lastInputAt: snapshot.lastInputAt,
    lastKeyInputAt: snapshot.lastKeyInputAt ?? null,
    lastTurnEndedAt: snapshot.lastTurnEndedAt ?? null,
  }
}

function toConversationSession(summary: ConversationSessionSummary): ControlPlaneSession {
  return {
    sessionId: summary.sessionId,
    transport: 'conversation',
    // A chat whose last turn failed is still there and takes the next
    // message, as it does from its own composer; only a stopped one is gone.
    alive: summary.status !== 'stopped',
    workspaceId: summary.workspaceId,
    agentId: summary.agentId,
    providerId: summary.providerId,
    phase: conversationPhase(summary.status),
  }
}

function conversationPhase(status: ConversationSessionSummary['status']): AgentPhase {
  switch (status) {
    case 'starting':
      return 'starting'
    case 'ready':
      return 'idle'
    case 'active':
      return 'thinking'
    case 'awaiting_approval':
      return 'awaiting_input'
    case 'stopped':
      return 'exited'
    case 'failed':
      return 'failed'
  }
}
