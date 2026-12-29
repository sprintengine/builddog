import { readAgentFailure, type AgentFailure } from '../../packages/conversation-protocol/src/failure'
import type { AgentState } from '../shared/agent-state'
import type { ConversationEvent, ConversationSessionSummary } from '../shared/conversation-runtime'
import { errorMessage } from '../shared/errors'

/**
 * A sub-agent's life after `subagent.start` (subagent-tools.ts), in the core,
 * beside the runtime whose events it hears.
 *
 * A sub-agent runs for one task. When its first turn ends the outcome goes on
 * its record (`AgentState.subagentEnd`) and its session rests, as a settled
 * chat's does, keeping the transcript. The record is what every window and a
 * restart read, so nothing here has to survive on its own. A command that it
 * left running may wake it later, and what it says then is still about its
 * task: the end moves to that turn, and the result with it (`reportsAgain`).
 * A person may send it a follow-up, which resumes it as any resting chat, and
 * the outcome and result stay the task's. Its parent may give it another task in the same CLI
 * session (`subagent.resume`): a round, which clears the end and is recorded
 * as one (`AgentState.subagentRound`), and whose own end and result are then
 * the sub-agent's.
 *
 * It also goes with its parent: a parent's interrupted turn stops the
 * sub-agents it has running, and a parent removed from its workspace takes its
 * sub-agents and their transcripts along. A parent settled or snoozed takes
 * nothing with it: its sub-agents work on, and their notices wait for it.
 */

export const SUBAGENT_RESULT_MAX_CHARS = 20_000
// A sub-agent's first turn is near the start of a short transcript. This only
// bounds how far a read looks once follow-ups have been sent to it.
const RESULT_READ_TURNS = 50

export type SubagentEnd = NonNullable<AgentState['subagentEnd']>

export type SubagentResult = { text: string; truncated: boolean }

export type SubagentRound = NonNullable<AgentState['subagentRound']>

type ChatRef = { workspaceId: string; agentId: string }

/** Whether a chat's process still runs background agents or shells, which end with it. */
function runsBackgroundWork(
  summary: Pick<ConversationSessionSummary, 'backgroundAgents' | 'backgroundTasks'>,
): boolean {
  return Boolean(summary.backgroundAgents || summary.backgroundTasks?.length)
}

/** What a chat that let go of its turn says of itself, as far as its rest needs. */
type IdleSummary = Pick<
  ConversationSessionSummary,
  'sessionId' | 'workspaceId' | 'agentId' | 'backgroundAgents' | 'backgroundTasks'
>

export type SubagentLifecycleDeps = {
  /** The agents of a workspace by id, or null when it is not on record here. */
  agentsOf(workspaceId: string): Readonly<Record<string, AgentState>> | null
  /** Every workspace on record, for what a restart has to tidy. */
  workspaceIds(): string[]
  /** Write how it ended. One that waited for its turn waits no more. */
  writeEnd(chat: ChatRef, end: SubagentEnd): void
  /** Write a later end over the one on record. A next task that waits for its turn goes on waiting. */
  moveEnd(chat: ChatRef, end: SubagentEnd): void
  /** Start a round: its end and its wait for a turn are cleared and the round written, in one change of the record. */
  writeRound(chat: ChatRef, round: SubagentRound): void
  removeAgent(chat: ChatRef): void
  session(chat: ChatRef): ConversationSessionSummary | undefined
  /**
   * Whether it asked the person for something its task goes on with, a secret
   * say. Its turn's end is not its own then: the answer starts the next turn.
   */
  awaitsPerson?(chat: ChatRef): boolean
  /**
   * Whether a chat's sub-agents work on when its own turn is stopped or its
   * session closes: a project's threads, which outlast each turn of its agent
   * and have a Stop of their own. They still go when the chat is deleted.
   */
  outlastsParent?(parent: ChatRef): boolean
  interrupt(sessionId: string): Promise<unknown>
  /** End the session's process and keep its transcript, as Settle does. */
  rest(sessionId: string): Promise<unknown>
  /** The chat's newest `turns` turns, oldest first. */
  readEvents(chat: ChatRef, turns: number): Promise<readonly ConversationEvent[]>
  deleteTranscript(chat: ChatRef): Promise<unknown>
  now?: () => number
  log?: (message: string) => void
}

export type SubagentLifecycle = {
  onConversationEvent(event: ConversationEvent): void
  onSessionIdle(summary: IdleSummary): void
  /** A workspace's agents changed: a sub-agent whose parent left goes with it. */
  onAgentsChanged(workspaceId: string): void
  /**
   * Read as the app starts: what was running when it last quit is over.
   * `appStartedAt` leaves alone what this run has started before the read.
   */
  reconcile(appStartedAt?: number): void
  /**
   * Stop one, as `subagent.cancel` does. Ended already, it keeps its outcome,
   * and one that waited for a sign-in no longer does.
   */
  stop(chat: ChatRef): Promise<void>
  /** Hear each sub-agent stopped on purpose: nothing about one is news to its parent (agent-launch-notices.ts). */
  onStopped(listener: (chat: ChatRef) => void): void
  /**
   * Its task never went, or was refused: it failed before it began. `failure`
   * is what kind of failure that was, where it is known, and `task` the task
   * that did not go, kept for one whose CLI has to be signed in first.
   */
  fail(chat: ChatRef, message: string, refused?: { failure?: AgentFailure | null; task?: string }): void
  /** Whether its latest round has begun and its chat has not taken the round's task yet. */
  awaitsTask(chat: ChatRef): boolean
  /**
   * Its parent gave it another task (`subagent.resume`): the round after the
   * last, now, so it reads as starting until its session takes the task, and
   * its next end is this round's. Answers the round, or null for one that is
   * not an ended sub-agent.
   */
  beginRound(chat: ChatRef, task: string): SubagentRound | null
  /** Its final reply, read from its transcript. Null while it has none. */
  result(chat: ChatRef): Promise<SubagentResult | null>
}

// As a window refreshes its own list of sessions, so a paired machine's Agents
// tab is as current as this machine's.
const SUBAGENT_CHANGE_DELAY_MS = 300

/**
 * Hears that a chat's sub-agents may read differently, for a paired machine
 * following that chat (`conversation-subagents`): a record written (one
 * started or ended), or a session moved. A session says so by its events, whose
 * streamed words move nothing a sub-agent's row says. Once per burst, on a
 * trailing timer, since an event can land before the summary it changes.
 */
export function subagentChangesOf(
  sources: {
    onEvent(listener: (event: ConversationEvent) => void): () => void
    onRecords(listener: () => void): () => void
  },
  delayMs = SUBAGENT_CHANGE_DELAY_MS,
): (listener: () => void) => () => void {
  return (listener) => {
    let timer: ReturnType<typeof setTimeout> | null = null
    const soon = () => {
      if (timer) return
      timer = setTimeout(() => {
        timer = null
        listener()
      }, delayMs)
      timer.unref?.()
    }
    const stopEvents = sources.onEvent((event) => {
      if (event.type === 'content_delta' || event.type === 'reasoning_delta') return
      if (event.type === 'tool_output' && event.payload?.partial === true) return
      soon()
    })
    const stopRecords = sources.onRecords(soon)
    return () => {
      if (timer) clearTimeout(timer)
      timer = null
      stopEvents()
      stopRecords()
    }
  }
}

/** How each runtime says a turn was stopped, as `conversation-attention.ts` reads it. */
export function turnWasInterrupted(event: ConversationEvent): boolean {
  if (event.type === 'turn_completed') return event.payload?.interrupted === true
  return event.payload?.reason === 'interrupted' || event.payload?.message === 'interrupted'
}

/**
 * Whether a turn's end is a later report of a task that had ended: the agent
 * went on by itself, woken by its own background work, and said something. One
 * that someone stopped stays stopped.
 */
export function reportsAgain(agent: Pick<AgentState, 'subagentEnd'>, event: ConversationEvent): boolean {
  if (event.type !== 'turn_completed' || event.payload?.ownReport !== true) return false
  return agent.subagentEnd !== undefined && agent.subagentEnd.status !== 'stopped' && !turnWasInterrupted(event)
}

export function createSubagentLifecycle(deps: SubagentLifecycleDeps): SubagentLifecycle {
  const now = deps.now ?? Date.now
  const log = deps.log ?? (() => undefined)
  const quietly = (work: Promise<unknown>, what: string) =>
    void work.catch((error: unknown) => {
      log(`${what}: ${errorMessage(error)}`)
    })

  const agentOf = (chat: ChatRef) => deps.agentsOf(chat.workspaceId)?.[chat.agentId]
  const stoppedListeners = new Set<(chat: ChatRef) => void>()

  function childrenOf(chat: ChatRef): ChatRef[] {
    return Object.entries(deps.agentsOf(chat.workspaceId) ?? {})
      .filter(([, agent]) => agent?.subagentOf?.agentId === chat.agentId)
      .map(([agentId]) => ({ workspaceId: chat.workspaceId, agentId }))
  }

  // The rounds whose chat has not taken their task yet. A session that failed
  // gives way to a fresh one as the task goes out, and its close is not the end
  // of the round that has only just begun.
  const awaitingTask = new Set<string>()
  const keyOf = (chat: ChatRef) => JSON.stringify([chat.workspaceId, chat.agentId])

  function end(
    chat: ChatRef,
    status: SubagentEnd['status'],
    at: number,
    why: Pick<SubagentEnd, 'error' | 'failure' | 'unsentTask'> = {},
  ): void {
    const agent = agentOf(chat)
    if (!agent?.subagentOf || agent.subagentEnd) return
    awaitingTask.delete(keyOf(chat))
    deps.writeEnd(chat, {
      at,
      status,
      ...(why.error ? { error: why.error } : {}),
      ...(why.failure ? { failure: why.failure } : {}),
      ...(why.unsentTask && why.failure?.kind === 'auth_expired' ? { unsentTask: why.unsentTask } : {}),
    })
  }

  // A sub-agent told to stop is not started again by a sign-in that comes later.
  async function cancel(chat: ChatRef): Promise<void> {
    const agent = agentOf(chat)
    const ended = agent?.subagentEnd
    // Its next task waited for a turn: that task is dropped, and what it did before stands.
    if (ended && agent.subagentQueued) {
      deps.writeEnd(chat, ended)
      for (const listener of stoppedListeners) listener(chat)
      return
    }
    if (ended?.failure?.kind === 'auth_expired') {
      const { failure: _signIn, unsentTask: _task, ...rest } = ended
      deps.writeEnd(chat, rest)
    }
    await stop(chat)
  }

  async function stop(chat: ChatRef): Promise<void> {
    const agent = agentOf(chat)
    if (!agent?.subagentOf) return
    if (agent.subagentEnd) {
      // An ended one keeps its outcome and result. Its process is kept only
      // for the background work that it started, and a stop ends that too.
      const session = deps.session(chat)
      if (session && session.status !== 'stopped' && runsBackgroundWork(session)) await deps.rest(session.sessionId)
      return
    }
    // Before the interrupt, so the turn it ends reads as stopped, not failed.
    end(chat, 'stopped', now())
    for (const listener of stoppedListeners) listener(chat)
    const session = deps.session(chat)
    if (!session || session.status === 'stopped') return
    if (session.status !== 'ready' || session.turnStartedAt !== undefined) {
      await deps.interrupt(session.sessionId).catch(() => undefined)
    }
    await deps.rest(session.sessionId)
  }

  function stopChildren(parent: ChatRef, children = childrenOf(parent)): void {
    if (deps.outlastsParent?.(parent)) return
    // not-copy: this only goes to the log, which no window shows.
    for (const child of children) quietly(stop(child), `Sub-agent ${child.agentId} was not stopped`)
  }

  function onConversationEvent(event: ConversationEvent): void {
    const chat = { workspaceId: event.workspaceId, agentId: event.agentId }
    const agent = agentOf(chat)
    if (!agent) return
    const turnEnded = (event.type === 'turn_completed' || event.type === 'turn_failed') && !event.payload?.steered
    if (agent.subagentOf) {
      if (event.type === 'user_message') awaitingTask.delete(keyOf(chat))
      if (turnEnded) {
        if (turnWasInterrupted(event)) end(chat, 'stopped', event.createdAt)
        else if (event.type === 'turn_completed') {
          if (deps.awaitsPerson?.(chat)) return
          if (reportsAgain(agent, event)) deps.moveEnd(chat, { at: event.createdAt, status: 'completed' })
          else end(chat, 'completed', event.createdAt)
        } else {
          const message = typeof event.payload?.message === 'string' ? event.payload.message : undefined
          const failure = readAgentFailure(event.payload?.failure)
          end(chat, 'failed', event.createdAt, {
            ...(message ? { error: message } : {}),
            ...(failure ? { failure } : {}),
          })
        }
      } else if (event.type === 'session_closed' && !awaitingTask.has(keyOf(chat)) && !deps.awaitsPerson?.(chat))
        end(chat, 'stopped', event.createdAt)
      return
    }
    if (turnEnded && turnWasInterrupted(event)) stopChildren(chat)
    // A quit closes every session. A sub-agent that waits on the person loses
    // no work by it, and goes on with the answer when the app is back.
    // A chat that goes on in a new session has no child still working, and
    // one that ended keeps the background work that it left.
    else if (event.type === 'session_closed' && event.payload?.chatGoesOn !== true)
      stopChildren(
        chat,
        childrenOf(chat).filter((each) => !deps.awaitsPerson?.(each)),
      )
  }

  function onSessionIdle(summary: IdleSummary): void {
    const agent = agentOf(summary)
    if (!agent?.subagentOf || !agent.subagentEnd) return
    // Background agents and shells live inside the chat's CLI process and are
    // lost when it ends, so a chat with any still running is not put to rest.
    // The idle sweep ends its process once that work is done.
    if (runsBackgroundWork(summary)) return
    // not-copy: this only goes to the log, which no window shows.
    quietly(deps.rest(summary.sessionId), `Sub-agent ${summary.agentId} did not rest`)
  }

  function onAgentsChanged(workspaceId: string): void {
    const agents = deps.agentsOf(workspaceId)
    if (!agents) return
    for (const [agentId, agent] of Object.entries(agents)) {
      if (!agent?.subagentOf || agents[agent.subagentOf.agentId]) continue
      const chat = { workspaceId, agentId }
      quietly(
        stop(chat).then(async () => {
          await deps.deleteTranscript(chat)
          deps.removeAgent(chat)
        }),
        // not-copy: this only goes to the log, which no window shows.
        `Sub-agent ${agentId} outlived its parent`,
      )
    }
  }

  function reconcile(appStartedAt = Number.POSITIVE_INFINITY): void {
    for (const workspaceId of deps.workspaceIds()) {
      for (const [agentId, agent] of Object.entries(deps.agentsOf(workspaceId) ?? {})) {
        // One that waits for its turn lost nothing: it has not started.
        if (!agent?.subagentOf || agent.subagentEnd || agent.subagentQueued) continue
        const chat = { workspaceId, agentId }
        if ((agent.subagentRound?.startedAt ?? agent.subagentOf.startedAt) >= appStartedAt) continue
        if (deps.awaitsPerson?.(chat)) continue
        const session = deps.session(chat)
        if (!session || session.status === 'stopped') end(chat, 'stopped', now())
      }
      onAgentsChanged(workspaceId)
    }
  }

  function beginRound(chat: ChatRef, task: string): SubagentRound | null {
    const agent = agentOf(chat)
    if (!agent?.subagentOf || !agent.subagentEnd) return null
    const round: SubagentRound = {
      n: (agent.subagentRound?.n ?? 1) + 1,
      startedAt: now(),
      ...(task ? { task } : {}),
    }
    deps.writeRound(chat, round)
    awaitingTask.add(keyOf(chat))
    return round
  }

  async function result(chat: ChatRef): Promise<SubagentResult | null> {
    const agent = agentOf(chat)
    const events = await deps.readEvents(chat, RESULT_READ_TURNS)
    // The result is the task's, up to its last report (`reportsAgain`), and not
    // a later follow-up's; after a resume, the
    // latest round's, and never an earlier round's reply when it has none.
    const until = agent?.subagentEnd?.at ?? Number.POSITIVE_INFINITY
    const from = agent?.subagentRound?.startedAt ?? Number.NEGATIVE_INFINITY
    // Loaded with a read, as conversation.read loads it: it brings the export's
    // Markdown parser, which the server bundle checks for at start.
    const { chatMessagesOf } = await import('./automation/conversation-chat-read')
    const { messages } = chatMessagesOf(
      events.filter((event) => event.createdAt >= from && event.createdAt <= until),
      SUBAGENT_RESULT_MAX_CHARS,
    )
    const last = messages[messages.length - 1]
    if (!last || last.from !== 'agent') return null
    return { text: last.text, truncated: last.cut === true }
  }

  return {
    onConversationEvent,
    onSessionIdle,
    onAgentsChanged,
    reconcile,
    stop: cancel,
    onStopped: (listener) => void stoppedListeners.add(listener),
    fail: (chat, message, refused) =>
      end(chat, 'failed', now(), {
        error: message,
        ...(refused?.failure ? { failure: refused.failure } : {}),
        ...(refused?.task ? { unsentTask: refused.task } : {}),
      }),
    awaitsTask: (chat) => awaitingTask.has(keyOf(chat)),
    beginRound,
    result,
  }
}
