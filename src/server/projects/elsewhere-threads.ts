import { randomUUID } from 'node:crypto'

import type {
  StudioContainerPlace,
  StudioCreatedConversation,
  StudioListChange,
} from '../../../packages/studio-protocol/src/public'
import type { ConversationSubagentPlace } from '../../../packages/conversation-protocol/src/public'
import { presentStudioFailure } from '../../../packages/client-runtime/src/public'
import type { ConversationSubagentAnsweredPayload } from '../../../packages/conversation-protocol/src/events'
import { readConversationMessageOrigin } from '../../../packages/conversation-protocol/src/events'
import type { EnvironmentLaunchRequest } from '../../main/automation/conversation-tools'
import { LAUNCH_NOT_WANTED, type ConversationLaunchResult } from '../../main/conversation-launch-service'
import { createSubagentAnswers } from '../../main/subagent-answers'
import {
  createSubagentLifecycle,
  reportsAgain,
  SUBAGENT_RESULT_MAX_CHARS,
  turnWasInterrupted,
  type SubagentLifecycle,
  type SubagentResult,
} from '../../main/subagent-lifecycle'
import { subagentWorktreeName, taskLineOf } from '../../main/subagent-start'
import { defaultAgent, type AgentState, type QueuedSubagentStart } from '../../shared/agent-state'
import type { ConversationEvent, ConversationSessionSummary } from '../../shared/conversation-runtime'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import { writeProjectThreadTask } from '../../shared/project-thread'
import { environmentCommand } from '../core/environment-chat-calls'
import { createElsewhereMachines, type ElsewhereMachinesDeps, type MachineUp } from './elsewhere-machines'
import {
  isFollowed,
  mayGoOn,
  onItsTask,
  type ElsewhereAgent,
  type ElsewhereArtifact,
  type ElsewhereThread,
} from './elsewhere-record'
import { repositoryThere, type RepositoryThere, type RepositoryWanted } from './elsewhere-repository'
import type { Projects } from './projects'

// A project's threads that are chats on other machines.
//
// Such a thread is an ordinary chat there, and an ordinary sub-agent of the
// project's chat here: it is kept in the shape of one (`elsewhere-record.ts`),
// and its life is run by the same code. Its transcript is followed by the
// stream that a window follows it by, each event is put into the words of a
// sub-agent's own (`heardAs`), and the rules of a sub-agent's life
// (`main/subagent-lifecycle.ts`), of what is told to the agent that started it
// (`main/agent-launch-notices.ts`) and of the person's answers
// (`main/subagent-answers.ts`) read it from there. This file holds what is
// different: that the thread is somewhere else, and that the way there can be
// down. A lost connection ends nothing.

type ChatRef = { workspaceId: string; agentId: string }

export type ElsewhereReach = Pick<ElsewhereMachinesDeps, 'clients' | 'place' | 'wake'> & {
  launch(route: string, request: EnvironmentLaunchRequest): Promise<ConversationLaunchResult & { lost?: true }>
  /** A chat in a fresh container; absent where this computer makes none. */
  createInContainer?(input: {
    place: StudioContainerPlace
    folder: string | null
    agentId: string
    launchId: string
    name: string
    start: QueuedSubagentStart
  }): Promise<{ ok: true; conversation: StudioCreatedConversation } | { ok: false; code: string; message: string }>
  /** Which repository a folder here is a clone of; null for none, or one without a remote. */
  repositoryOf(folder: string): Promise<RepositoryWanted | null>
}

export type ElsewhereThreadsDeps = {
  list: Projects['elsewhere']
  ownEnvironmentId(): string
  /** What the project of a chat is called, for what its thread is sent. */
  projectName(chatId: string): string
  keepAnswer(parent: ChatRef, answered: ConversationSubagentAnsweredPayload): Promise<void> | void
  /** Tell the agent of one that failed after its call was answered. */
  reportFailed(chat: ChatRef, message: string): void
  /** Its machine sent one on by itself: what was still to be said of its stop is no longer true. */
  sentOn(chat: ChatRef): void
  log(message: string): void
  now?: () => number
  /** Stood in by tests, which cannot wait. */
  waits?: { retryMs?: number; lostMs?: number; neverBeganMs?: number; lookMs?: number; leaveMs?: number }
}

export type ElsewhereLaunch = { ok: true } | { ok: false; code: string; message: string; away?: true }

/** How many turns of a transcript are read at once, and how many times back for what was missed. */
const TURNS = 5
const PAGES_MAX = 40
/** A thread whose session is over there, without a word of how its turn ended, is over after this long. */
const LOST_AFTER_MS = 10_000
/** And one whose chat never took its first message, after this long. */
const NEVER_BEGAN_MS = 90_000
const LOOK_AFTER_MS = 300
/** The machine's own lists are read no more often than this. */
const LISTS_EVERY_MS = 3_000
/** The first wait after a machine that is there did not do what it was asked, which doubles each time. */
const PAUSE_MS = 5_000
/** How often such a thing is asked for before it has failed. */
const PAUSES_MAX = 5
/** What its machine calls a chat is that machine's to say, and stands in lists and in what the agent reads. */
const NAME_MAX_CHARS = 200
/** How long a machine has to delete a thread's chat before the project is gone without it. */
const LEAVE_WITHIN_MS = 15_000

const keyOf = (chat: ChatRef) => `${chat.workspaceId}\u0000${chat.agentId}`

/** What a row, a tool or a rule reads of a session; its transcript's words stay where they are. */
function trimmed(summary: ConversationSessionSummary, chat: ChatRef, offset: number): ConversationSessionSummary {
  const {
    firstUserText: _first,
    lastUserText: _last,
    lastAssistantText: _text,
    fileActivity: _files,
    promptCache: _cache,
    ...kept
  } = summary
  const here = <T extends number | undefined>(at: T) => (at === undefined ? at : at - offset) as T
  return without({
    ...kept,
    ...chat,
    createdAt: here(kept.createdAt),
    updatedAt: here(kept.updatedAt),
    lastTurnEndedAt: here(kept.lastTurnEndedAt),
    turnStartedAt: here(kept.turnStartedAt),
    workingSince: here(kept.workingSince),
    waitingSince: here(kept.waitingSince),
    lastUserMessageAt: here(kept.lastUserMessageAt),
  })
}

const without = <T extends object>(value: T): T =>
  Object.fromEntries(Object.entries(value).filter(([, member]) => member !== undefined)) as T

type Follow = {
  machine: MachineUp
  stop(): void
  /** The last event that was taken in. */
  seq: number
  look: ReturnType<typeof setTimeout> | null
  /** Since when its chat has no session that runs, while its task has not ended. */
  lostSince: number | null
  /** Its row in its machine's list, as it was last read. */
  row?: string
  /** Frames are taken one after another: an earlier page may have to be read in between. */
  taking: Promise<void>
}

/** One of a machine's own lists, by the name that its changes are told under. */
type FarList = StudioListChange['what']
type ListsRead = {
  timer: ReturnType<typeof setTimeout> | null
  at: number
  /** The lists that are to be read next. */
  due: Set<FarList>
  stop(): void
}

export type ElsewhereThreads = ReturnType<typeof createElsewhereThreads>

export function createElsewhereThreads(deps: ElsewhereThreadsDeps) {
  const now = deps.now ?? Date.now
  const waits = deps.waits ?? {}
  const words = copy.server.projects.elsewhere
  let reach: ElsewhereReach | null = null
  let machines: ReturnType<typeof createElsewhereMachines> | null = null
  let closed = false
  /** What a machine said when it did not make a chat, for when it never does. */
  const lostSaying = new Map<string, string>()
  const launching = new Map<string, Promise<ElsewhereLaunch>>()
  const delivering = new Map<string, Promise<{ ok: true } | { ok: false; message: string }>>()
  const follows = new Map<string, Follow>()
  const listsRead = new Map<string, ListsRead>()
  const cloning = new Map<string, Promise<RepositoryThere>>()
  /** The chats that a machine's list left out, and when that was first seen. */
  const missing = new Map<string, number>()
  /** What a machine that is there did not do when it was asked, and will be asked for again. */
  const pauses = new Map<string, { tries: number; timer: ReturnType<typeof setTimeout> | null }>()
  const changedListeners = new Set<(chatId: string) => void>()
  const eventListeners = new Set<(event: ConversationEvent) => void>()

  // ── The record ─────────────────────────────────────────────────────────────

  const find = ({ workspaceId, agentId }: ChatRef): ElsewhereThread | undefined =>
    deps.list.of(workspaceId).find((thread) => thread.agentId === agentId)

  const everyThread = (): { chat: ChatRef; thread: ElsewhereThread }[] =>
    deps.list
      .chats()
      .flatMap((workspaceId) =>
        deps.list.of(workspaceId).map((thread) => ({ chat: { workspaceId, agentId: thread.agentId }, thread })),
      )

  const tell = (chatId: string) => {
    for (const listener of changedListeners) listener(chatId)
  }

  function change(chat: ChatRef, next: (thread: ElsewhereThread) => ElsewhereThread | null): boolean {
    const thread = find(chat)
    if (!thread) return false
    const changed = next(thread)
    if (changed && JSON.stringify(changed) === JSON.stringify(thread)) return true
    if (!deps.list.set(chat.workspaceId, chat.agentId, changed && without(changed))) return false
    tell(chat.workspaceId)
    settleSoon()
    return true
  }

  const changeAgent = (chat: ChatRef, patch: Partial<ElsewhereAgent>): boolean =>
    change(chat, (thread) => ({ ...thread, agent: without({ ...thread.agent, ...patch }) }))

  /** Its chat is being made, now or as soon as its machine answers again: it has had its turn. */
  const beingMade = (chat: ChatRef, thread: ElsewhereThread): boolean =>
    !thread.place.chatId && (launching.has(keyOf(chat)) || thread.asked === true)

  // ── Asking again ───────────────────────────────────────────────────────────

  /**
   * Wait before a thread's machine is asked again for what it did not do. A
   * connection that went is made anew by itself, and what waits for it goes out
   * at once then. But a machine that is busy, answers too late or breaks over a
   * request keeps its connection, and would be asked without a pause for ever.
   * False once it was asked often enough.
   */
  function pause(chat: ChatRef): boolean {
    const thread = find(chat)
    if (!thread || !machines?.up(thread.place.environmentId)) return true
    const key = keyOf(chat)
    const known = pauses.get(key)
    if (known?.timer) clearTimeout(known.timer)
    const tries = (known?.tries ?? 0) + 1
    if (tries > PAUSES_MAX) {
      pauses.delete(key)
      return false
    }
    const waiting: { tries: number; timer: ReturnType<typeof setTimeout> | null } = { tries, timer: null }
    waiting.timer = setTimeout(
      () => {
        waiting.timer = null
        tell(chat.workspaceId)
        settleSoon()
      },
      (waits.retryMs ?? PAUSE_MS) * 2 ** (tries - 1),
    )
    waiting.timer.unref?.()
    pauses.set(key, waiting)
    return true
  }
  const paused = (chat: ChatRef): boolean => !!pauses.get(keyOf(chat))?.timer
  const goOn = (chat: ChatRef): void => {
    const known = pauses.get(keyOf(chat))
    if (known?.timer) clearTimeout(known.timer)
    pauses.delete(keyOf(chat))
  }

  // ── As a sub-agent ─────────────────────────────────────────────────────────

  function agentOf(chat: ChatRef, thread: ElsewhereThread): AgentState {
    const { subagentQueued, ...agent } = thread.agent
    return {
      ...defaultAgent(thread.agentId, agent.name),
      runtimeKind: 'conversation',
      ...agent,
      ...(subagentQueued && !beingMade(chat, thread) ? { subagentQueued } : {}),
      ...(thread.branch
        ? { execution: { mode: 'worktree' as const, worktreeId: null, cwd: null, branch: thread.branch } }
        : {}),
    }
  }

  function sessionOf(chat: ChatRef, thread: ElsewhereThread): ConversationSessionSummary | undefined {
    const { summary, agent } = thread
    const round = agent.subagentRound
    if (summary) {
      // Its clock is another machine's, and a last turn that seems to have ended
      // just after this round began is the round before's. This one's own end
      // is heard, and is on the record then.
      if (round && !agent.subagentEnd && (summary.lastTurnEndedAt ?? 0) > round.startedAt)
        return { ...summary, lastTurnEndedAt: round.startedAt }
      return summary
    }
    if (agent.subagentEnd || (!thread.place.chatId && !beingMade(chat, thread))) return undefined
    return unread(chat, thread)
  }

  /** The session of one whose machine has not said yet how it stands. */
  function unread(chat: ChatRef, { agentId, agent }: ElsewhereThread): ConversationSessionSummary {
    const at = agent.subagentOf?.startedAt ?? now()
    return {
      sessionId: agentId,
      ...chat,
      providerId: agent.conversation?.providerId ?? '',
      modelId: agent.conversation?.modelId ?? '',
      status: 'starting',
      phase: 'starting',
      createdAt: at,
      updatedAt: at,
      ...(agent.cliPermissionPreset ? { permissionPreset: agent.cliPermissionPreset } : {}),
    }
  }

  const agentsOf = (chatId: string): Readonly<Record<string, AgentState>> =>
    Object.fromEntries(
      deps.list
        .of(chatId)
        .map((thread) => [thread.agentId, agentOf({ workspaceId: chatId, agentId: thread.agentId }, thread)]),
    )

  const session = (chat: ChatRef): ConversationSessionSummary | undefined => {
    const thread = find(chat)
    return thread && sessionOf(chat, thread)
  }

  /** Whether its machine is not there: what is known of it is what was heard last. */
  function isAway(chat: ChatRef, thread: ElsewhereThread): boolean {
    const { environmentId } = thread.place
    if (!environmentId || thread.gone) return false
    // One that waits for its turn is not missed before it was tried.
    if (!thread.place.chatId && !beingMade(chat, thread))
      return !thread.agent.subagentEnd && (machines?.failed(environmentId) === true || paused(chat))
    return !thread.agent.subagentEnd && !machines?.up(environmentId)
  }

  // Its rounds, its end, its stop and its result: a sub-agent's own rules, over these records.
  const lifecycle: SubagentLifecycle = createSubagentLifecycle({
    agentsOf,
    workspaceIds: () => deps.list.chats(),
    writeEnd: (chat, subagentEnd) => void changeAgent(chat, { subagentEnd, subagentQueued: undefined }),
    moveEnd: (chat, subagentEnd) => void changeAgent(chat, { subagentEnd }),
    writeRound: (chat, subagentRound) =>
      void change(chat, (thread) => ({
        ...thread,
        agent: without({ ...thread.agent, subagentEnd: undefined, subagentQueued: undefined, subagentRound }),
        report: undefined,
        heard: without({ ...thread.heard, from: thread.heard.seq, to: undefined, cut: undefined }),
      })),
    // Its parent is the project's own agent, which only goes with the chat, and then the list goes too.
    removeAgent: () => undefined,
    deleteTranscript: async () => undefined,
    // One that is stopped before its session was read has one to stop there all the same.
    session: (chat) => {
      const thread = find(chat)
      return thread && (thread.place.chatId && !thread.summary ? unread(chat, thread) : sessionOf(chat, thread))
    },
    awaitsPerson: (chat) => find(chat)?.heard.awaits === true,
    outlastsParent: () => true,
    interrupt: (sessionId) => onSession(sessionId, 'conversation.interrupt'),
    rest: (sessionId) => onSession(sessionId, 'conversation.stop'),
    readEvents: roundOf,
    now,
    log: deps.log,
  })

  const listenersOf = (listener: (event: ConversationEvent) => void) => {
    eventListeners.add(listener)
    return () => void eventListeners.delete(listener)
  }
  listenersOf((event) => lifecycle.onConversationEvent(event))
  const answers = createSubagentAnswers({
    onEvent: listenersOf,
    agentOf: (chat) => {
      const thread = find(chat)
      return thread && agentOf(chat, thread)
    },
    keep: deps.keepAnswer,
  })

  /** It failed in a way that its own transcript does not say, long after the call that asked for it. */
  function fail(chat: ChatRef, message: string): void {
    if (find(chat)?.agent.subagentEnd) return
    lifecycle.fail(chat, message)
    deps.reportFailed(chat, message)
  }

  async function onSession(sessionId: string, method: 'conversation.interrupt' | 'conversation.stop'): Promise<void> {
    // Named by its own id until its session was read (`unread`).
    const found = everyThread().find(({ thread }) => (thread.summary?.sessionId ?? thread.agentId) === sessionId)
    const { environmentId, chatId } = found?.thread.place ?? {}
    if (!found || !environmentId || !chatId || !machines) return
    const machine = await machines.connect(environmentId)
    // One that this computer no longer knows can only be ended here.
    if (!machine.ok && machine.code === 'unknown_environment') return
    if (!machine.ok) throw new Error(machine.message)
    const key = { workspaceId: chatId, agentId: found.thread.agentId }
    await machine.client.request(method, { key, commandId: randomUUID() })
  }

  /** The events of the task that it ended last, as they are placed between its start and its end here. */
  async function roundOf(chat: ChatRef): Promise<ConversationEvent[]> {
    const thread = find(chat)
    const machine = thread && machines?.up(thread.place.environmentId)
    if (!thread || !machine) return []
    const { from, to = Number.MAX_SAFE_INTEGER } = thread.heard
    const start = thread.agent.subagentRound?.startedAt ?? Number.NEGATIVE_INFINITY
    const end = thread.agent.subagentEnd?.at ?? Number.POSITIVE_INFINITY
    const read = await machine.client.conversations.loadEarlier(
      { workspaceId: thread.place.chatId, agentId: thread.agentId },
      to === Number.MAX_SAFE_INTEGER ? to : to + 1,
      TURNS,
    )
    if (!read.ok) return []
    const offset = machine.client.clockOffset()
    return (read.page.events as ConversationEvent[])
      .filter((event) => (event.seq ?? 0) > from && (event.seq ?? 0) <= to)
      .map((event) => ({ ...event, ...chat, createdAt: Math.min(Math.max(event.createdAt - offset, start), end) }))
  }

  /** Its final reply to the task that it ended last, kept so that it is there while the machine is not. */
  async function result(chat: ChatRef): Promise<SubagentResult | null> {
    const thread = find(chat)
    const round = thread?.agent.subagentRound?.n ?? 1
    if (!thread) return null
    const endedAt = thread.agent.subagentEnd?.at
    if (thread.report?.round === round && thread.agent.subagentEnd)
      return { text: thread.report.text, truncated: thread.report.truncated }
    const read = await lifecycle.result(chat).catch(() => null)
    const tail = thread.summary?.lastAssistantTail?.trim()
    const said = read ?? (tail ? { text: tail.slice(-SUBAGENT_RESULT_MAX_CHARS), truncated: true } : null)
    if (read && find(chat)?.agent.subagentEnd)
      change(chat, (current) =>
        // It may have reported again while this was read.
        (current.agent.subagentRound?.n ?? 1) === round && current.agent.subagentEnd?.at === endedAt
          ? { ...current, report: { round, ...read } }
          : current,
      )
    return said
  }

  // ── Following ──────────────────────────────────────────────────────────────

  /** An event of the chat there, as the same event of a sub-agent here. */
  const heardAs = (chat: ChatRef, event: ConversationEvent, machine: MachineUp): ConversationEvent => ({
    ...event,
    ...chat,
    createdAt: event.createdAt - machine.client.clockOffset(),
  })

  // What moves its record. Everything else that is written while it works changes nothing that is kept.
  const MOVES: ReadonlySet<ConversationEvent['type']> = new Set<ConversationEvent['type']>([
    'user_message',
    'turn_started',
    'turn_completed',
    'turn_failed',
    'approval_requested',
    'approval_resolved',
    'session_updated',
  ])

  function take(chat: ChatRef, follow: Follow, event: ConversationEvent): void {
    const thread = find(chat)
    if (!thread) return
    const seq = event.seq
    // Once each: a stream that starts again says what it has said before.
    if (seq !== undefined && seq <= follow.seq) return
    if (seq !== undefined) follow.seq = seq
    // What its chat said before the task that it is on answers something else.
    if ((thread.sending && !thread.sending.marked) || (seq !== undefined && seq <= thread.heard.from)) return
    if (event.type === 'content_delta' || event.type === 'reasoning_delta') return
    lookSoon(chat, follow)
    if (!MOVES.has(event.type)) return
    if (event.type === 'session_updated' && typeof event.payload?.awaitingPerson !== 'boolean') return
    const heard = heardAs(chat, event, follow.machine)
    const turnEnded = (event.type === 'turn_completed' || event.type === 'turn_failed') && !event.payload?.steered
    const cutOff = turnEnded && turnWasInterrupted(event)
    // Its own server sends it on, as it does any chat that a limit or a restart stopped: the next round of the task.
    if (
      event.type === 'user_message' &&
      thread.agent.subagentEnd &&
      readConversationMessageOrigin(event.payload?.origin)?.reason === 'usage-resume' &&
      mayGoOn(thread, now())
    ) {
      const text = typeof event.payload?.text === 'string' ? event.payload.text : ''
      if (lifecycle.beginRound(chat, taskLineOf(text))) deps.sentOn(chat)
    }
    // Its report as it was kept is the one before.
    const again = !thread.heard.awaits && reportsAgain(thread.agent, event)
    change(chat, (current) => ({
      ...current,
      ...(again ? { report: undefined } : {}),
      heard: without({
        ...current.heard,
        ...(seq === undefined ? {} : { seq }),
        ...(turnEnded && (again || !current.agent.subagentEnd) && seq !== undefined
          ? { to: seq, cut: cutOff ? (true as const) : undefined }
          : {}),
        ...(event.type === 'session_updated' ? { awaits: event.payload?.awaitingPerson === true || undefined } : {}),
      }),
    }))
    for (const listener of [...eventListeners]) listener(heard)
    if (turnEnded) readListsSoon(thread.place.environmentId, 'conversations')
  }

  /** What it asked before this server last started, and nobody has answered: an answer is kept with its question. */
  function askedBefore(chat: ChatRef, follow: Follow, events: readonly ConversationEvent[]): void {
    for (const event of events) {
      if (event.seq !== undefined && event.seq > follow.seq) break
      answers.heardBefore(heardAs(chat, event, follow.machine))
    }
  }

  async function takeSnapshot(
    chat: ChatRef,
    follow: Follow,
    frame: { page: { events: unknown[]; hasMore: boolean; beforeCursor: number | null }; generation?: string },
  ): Promise<void> {
    const thread = find(chat)
    if (!thread) return
    // Another log than the one that was heard: its numbers say nothing about this one's.
    // A log that nothing was written to yet has no name of its own.
    const generation = frame.generation === 'empty' ? undefined : frame.generation
    if (generation && thread.heard.generation && generation !== thread.heard.generation) {
      follow.seq = 0
      change(chat, (current) => ({ ...current, heard: { seq: 0, from: 0 } }))
    }
    // One that is over is only looked at from here on.
    const from = mayGoOn(thread, now()) ? follow.seq : Number.MAX_SAFE_INTEGER
    let { hasMore, beforeCursor } = frame.page
    let events = frame.page.events as ConversationEvent[]
    const ref = { workspaceId: thread.place.chatId, agentId: thread.agentId }
    for (let pages = 0; pages < PAGES_MAX && hasMore && beforeCursor !== null; pages += 1) {
      if ((events[0]?.seq ?? 0) <= from + 1) break
      const read = await follow.machine.client.conversations.loadEarlier(ref, beforeCursor, TURNS)
      if (!read.ok) break
      events = [...(read.page.events as ConversationEvent[]), ...events]
      ;({ hasMore, beforeCursor } = read.page)
    }
    if (follows.get(keyOf(chat)) !== follow) return
    goOn(chat)
    askedBefore(chat, follow, events)
    for (const event of events) take(chat, follow, event)
    if (generation) change(chat, (current) => ({ ...current, heard: { ...current.heard, generation } }))
  }

  function follow(chat: ChatRef, thread: ElsewhereThread, machine: MachineUp): void {
    const ref = { workspaceId: thread.place.chatId, agentId: thread.agentId }
    const stops: (() => void)[] = []
    const following: Follow = {
      machine,
      seq: thread.heard.seq,
      look: null,
      lostSince: null,
      taking: Promise.resolve(),
      stop() {
        if (follows.get(keyOf(chat)) === following) follows.delete(keyOf(chat))
        if (following.look) clearTimeout(following.look)
        for (const stop of stops.splice(0)) stop()
      },
    }
    follows.set(keyOf(chat), following)
    const inTurn = (work: () => Promise<void> | void) => {
      following.taking = following.taking.then(work).catch((error: unknown) => {
        deps.log(`A thread on another machine was not followed: ${errorMessage(error)}`)
      })
    }
    stops.push(
      machine.client.conversations.follow(ref, { turnLimit: TURNS }, (frame) => {
        if (follows.get(keyOf(chat)) !== following) return
        if (frame.type === 'snapshot') inTurn(() => takeSnapshot(chat, following, frame))
        else if (frame.type === 'event') inTurn(() => take(chat, following, frame.event as ConversationEvent))
        // A stream that ended is asked for again after a while. Its chat may be gone, which the lists say.
        else if (frame.type === 'error') {
          following.stop()
          readListsSoon(thread.place.environmentId)
          // Asked for less and less often, and never given up: the thread works on.
          if (!pause(chat)) pause(chat)
        }
      }),
      machine.client.subscribe(
        'artifacts.list',
        { key: ref },
        {
          onPayload({ artifacts }) {
            const saved = artifacts.map(({ id, title }): ElsewhereArtifact => ({ id, title }))
            change(chat, (current) => without({ ...current, artifacts: saved.length > 0 ? saved : undefined }))
          },
        },
      ),
    )
    lookSoon(chat, following)
  }

  function lookSoon(chat: ChatRef, following: Follow, wait = waits.lookMs ?? LOOK_AFTER_MS): void {
    if (following.look) return
    following.look = setTimeout(() => {
      following.look = null
      void look(chat, following).catch(() => undefined)
    }, wait)
    following.look.unref?.()
  }

  /** Where its session stands, as its machine lists it. */
  async function look(chat: ChatRef, following: Follow): Promise<void> {
    const thread = find(chat)
    if (!thread) return
    const { client } = following.machine
    const listed = await client.request('session.list', {
      workspaceId: thread.place.chatId,
      agentId: thread.agentId,
    })
    // What the stream says of the same moment goes first.
    await following.taking
    if (!listed.ok || follows.get(keyOf(chat)) !== following) return
    const newest = [...listed.sessions].sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (newest) change(chat, (current) => ({ ...current, summary: trimmed(newest, chat, client.clockOffset()) }))
    seeWhetherLost(chat, following, newest)
  }

  /**
   * A chat there whose session is over has ended its task, though nothing in
   * its transcript says so. Not at once: a server that is on its way down
   * closes its sessions too, and one that starts has not opened them yet.
   */
  function seeWhetherLost(chat: ChatRef, following: Follow, newest: ConversationSessionSummary | undefined): void {
    const thread = find(chat)
    const began = thread !== undefined && thread.heard.seq > 0
    const over = !newest || newest.status === 'stopped'
    if (!thread || !onItsTask(thread) || thread.sending || thread.heard.awaits || (began && !over)) {
      following.lostSince = null
      return
    }
    // Its session is there, and its first message is on the way to it.
    if (!began && newest && (newest.status === 'starting' || newest.turnStartedAt !== undefined)) {
      following.lostSince = null
      return
    }
    following.lostSince ??= now()
    const wait = began ? (waits.lostMs ?? LOST_AFTER_MS) : (waits.neverBeganMs ?? NEVER_BEGAN_MS)
    const left = following.lostSince + wait - now()
    if (left > 0) return lookSoon(chat, following, left)
    following.lostSince = null
    if (!began) return fail(chat, words.neverBegan)
    change(chat, (current) => ({ ...current, heard: { ...current.heard, cut: true } }))
    const over_: ConversationEvent = {
      id: randomUUID(),
      sessionId: thread.summary?.sessionId ?? thread.agentId,
      ...chat,
      providerId: thread.agent.conversation?.providerId ?? '',
      modelId: thread.agent.conversation?.modelId ?? '',
      type: 'session_closed',
      createdAt: now(),
    }
    for (const listener of [...eventListeners]) listener(over_)
  }

  // ── A machine's own lists ──────────────────────────────────────────────────

  /** Read one of a machine's lists again, or both when it is not known which of them changed. */
  function readListsSoon(environmentId: string, what?: FarList): void {
    const read = listsRead.get(environmentId)
    if (!read) return
    if (what !== 'workspaces') read.due.add('conversations')
    if (what !== 'conversations') read.due.add('workspaces')
    if (read.timer) return
    read.timer = setTimeout(
      () => {
        read.timer = null
        read.at = Date.now()
        const due = new Set(read.due)
        read.due.clear()
        void readLists(environmentId, due, read).catch(() => undefined)
      },
      Math.max(waits.lookMs ?? LOOK_AFTER_MS, read.at + (waits.lookMs ? 0 : LISTS_EVERY_MS) - Date.now()),
    )
    read.timer.unref?.()
  }

  /** What only the lists of a machine say of its chats: a new name, a branch, pull requests, and a chat that is gone. */
  async function readLists(environmentId: string, due: ReadonlySet<FarList>, read: ListsRead): Promise<void> {
    const machine = machines?.up(environmentId)
    if (!machine) return
    // One that could not be read says nothing of its chats, and is read with the next change.
    const unread = (what: FarList) => () => {
      read.due.add(what)
      return null
    }
    const [rows, workspaces] = await Promise.all([
      due.has('conversations')
        ? machine.client
            .request('conversation.list', {})
            .then((answer) => answer.conversations, unread('conversations'))
        : null,
      due.has('workspaces')
        ? machine.client.request('workspaces.list', {}).then((answer) => answer.workspaces, unread('workspaces'))
        : null,
    ])
    if (machines?.up(environmentId)?.client !== machine.client) return
    for (const { chat, thread } of everyThread()) {
      if (thread.place.environmentId !== environmentId || !thread.place.chatId || thread.gone) continue
      const row = rows?.find((each) => each.workspaceId === thread.place.chatId && each.agentId === thread.agentId)
      const workspace = workspaces?.find((each) => each.id === thread.place.chatId)
      const following = follows.get(keyOf(chat))
      if (following) {
        // One that is over stands still, and is only looked at when its own row
        // moved. One at work is looked at each time: its session may be over
        // without a word (`seeWhetherLost`).
        const said = rows ? JSON.stringify(row) : following.row
        if (onItsTask(thread) || said !== following.row) lookSoon(chat, following)
        following.row = said
      }
      if (!workspace && workspaces) {
        // Seen twice: a server that has only just started may not hold its chats yet.
        const since = missing.get(keyOf(chat))
        if (since === undefined) missing.set(keyOf(chat), now())
        else {
          missing.delete(keyOf(chat))
          chatIsGone(chat, thread)
          continue
        }
        readListsSoon(environmentId, 'workspaces')
        continue
      }
      if (workspaces) missing.delete(keyOf(chat))
      const name = workspace?.name.replace(/\s+/gu, ' ').trim().slice(0, NAME_MAX_CHARS)
      change(chat, (current) => ({
        ...current,
        place: { ...current.place, machine: machine.name || current.place.machine },
        agent: name && name !== current.agent.name ? { ...current.agent, name } : current.agent,
        ...(row?.branch ? { branch: row.branch } : {}),
        ...(row?.pullRequests ? { pullRequests: row.pullRequests } : {}),
      }))
    }
  }

  /** A person deleted its chat there. One that had ended goes with it, as at home. */
  function chatIsGone(chat: ChatRef, thread: ElsewhereThread): void {
    follows.get(keyOf(chat))?.stop()
    if (!onItsTask(thread)) return void change(chat, () => null)
    fail(chat, words.deletedThere(thread.place.machine))
    change(chat, (current) => ({ ...current, gone: true }))
  }

  // ── What to be connected to ────────────────────────────────────────────────

  let settling = false
  function settleSoon(): void {
    if (settling || closed) return
    settling = true
    queueMicrotask(() => {
      settling = false
      if (!closed) settle()
    })
  }

  /** Bring the connections and what is followed on them in line with the list. */
  function settle(): void {
    if (!machines) return
    const at = now()
    const wanted = new Map<string, { wake: boolean }>()
    const live = new Set<string>()
    for (const { chat, thread } of everyThread()) {
      const { environmentId, chatId } = thread.place
      if (!environmentId || thread.gone) continue
      // One that ended has nothing for this server to wake a machine for. A
      // container with a resume set is never put to rest, and one that a reboot
      // stopped is started by connecting to it, as this does while it follows.
      const needed =
        onItsTask(thread) || thread.sending !== undefined || thread.asked === true || launching.has(keyOf(chat))
      const waitsForIt = thread.agent.subagentQueued !== undefined && machines.failed(environmentId)
      if (!needed && !waitsForIt && !isFollowed(thread, at)) continue
      wanted.set(environmentId, { wake: needed || wanted.get(environmentId)?.wake === true })
      const machine = machines.up(environmentId)
      if (!machine) continue
      if (paused(chat)) {
        if (follows.has(keyOf(chat))) live.add(keyOf(chat))
        continue
      }
      if (thread.asked && !chatId && !launching.has(keyOf(chat))) void makeAgain(chat)
      if (thread.sending && !delivering.has(keyOf(chat))) void deliverAgain(chat)
      // What it was sent is marked in its transcript first, so that nothing older counts as its answer.
      if (!chatId || !isFollowed(thread, at) || (thread.sending && !thread.sending.marked)) continue
      live.add(keyOf(chat))
      const following = follows.get(keyOf(chat))
      if (following?.machine.client === machine.client) continue
      following?.stop()
      follow(chat, thread, machine)
    }
    for (const [key, following] of [...follows]) if (!live.has(key)) following.stop()
    machines.keep(wanted)
    for (const environmentId of wanted.keys()) {
      const client = machines.up(environmentId)?.client
      if (!client || listsRead.has(environmentId)) continue
      listsRead.set(environmentId, {
        timer: null,
        at: 0,
        due: new Set(),
        stop: client.subscribe(
          'conversations.changed',
          {},
          { onPayload: ({ what }) => readListsSoon(environmentId, what) },
        ),
      })
      readListsSoon(environmentId)
    }
    for (const [environmentId, read] of [...listsRead]) {
      if (wanted.has(environmentId) && machines.up(environmentId)) continue
      if (read.timer) clearTimeout(read.timer)
      read.stop()
      listsRead.delete(environmentId)
    }
  }

  // ── Starting one ───────────────────────────────────────────────────────────

  const notWanted = (): ElsewhereLaunch => ({ ok: false, code: LAUNCH_NOT_WANTED, message: words.neverBegan })
  /** Neither stopped nor taken off the list since. */
  const wanted = (chat: ChatRef): boolean => {
    const thread = find(chat)
    return thread !== undefined && thread.agent.subagentEnd?.status !== 'stopped'
  }

  /**
   * Make the chat of one that is listed, once: the request goes out again under
   * the same id when its answer was lost, and finds the chat that it made.
   */
  function launch(chat: ChatRef): Promise<ElsewhereLaunch> {
    const key = keyOf(chat)
    const under = launching.get(key)
    if (under) return under
    const started = Promise.resolve()
      .then(() => make(chat))
      .catch((error: unknown): ElsewhereLaunch => ({ ok: false, code: 'launch_failed', message: errorMessage(error) }))
      .then((answer) => {
        launching.delete(key)
        // Its machine did not make it, and is still there.
        const undone = find(chat)?.asked === true || (!answer.ok && answer.away === true)
        if (!undone) goOn(chat)
        else if (!pause(chat)) {
          change(chat, (thread) => ({ ...thread, asked: undefined }))
          answer = {
            ok: false,
            code: 'launch_failed',
            message: lostSaying.get(key) ?? (answer.ok ? words.neverBegan : answer.message),
          }
        }
        if (!pauses.has(key)) lostSaying.delete(key)
        tell(chat.workspaceId)
        settleSoon()
        return answer
      })
    launching.set(key, started)
    tell(chat.workspaceId)
    return started
  }

  async function make(chat: ChatRef): Promise<ElsewhereLaunch> {
    const thread = find(chat)
    const queued = thread?.agent.subagentQueued
    const start = queued && 'start' in queued ? queued.start : undefined
    if (!thread) return notWanted()
    if (!start?.elsewhere) {
      if (thread.asked) await endWhatWasMade(chat, thread)
      return notWanted()
    }
    if (!reach || !machines) return { ok: false, code: 'unavailable', message: words.notReady }
    const made = start.elsewhere.container
      ? await inContainer(chat, thread, start, start.elsewhere.container)
      : await onMachine(chat, thread, start, start.elsewhere.environmentId)
    if (!made.ok) return made
    if (!made.place) return { ok: true }
    const { place, branch, conversation } = made
    // Its project went while the chat was being made, so the chat goes too.
    if (!find(chat)) {
      void leave({ environmentId: place.environmentId, chatId: place.chatId, agentId: thread.agentId })
      return notWanted()
    }
    change(chat, (current) => ({
      ...current,
      place: { ...current.place, ...place },
      agent: without({
        ...current.agent,
        subagentQueued: undefined,
        conversation: conversation ?? current.agent.conversation,
      }),
      asked: undefined,
      ...(branch ? { branch } : {}),
    }))
    await deps.list.written().catch(() => undefined)
    if (wanted(chat)) return { ok: true }
    await leave({ environmentId: place.environmentId, chatId: place.chatId, agentId: thread.agentId }, 'stop')
    return notWanted()
  }

  /** The chat of a thread there, where its machine has made it. */
  const chatThere = async (machine: MachineUp, agentId: string): Promise<string | undefined> => {
    const { workspaces } = await machine.client.request('workspaces.list', {})
    return workspaces.find((each) => each.agentIds?.includes(agentId))?.id
  }

  /** It was stopped before anyone knew whether its chat was made: one that was is stopped too. */
  async function endWhatWasMade(chat: ChatRef, { agentId, place: { environmentId } }: ElsewhereThread): Promise<void> {
    const machine = await machines?.connect(environmentId, true)
    if (!machine?.ok) return
    const chatId = await chatThere(machine, agentId)
    if (chatId) await leave({ environmentId, chatId, agentId }, 'stop')
    change(chat, (thread) => ({
      ...thread,
      asked: undefined,
      ...(chatId ? { place: { ...thread.place, chatId } } : {}),
    }))
  }

  type Made =
    | {
        ok: true
        /** Absent when the answer was lost: whether the chat is there is seen when the machine is back. */
        place?: { environmentId: string; chatId: string }
        branch?: string
        conversation?: AgentState['conversation']
      }
    | { ok: false; code: string; message: string; away?: true }

  async function onMachine(
    chat: ChatRef,
    thread: ElsewhereThread,
    start: QueuedSubagentStart,
    environmentId: string,
  ): Promise<Made> {
    const machine = await machines!.connect(environmentId, true)
    if (!machine.ok) {
      const { code, message } = machine
      return { ok: false, code, message, ...(code === 'unknown_environment' ? {} : { away: true as const }) }
    }
    let found: Awaited<ReturnType<typeof folderThere>>
    try {
      // Asked for before, with no answer: it may be there, though its machine knows this one by another pairing since.
      const chatId = thread.asked && (await chatThere(machine, thread.agentId))
      if (chatId) return { ok: true, place: { environmentId, chatId } }
      found = await folderThere(machine, start.elsewhere!)
    } catch (error) {
      // The connection went while its repository was looked for or cloned: nothing was made, so it waits.
      if (presentStudioFailure(error).kind !== 'connection') throw error
      return { ok: false, code: 'unavailable', message: words.isAway(machine.name), away: true }
    }
    if (!found.ok) return found
    if (!wanted(chat)) return notWanted() as Made
    await askedFor(chat)
    const made = await reach!.launch(machine.route, {
      ...(found.folder === null ? { noProject: true as const } : { folder: found.folder }),
      startedBy: start.startedBy,
      agentId: thread.agentId,
      launchCommandId: thread.launchId,
      cli: start.cli,
      prompt: start.prompt,
      name: thread.agent.name,
      ...(start.cliModel ? { cliModel: start.cliModel } : {}),
      ...(start.effort ? { reasoningEffort: start.effort } : {}),
      ...(start.worktree && found.folder !== null
        ? { newWorktree: true, worktreeName: subagentWorktreeName(thread.agent.name) }
        : {}),
      ...(start.permissionPreset ? { permissionPreset: start.permissionPreset } : {}),
      ...(start.limit ? { limit: start.limit } : {}),
      ...(start.mode ? { mode: start.mode } : {}),
    })
    if (!made.ok) {
      if (made.lost) {
        lostSaying.set(keyOf(chat), made.message)
        return { ok: true }
      }
      change(chat, (current) => ({ ...current, asked: undefined }))
      return { ok: false, code: made.code, message: made.message }
    }
    return {
      ok: true,
      place: { environmentId, chatId: made.workspaceId },
      ...(made.worktree?.branch ? { branch: made.worktree.branch } : {}),
      conversation: { providerId: made.providerId, modelId: made.modelId },
    }
  }

  /** Written before it goes out: a server that starts again in between asks once more, and does not make a second. */
  async function askedFor(chat: ChatRef): Promise<void> {
    change(chat, (current) => ({ ...current, asked: true }))
    try {
      await deps.list.written()
    } catch (error) {
      change(chat, (current) => ({ ...current, asked: undefined }))
      throw error
    }
  }

  async function folderThere(
    machine: MachineUp,
    { repository }: NonNullable<QueuedSubagentStart['elsewhere']>,
  ): Promise<{ ok: true; folder: string | null } | { ok: false; code: string; message: string }> {
    if (!repository) return { ok: true, folder: null }
    const identity = await reach!.repositoryOf(repository)
    if (!identity) return { ok: false, code: 'repository_missing', message: words.noRemote(repository) }
    // Threads that start together find the one clone that the first of them makes.
    const key = JSON.stringify([machine.route, identity.canonicalKey, identity.fork?.canonicalKey])
    const finding = cloning.get(key) ?? repositoryThere(machine.client, machine.name, identity)
    cloning.set(key, finding)
    try {
      return await finding
    } finally {
      cloning.delete(key)
    }
  }

  async function inContainer(
    chat: ChatRef,
    thread: ElsewhereThread,
    start: QueuedSubagentStart,
    place: StudioContainerPlace,
  ): Promise<Made> {
    if (!reach!.createInContainer)
      return {
        ok: false,
        code: 'unavailable',
        message: copy.main.studioRpc.studioConversationBackend.thisComputerMakesNoContainers,
      }
    // Asked for twice it would make two, so one that a restart cut short is not made again (`begin`).
    await askedFor(chat)
    const made = await reach!
      .createInContainer({
        place,
        folder: start.elsewhere?.repository ?? null,
        agentId: thread.agentId,
        launchId: thread.launchId,
        name: thread.agent.name,
        start,
      })
      .finally(() => change(chat, (current) => ({ ...current, asked: undefined })))
    if (!made.ok) return made
    const { container, workspaceId, providerId, modelId, worktree } = made.conversation
    if (!container?.environmentId) return { ok: false, code: 'unavailable', message: words.containerDidNotSay }
    return {
      ok: true,
      place: { environmentId: container.environmentId, chatId: workspaceId },
      ...(worktree?.branch ? { branch: worktree.branch } : {}),
      conversation: { providerId, modelId },
    }
  }

  /** Ask again for a chat whose answer was lost: its thread was told of long ago. */
  async function makeAgain(chat: ChatRef): Promise<void> {
    const made = await launch(chat)
    if (!made.ok && made.code !== LAUNCH_NOT_WANTED && !made.away) fail(chat, made.message)
  }

  // ── Sending it more ────────────────────────────────────────────────────────

  /** Its next task, kept until its machine has it: a machine that is away gets it when it is back. */
  function send(chat: ChatRef, task: string): Promise<{ ok: true } | { ok: false; message: string }> {
    // It reads in the chat there as the first one does: the project's words, and not the person's.
    const message = writeProjectThreadTask({
      project: deps.projectName(chat.workspaceId),
      asked: [],
      repository: null,
      buildsOn: [],
      task,
    })
    change(chat, (thread) => ({ ...thread, sending: { message, commandId: randomUUID() } }))
    return deliver(chat)
  }

  function deliver(chat: ChatRef): Promise<{ ok: true } | { ok: false; message: string }> {
    const key = keyOf(chat)
    const under = delivering.get(key)
    if (under) return under
    const sent = deliverNow(chat).finally(() => {
      delivering.delete(key)
      settleSoon()
    })
    delivering.set(key, sent)
    return sent
  }

  async function deliverNow(chat: ChatRef): Promise<{ ok: true } | { ok: false; message: string }> {
    const thread = find(chat)
    if (!thread?.sending || !machines || !reach) return { ok: true }
    const { environmentId, chatId } = thread.place
    const machine = await machines.connect(environmentId, true)
    if (!machine.ok) return { ok: true }
    // Neither refused nor lost with its connection: its machine did not do it, and is asked again.
    const again = (message: string = words.neverBegan): { ok: true } | { ok: false; message: string } => {
      if (pause(chat)) return { ok: true }
      change(chat, (current) => ({ ...current, sending: undefined }))
      return { ok: false, message }
    }
    const ref = { workspaceId: chatId, agentId: thread.agentId }
    if (!thread.sending.marked) {
      const last = await machine.client.conversations.loadEarlier(ref, Number.MAX_SAFE_INTEGER, 1).catch(() => null)
      if (!last) return again()
      const seq = Math.max(find(chat)?.heard.seq ?? 0, ...(last.ok ? last.page.events : []).map(({ seq }) => seq ?? 0))
      change(chat, (current) => ({
        ...current,
        heard: { ...current.heard, seq, from: seq },
        ...(current.sending ? { sending: { ...current.sending, marked: true as const } } : {}),
      }))
      await deps.list.written().catch(() => undefined)
    }
    const sending = find(chat)?.sending
    // Stopped, or taken off the list, before it went out.
    if (!sending || !onItsTask(find(chat)!)) {
      change(chat, (current) => ({ ...current, sending: undefined }))
      return { ok: true }
    }
    const sent = await environmentCommand(
      reach.clients,
      machine.route,
      { ...ref, workspaceRoot: '' },
      sending.commandId,
      { kind: 'send', message: sending.message, queue: true },
      thread.limit,
    )
    if (!sent.ok && sent.lost) return again(sent.message)
    goOn(chat)
    change(chat, (current) =>
      current.sending?.commandId === sending.commandId ? { ...current, sending: undefined } : current,
    )
    return sent.ok ? { ok: true } : { ok: false, message: sent.message ?? words.neverBegan }
  }

  async function deliverAgain(chat: ChatRef): Promise<void> {
    const sent = await deliver(chat)
    if (!sent.ok) fail(chat, sent.message)
  }

  // ── Leaving one ────────────────────────────────────────────────────────────

  /** Stop its chat there and, unless it is only to be stopped, delete it. Best effort: a machine that is away keeps it. */
  async function leave(
    { environmentId, chatId, agentId }: { environmentId: string; chatId: string; agentId: string },
    how: 'stop' | 'delete' = 'delete',
    /** Whether to go on: a machine that comes back later must not lose a chat that the person was told stays. */
    wanted: () => boolean = () => true,
  ): Promise<void> {
    const machine = await machines?.connect(environmentId, true)
    if (!machine?.ok || !wanted()) return
    const { client } = machine
    const key = { workspaceId: chatId, agentId }
    await client.request('conversation.interrupt', { key, commandId: randomUUID() }).catch(() => undefined)
    if (!wanted()) return
    await client.request('conversation.stop', { key, commandId: randomUUID() }).catch(() => undefined)
    if (how === 'stop' || !wanted()) return
    // Only a settled chat is deleted.
    const settle = (settled: boolean) =>
      client.request('conversation.settle', { workspaceId: chatId, commandId: randomUUID(), settled })
    await settle(true)
    if (!wanted()) return void (await settle(false))
    await client.request('conversation.delete', { workspaceId: chatId, commandId: randomUUID() })
  }

  return {
    lifecycle: { ...lifecycle, result } satisfies SubagentLifecycle,
    agentsOf,
    session,
    has: (chat: ChatRef): boolean => find(chat) !== undefined,
    awaitsPerson: (chat: ChatRef): boolean => find(chat)?.heard.awaits === true,
    /** Its machine is not there, so it holds no place among the ones that run at once. */
    away: (chat: ChatRef): boolean => {
      const thread = find(chat)
      return thread !== undefined && isAway(chat, thread)
    },
    /** Where it is, for its row in the panel. */
    placeOf(chat: ChatRef): ConversationSubagentPlace | null {
      const thread = find(chat)
      if (!thread) return null
      const { environmentId, chatId, machine } = thread.place
      return {
        // A container that is still to be made is on no machine yet but this one.
        environmentId: environmentId || deps.ownEnvironmentId(),
        chatId,
        machine,
        ...(isAway(chat, thread) ? { away: true as const } : {}),
      }
    },
    pullRequestsOf: (chat: ChatRef) => find(chat)?.pullRequests ?? [],
    artifactsOf: (chat: ChatRef): readonly ElsewhereArtifact[] => find(chat)?.artifacts ?? [],
    /** Where a project's threads there stand; one whose machine is away says nothing. */
    sessions: (chatId: string): ConversationSessionSummary[] =>
      deps.list.of(chatId).flatMap((thread) => {
        const chat = { workspaceId: chatId, agentId: thread.agentId }
        return isAway(chat, thread) ? [] : (sessionOf(chat, thread) ?? [])
      }),
    /** Write one as a sub-agent's record is written; one that is new is listed. */
    write(chat: ChatRef, agent: Partial<AgentState>): { ok: boolean; message?: string } {
      if (find(chat)) return { ok: changeAgent(chat, agent as Partial<ElsewhereAgent>) }
      const start = agent.subagentQueued && 'start' in agent.subagentQueued ? agent.subagentQueued.start : undefined
      const elsewhere = start?.elsewhere
      if (!elsewhere || !agent.name || !agent.subagentOf) return { ok: false }
      const { name, conversation, cliPermissionPreset, conversationMode, subagentReadOnly, startedBy } = agent
      const added = deps.list.add(chat.workspaceId, {
        agentId: chat.agentId,
        place: { environmentId: elsewhere.environmentId ?? '', chatId: '', machine: elsewhere.machine },
        agent: without({
          name,
          conversation,
          cliPermissionPreset,
          conversationMode,
          subagentReadOnly,
          startedBy,
          subagentOf: agent.subagentOf,
          subagentQueued: agent.subagentQueued,
        }),
        launchId: randomUUID(),
        ...(start.limit ? { limit: start.limit } : {}),
        heard: { seq: 0, from: 0 },
      })
      if (added) tell(chat.workspaceId)
      return { ok: added }
    },
    /** Take one that never started off the list. */
    drop(chat: ChatRef): void {
      goOn(chat)
      change(chat, () => null)
    },
    launch,
    fail,
    send,
    /**
     * Why nothing can be asked of it now, in words; null where it can. One that
     * is on a machine that this computer no longer knows can still be ended.
     */
    async unreachable(chat: ChatRef, toEnd = false): Promise<string | null> {
      const thread = find(chat)
      if (!thread || !machines || (!thread.place.chatId && !beingMade(chat, thread))) return null
      const { environmentId, machine: name } = thread.place
      if (!environmentId || thread.gone) return thread.gone && !toEnd ? words.deletedThere(name) : null
      const machine = await machines.connect(environmentId, true)
      return machine.ok || (toEnd && machine.code === 'unknown_environment') ? null : words.isAway(name)
    },
    onEvent: listenersOf,
    onChanged(listener: (chatId: string) => void): () => void {
      changedListeners.add(listener)
      return () => void changedListeners.delete(listener)
    },
    /**
     * Give it the way to the other machines, once this server has it, and
     * follow what the last run left. Settles when each machine that is needed
     * has answered or not, so that what starts next counts the right ones.
     */
    async begin(given: ElsewhereReach, withinMs = 10_000): Promise<void> {
      if (closed) return
      reach = given
      for (const { chat, thread } of everyThread())
        if (thread.asked && !thread.place.chatId && !thread.place.environmentId) {
          change(chat, (current) => ({ ...current, asked: undefined }))
          fail(chat, words.containerCutShort)
        }
      machines = createElsewhereMachines({
        clients: given.clients,
        place: given.place,
        wake: given.wake,
        changed: (environmentId) => {
          // What it did not do on a connection that went is asked for at once on the next one.
          if (!machines?.up(environmentId))
            for (const { chat, thread } of everyThread()) if (thread.place.environmentId === environmentId) goOn(chat)
          for (const chatId of deps.list.chats()) if (deps.list.of(chatId).length > 0) tell(chatId)
          settleSoon()
        },
        ...(waits.retryMs ? { retryMs: waits.retryMs } : {}),
      })
      settle()
      const needed = new Set(
        everyThread().flatMap(({ thread }) => (onItsTask(thread) ? thread.place.environmentId : [])),
      )
      await Promise.race([
        Promise.all([...needed].map((environmentId) => machines!.connect(environmentId))),
        new Promise((resolve) => setTimeout(resolve, withinMs).unref?.()),
      ])
    },
    /** The project or its chat is gone: its threads there are stopped and deleted, where their machine is reached. */
    async remove(chatId: string, threads: readonly ElsewhereThread[]): Promise<void> {
      for (const thread of threads) follows.get(keyOf({ workspaceId: chatId, agentId: thread.agentId }))?.stop()
      let gaveUp = false
      const left = Promise.all(
        threads
          .filter(({ place, gone }) => place.chatId && !gone)
          .map(({ place, agentId }) =>
            leave({ environmentId: place.environmentId, chatId: place.chatId, agentId }, 'delete', () => !gaveUp).catch(
              (error: unknown) => deps.log(`A thread's chat stays on its machine: ${errorMessage(error)}`),
            ),
          ),
      )
      let timer: ReturnType<typeof setTimeout> | undefined
      await Promise.race([
        left,
        new Promise((resolve) => (timer = setTimeout(resolve, waits.leaveMs ?? LEAVE_WITHIN_MS))),
      ])
      gaveUp = true
      clearTimeout(timer)
      settleSoon()
    },
    close(): void {
      closed = true
      for (const { timer } of pauses.values()) if (timer) clearTimeout(timer)
      pauses.clear()
      for (const following of [...follows.values()]) following.stop()
      for (const read of listsRead.values()) {
        if (read.timer) clearTimeout(read.timer)
        read.stop()
      }
      listsRead.clear()
      machines?.close()
    },
  }
}
