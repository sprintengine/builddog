import {
  readConversationMessageOrigin,
  type ConversationEvent,
  type ConversationSessionSummary,
} from '../../shared/conversation-runtime'
import { conversationSummaryPhase, conversationTurnOpen } from '../../shared/conversation/phase'
import { isRecord } from '../../shared/records'
import type {
  UsageLimitKind,
  UsageLimitResumeChat,
  UsageLimitResumeNotice,
  UsageLimitResumeState,
  UsageLimitResumeUpdate,
} from '../../shared/usage-limit-resume'
import { USAGE_LIMIT_PROVIDERS, type UsageLimitHit, type UsageLimitProvider } from '../../shared/usage-limits'
import { STUDIO_NOTICE_PREFIX } from '../../shared/studio-notice'
import { STUDIO_PRODUCT_NAME } from '../../shared/product-identity'
import { readSubagentStatus } from '../../shared/conversation/subagents'
import { copy } from '../../shared/copy'
import { usageLimitProviderOfConversation } from '../../shared/usage-limits'
import type { UsageRateLimitAnswer } from './store'
import { errorMessage } from '../../shared/errors'

// A chat a usage limit stopped picks up again when the limit resets.
//
// When a chat's turn fails on a usage limit (the store's `onLimitHit`), the
// chat gets a notice: which limit, when it resets, and Resume at reset. With
// the setting on, the resume is scheduled without asking. A scheduled resume
// is one short turn, sent through the chat's normal send path a minute or so
// after the reset, saying the limit has reset and to carry on.
//
// The resumes are kept in a small file in the data directory, so a resume due
// while the app was closed goes out once it is open again. One timer, armed for
// the soonest; never trusted for long, since a timer does not count the time a
// computer sleeps: waking, unlocking and starting all read the wall clock again.
//
// When one comes due it goes out only if it still makes sense:
//
// - the chat still exists and has not been put to rest (Settle): a settled
//   chat is one the person put away, and a resume would bring its agent back.
//   A snoozed chat is resumed: a snooze is "show me this later", and the work
//   being done by the time it wakes is what the person would want. The row
//   stays asleep; only the agent works;
// - the chat is idle: not running a turn, not waiting on a question or an
//   approval. A busy chat is looked at again a minute later, for a while;
// - the person has not sent the chat anything since the limit stopped it.
//   Whatever they said is the chat's next step, and it replaces this one. The
//   chat's own messages count, not its workspace's, and only the person's: a
//   message Studio sent it (a launched agent's notice) carries Studio's origin;
// - the provider is not still limited by a window that resets later (a
//   weekly limit behind the session one): the resume moves to that reset.
//
// A chat has at most one resume, for the latest limit that stopped it, and a
// limit hit is resumed at most once: the hit is remembered, and the send
// carries a command id made from it, which the chat's runtime answers from its
// receipt if it is ever sent again. A send the chat refuses stays on the chat
// as a notice saying so, with Retry, which sends again under a new id.
//
// The resumes follow the limit hits as they happen, not the chats' records:
// a chat whose turn failed records that it failed, but not which window ran
// out or when it resets, which is what the resume waits for.
//
// Sub-agents are covered in two ways.
//
// - A sub-agent that the app runs itself (`subagent.start`) is a chat of its
//   own, so a limit that stops it gives it a resume like any chat's. The
//   resume is sent as a new round of its task (`beforeSubagentResume`), so
//   that its result reaches its parent as a sub-agent's result always does.
//   One whose parent gave it another task after the limit stopped it is not
//   resumed: that task is its next step.
// - A sub-agent that lives inside an agent CLI (the CLI's own agent tool)
//   cannot be resumed by the app, only by its parent. The app sees such a
//   sub-agent only as the lane that the parent's stream reports
//   (`subagent_status`): who it is, whether it is running, finished, failed or
//   stopped, and the CLI's words for why. Those words are never read for a
//   cause. A lane counts as stopped by the limit only when a structured signal
//   says so: it failed during the parent's turn that the limit then stopped,
//   or it failed while the usage readings said that its provider was out of
//   the plan's usage. The parent's own resume then names these sub-agents, so
//   that the parent gets one message, not two. When the limit did not stop the
//   parent itself, the parent gets one message at the reset that names them
//   and asks it to continue them.
//
// The same ledger covers work that a stop of the app cut short, which was not
// the person's choice either. Before the server stops (a quit, an update, a
// WSL or SSH server going down) it writes down each chat with an open turn
// and each chat whose CLI still runs sub-agents of its own (`recordRestart`).
// A crash writes nothing, so the runtime's list of open turns stands in for
// it: that list is written as a turn starts and cleared as it ends
// (conversation-outbox.ts), and a start closes what it still names and says
// which chats those were (`noteInterruptedTurns`). Each one is then sent a
// continuation that says the app restarted, sub-agents before the chats that
// wait on them. It needs no setting. For the first minute after the start
// (`RESTART_NOTICE_MS`) its chat says so in a notice of its own, with Cancel.
//
// Only work that was running is written down. A turn that the person stopped,
// one that failed in any other way and a chat that had finished are never
// resumed. Resumes go out a few at a time (`RESUME_BATCH`, then a gap of
// `RESUME_GAP_MS`). One stop is resumed at most `MAX_RESUME_ATTEMPTS` times:
// a resume is kept, marked as under way, until its turn ends, so that a limit
// that stops it again waits for the new reset as the next try, and a crash
// during it does not send it again.

const FORMAT_VERSION = 1

/**
 * After the reset, how long to wait before sending. The provider's clock and
 * this computer's can disagree by seconds, and a turn sent on the stroke of
 * the reset can still be refused.
 */
const RESUME_BUFFER_MS = 60_000
/** Up to this much more, at random, so the chats one limit stopped do not all start in the same second. */
const RESUME_JITTER_MS = 30_000
/** How many resumes go out together, when several are due at once. */
export const RESUME_BATCH = 3
/** Between one batch of resumes going out and the next, so that many due together do not all start at once. */
export const RESUME_GAP_MS = 10_000
/**
 * How many times one stop is resumed without the person. A resume that the
 * same limit stops again waits for the new reset and counts again; after the
 * last, the notice stays and waits for the person.
 */
export const MAX_RESUME_ATTEMPTS = 3
/** A resume sent this long ago whose turn was never heard to end is let go. */
const IN_FLIGHT_MAX_MS = 12 * 60 * 60_000
/** Work that a restart stopped is resumed only when the app is back within this long. */
const RESTART_MAX_AGE_MS = 2 * 24 * 60 * 60_000
/** After start, before the first resume goes out: the app is still finding its chats. */
const STARTUP_GRACE_MS = 20_000
/**
 * A resume after a restart waits at least this long after the start, while
 * its notice says so, so that the person can see it and cancel it.
 */
export const RESTART_NOTICE_MS = 60_000
/** A chat busy when its resume came due is looked at again after this. */
const BUSY_RETRY_MS = 60_000
/** And given up on after this long: whatever keeps it busy has taken over the chat. */
const BUSY_GIVE_UP_MS = 30 * 60_000
/** A timer longer than this is armed again rather than trusted (sleep, a changed clock). */
const MAX_TIMER_MS = 15 * 60_000
/** A notice for a limit that never said when it lifts is kept this long. */
const UNKNOWN_RESET_NOTICE_MS = 12 * 60 * 60_000
/** How many resumed hits are remembered, so none is resumed twice. */
const MAX_RESUMED = 100
/** Ids are minted by the app and short; this only keeps a hand-edited file from carrying a strange one. */
const MAX_ID_LENGTH = 200
/** A refusal's words, as the notice keeps them. */
const MAX_FAILURE_LENGTH = 300

/** The most sub-agents of an agent CLI that one resume names. */
const MAX_NAMED_SUBAGENTS = 12
/** A sub-agent's name as a resume says it, at most this long. */
const MAX_SUBAGENT_NAME_LENGTH = 120
/**
 * A sub-agent of a CLI that failed this long before the limit stopped its
 * parent's turn counts as stopped by that limit. The sub-agents that a limit
 * stops fail together, within seconds of the parent; one that failed earlier
 * in a long turn failed for some other reason.
 */
const LANE_BEFORE_HIT_MS = 60_000
/** The lanes of one chat that are remembered, the newest kept. */
const MAX_LANES_PER_CHAT = 64

/**
 * The turn a resume sends. Studio's own words: the chat records it as Studio's
 * (the send's origin), and the words open with Studio's name for the agent,
 * which reads nothing else. Like every prompt sent to an agent, the words live
 * here and not in the copy catalog (src/shared/copy/en.ts says why).
 */
// not-copy: This is the turn that resumes a chat, which its agent reads as its input.
export const USAGE_LIMIT_RESUME_MESSAGE = `${STUDIO_NOTICE_PREFIX} Continue where you left off, because your usage limit has reset. Your last turn stopped part way through, and a command may have stopped half way, so first check what is already done.`

/**
 * What a resume says: to a chat that the limit stopped itself, or only to the
 * parent of sub-agents of its CLI that the limit stopped. The sub-agents are
 * named one to a line, so that the agent can tell which of its own are meant.
 */
export function usageLimitResumeMessage(input: { stopped: boolean; subagents: readonly string[] }): string {
  const named = namedSubagents(input.subagents)
  if (!named) return USAGE_LIMIT_RESUME_MESSAGE
  if (input.stopped) return `${USAGE_LIMIT_RESUME_MESSAGE}\n\n${named}`
  // not-copy: This is the turn that resumes a chat, which its agent reads as its input.
  return `${STUDIO_NOTICE_PREFIX} Your usage limit has reset.\n\n${named}`
}

/** What a resume after a restart says: to a chat whose turn the restart stopped. */
// not-copy: This is the turn that resumes a chat, which its agent reads as its input.
export const RESTART_RESUME_MESSAGE = `${STUDIO_NOTICE_PREFIX} ${STUDIO_PRODUCT_NAME} restarted while you were working, so your last turn stopped part way through. A command may have stopped half way, so first check what is already done, then continue where you left off.`

/**
 * What a resume after a restart says: to a chat whose turn the restart
 * stopped, or only to the parent of sub-agents of its CLI that were running.
 */
export function restartResumeMessage(input: { stopped: boolean; subagents: readonly string[] }): string {
  // not-copy: This heads the list of sub-agents in the turn that resumes a chat, which its agent reads as its input.
  const named = namedSubagents(input.subagents, 'These sub-agents that you started stopped when it restarted:')
  if (!named) return RESTART_RESUME_MESSAGE
  if (input.stopped) return `${RESTART_RESUME_MESSAGE}\n\n${named}`
  // not-copy: This is the turn that resumes a chat, which its agent reads as its input.
  return `${STUDIO_NOTICE_PREFIX} ${STUDIO_PRODUCT_NAME} restarted.\n\n${named}`
}

function namedSubagents(
  names: readonly string[],
  lead = 'These sub-agents that you started did not finish while the limit was in force:',
): string | null {
  if (names.length === 0) return null
  const lines = names.slice(0, MAX_NAMED_SUBAGENTS).map((name) => `- ${name}`)
  if (names.length > MAX_NAMED_SUBAGENTS) lines.push(`- and ${names.length - MAX_NAMED_SUBAGENTS} more`)
  // not-copy: This list is part of the turn that resumes a chat, which its agent reads as its input.
  return [lead, ...lines, 'Check what each one did, then continue the ones that did not finish.'].join('\n')
}

type PendingResume = UsageLimitResumeChat & {
  /** Why it stopped: a usage limit when absent, else a restart (or a crash) of the app. */
  reason?: 'restart'
  /** The limit's provider; for a restart, the chat's provider when it is one with limits. */
  provider: UsageLimitProvider | null
  limit: UsageLimitKind
  resetsAt: number | null
  hitAt: number
  createdAt: number
  /** When it goes out, or null while it is only a notice. */
  fireAt: number | null
  /** When it first came due, for giving up on a chat that stays busy. */
  dueSince?: number
  /** The chat refused the resume, in its words: kept as a notice until Retry or Dismiss. */
  failure?: string
  /** How many times Retry sent it again; each send needs a command id of its own. */
  attempt?: number
  /** The chat that started this one, for a sub-agent that the app runs. */
  parentAgentId?: string
  /** The sub-agents of the chat's CLI that the limit stopped, by name, for its resume to name. */
  cliSubagents?: string[]
  /** False when the limit did not stop the chat's own turn, only sub-agents of its CLI. */
  stopped?: false
  /** How many times it was resumed without the person, for this stop. */
  attempts?: number
  /**
   * For a sub-agent that the app runs: when the round that its last resume
   * began started. A later round is one that its parent gave it.
   */
  round?: number
  /**
   * When its last resume was sent, while that turn has not been heard to end.
   * Kept so that a stop which follows (the limit again, a restart, a crash)
   * knows that this was a resume, and how many came before it.
   */
  inFlight?: number
  /**
   * Sub-agents of the chat's CLI that the limit stopped while this resume was
   * under way, or while it was one after a restart: its own words do not fit
   * them, so they wait for a resume of their own once this one's turn ends.
   */
  later?: { provider: UsageLimitProvider; names: string[] }
}

/** A sub-agent of a chat's CLI, as the chat's stream reports it. */
type Lane = { name: string; status: 'running' | 'completed' | 'failed' | 'stopped'; at: number }

type ResumedHit = UsageLimitResumeChat & { hitAt: number; at: number }

export type UsageLimitResumeStorage = {
  /** The file's text, or null when there is none. */
  read(): Promise<string | null>
  write(body: string): Promise<void>
}

/** A chat as its record has it, for what a resume checks. */
export type UsageLimitResumeChatRecord = {
  settled: boolean
  /** The parent, for a sub-agent that the app runs. */
  subagentOf?: string
  /** When its parent last gave it a task, for a sub-agent given another since the limit stopped it. */
  roundStartedAt?: number
  /** The provider that the chat runs on, as its record has it, for a chat with no session listed. */
  providerId?: string
}

/** A chat whose turn the last run left open, and when its log last heard from it. */
export type UsageLimitResumeInterruptedChat = UsageLimitResumeChat & { lastEventAt?: number }

export type UsageLimitResumeSendResult = { ok: boolean; code?: string; message?: string; retryAfterMs?: number }

export type UsageLimitResumerDeps = {
  storage: UsageLimitResumeStorage
  onLimitHit: (listener: (hit: UsageLimitHit) => void) => () => void
  rateLimit: (provider: UsageLimitProvider, now: number) => UsageRateLimitAnswer
  /** Which of the plan's limits a window is, for the notice's words. */
  limitKind?: (provider: UsageLimitProvider, windowId: string | null) => UsageLimitKind
  listSessions: () => ConversationSessionSummary[]
  onConversationEvent: (listener: (event: ConversationEvent) => void) => () => void
  /**
   * The chat as its record has it, or null for one deleted. When the person
   * last wrote to it is its sessions' (`lastUserMessageAt`, the chat's own and
   * the person's only), not the record's, which is its workspace's.
   */
  chat: (chat: UsageLimitResumeChat) => UsageLimitResumeChatRecord | null
  /**
   * A sub-agent that the app runs is about to be resumed: its next round
   * starts, so that its end and its result are its parent's news again.
   * Answers when the round started, or null for a sub-agent that has not
   * ended, which has no round to resume.
   */
  beforeSubagentResume?: (chat: UsageLimitResumeChat, task: string) => number | null
  /**
   * How the send of a sub-agent's resume went. Sent, the notice that its
   * parent was still owed about the stop goes, since the round reports its
   * own end. Refused, the round fails, as `subagent.resume` fails one, so
   * that the sub-agent does not read as working.
   */
  afterSubagentResume?: (chat: UsageLimitResumeChat, result: UsageLimitResumeSendResult) => void
  /**
   * When someone last asked a session to stop: its Stop, or its end. A quit
   * that comes while the CLI is still confirming a Stop finds the turn
   * running, and must not take it for work that the quit cut short.
   */
  stopAskedAt?: (sessionId: string) => number | undefined
  /** Send a turn through the chat's normal send path, resuming its session when none is live. */
  send: (chat: UsageLimitResumeChat, message: string, commandId: string) => Promise<UsageLimitResumeSendResult>
  now?: () => number
  random?: () => number
  setTimer?: (callback: () => void, ms: number) => unknown
  clearTimer?: (handle: unknown) => void
  log?: (message: string) => void
}

export type UsageLimitResumer = {
  /** Read the file, follow the limit hits and the chats, and arm for what is due. */
  start(): Promise<void>
  /** The computer woke or was unlocked: timers stood still while it slept, so read the clock again. */
  wake(): void
  /** Chats may have been deleted: forget their resumes. */
  prune(): void
  state(): UsageLimitResumeState
  /** `handed` is a switch that came with a person's settings from another machine, which nobody turned on here. */
  update(update: UsageLimitResumeUpdate, options?: { handed?: boolean }): UsageLimitResumeState
  onChanged(listener: (state: UsageLimitResumeState) => void): () => void
  /**
   * The app is about to stop: write down each chat whose turn is open and
   * each chat whose CLI has sub-agents running, so that they are sent on once
   * the app is back. Nothing that the stop itself does is heard after this,
   * so the turns that it interrupts are not taken for the person's stops.
   */
  recordRestart(): Promise<void>
  /**
   * The chats whose turn the last run left open, which this start closed: the
   * app crashed or was killed while they worked. Each is sent on once, and one
   * whose resume was itself under way when that happened is not sent again.
   */
  noteInterruptedTurns(chats: readonly UsageLimitResumeInterruptedChat[]): void
  /** Whether work that a restart cut short is still to be sent on in this chat: scheduled, or being handed over now. */
  restartResumeDue(chat: UsageLimitResumeChat): boolean
  /** Settles once every change made so far is written to the file. */
  flush(): Promise<void>
  /** Stop the timer and the listeners, and let the last write land. */
  dispose(): Promise<void>
}

const chatKey = (chat: UsageLimitResumeChat): string => `${chat.workspaceId}\0${chat.agentId}`

const BUSY_PHASES = new Set(['starting', 'running', 'waiting_for_approval', 'waiting_for_input'])

export function createUsageLimitResumer(deps: UsageLimitResumerDeps): UsageLimitResumer {
  const now = deps.now ?? Date.now
  const random = deps.random ?? Math.random
  const setTimer =
    deps.setTimer ??
    ((callback: () => void, ms: number) => {
      const timer = setTimeout(callback, ms)
      timer.unref?.()
      return timer
    })
  const clearTimer = deps.clearTimer ?? ((handle: unknown) => clearTimeout(handle as ReturnType<typeof setTimeout>))
  const log = deps.log ?? (() => undefined)

  // On unless the person turned it off: a stop that was not their choice is resumed.
  let autoResume = true
  /** It is on because somebody turned it on here (`UsageLimitResumeState.turnedOnHere`). */
  let turnedOnHere = false
  const pending = new Map<string, PendingResume>()
  // The sub-agents of each chat's CLI, by the tool call that started each, and
  // when the chat's open turn began: what a limit hit reads to name the
  // sub-agents it stopped. Kept in memory only, since a restart ends them all.
  const lanes = new Map<string, Map<string, Lane>>()
  const turns = new Map<string, { startedAt: number; open: boolean }>()
  let resumed: ResumedHit[] = []
  const listeners = new Set<(state: UsageLimitResumeState) => void>()
  const unsubscribers: Array<() => void> = []
  let timer: unknown = null
  let running = false
  // Until the file is read nothing is written: what is in memory then is a
  // hit heard during the read, and writing it would replace the file's
  // setting, schedules and remembered hits with an empty start's.
  let loaded = false
  // No resume goes out before this: the start's grace, then the stagger.
  let quietUntil = 0
  /** The chats whose resume is on its way in: marked, and not yet taken by the chat. */
  const leaving = new Set<string>()
  let writing: Promise<void> = Promise.resolve()
  // The saved resumes could not be read: nothing is written over them.
  let unreadable = false
  // The app is stopping: what is written down stays as it is.
  let frozen = false
  // Chats whose turn the last run left open, heard before the file was read.
  let interruptedBeforeLoad: UsageLimitResumeInterruptedChat[] = []

  const fireTimeFor = (resetsAt: number): number =>
    resetsAt + RESUME_BUFFER_MS + Math.floor(random() * RESUME_JITTER_MS)

  // ── Keeping ──────────────────────────────────────────────────────────────

  function persist(): void {
    if (!loaded || unreadable || frozen) return
    const body = JSON.stringify({
      version: FORMAT_VERSION,
      autoResume,
      pending: [...pending.values()],
      resumed,
    })
    writing = writing
      .then(() => deps.storage.write(body))
      .catch((error: unknown) => {
        log(`Could not save the usage-limit resumes: ${errorMessage(error)}`)
      })
  }

  function state(): UsageLimitResumeState {
    return {
      autoResume,
      ...(turnedOnHere ? { turnedOnHere: true as const } : {}),
      // A resume under way is not a notice any more.
      notices: [...pending.values()].flatMap((entry): UsageLimitResumeNotice[] => {
        if (entry.inFlight !== undefined) return []
        // A restart's names no limit: it says that the app restarted while
        // the chat worked, and when it carries on, with Cancel.
        if (entry.reason === 'restart') return [noticeOf(entry, null)]
        return entry.provider === null ? [] : [noticeOf(entry, entry.provider)]
      }),
    }
  }

  function noticeOf(entry: PendingResume, provider: UsageLimitProvider | null): UsageLimitResumeNotice {
    return {
      workspaceId: entry.workspaceId,
      agentId: entry.agentId,
      ...(entry.reason === 'restart' ? { reason: 'restart' as const } : {}),
      provider,
      limit: entry.limit,
      resetsAt: entry.resetsAt,
      hitAt: entry.hitAt,
      resumeAt: entry.fireAt,
      ...(entry.failure ? { failure: entry.failure } : {}),
    }
  }

  function changed(): void {
    persist()
    const next = state()
    for (const listener of [...listeners]) listener(next)
    arm()
  }

  /** Drop what says nothing true any more. True when something went. */
  function dropStale(at: number): boolean {
    let dropped = false
    for (const [key, entry] of pending) {
      const gone = deps.chat(entry) === null
      // A notice nobody scheduled is about a limit that has reset. One that
      // says a resume failed stays until the person has read it. A resume
      // under way stays until its turn ends, unless that was never heard; a
      // restart's waits for the app to be back, though not for ever.
      const lapsed =
        entry.inFlight !== undefined
          ? at - entry.inFlight > IN_FLIGHT_MAX_MS
          : entry.reason === 'restart'
            ? (entry.fireAt === null && entry.failure === undefined) || at - entry.createdAt > RESTART_MAX_AGE_MS
            : entry.fireAt === null &&
              entry.failure === undefined &&
              (entry.resetsAt !== null ? entry.resetsAt <= at : at - entry.hitAt > UNKNOWN_RESET_NOTICE_MS)
      if (gone || lapsed) {
        pending.delete(key)
        dropped = true
      }
    }
    return dropped
  }

  function rememberResumed(entry: PendingResume, at: number): void {
    if (wasResumed(entry, entry.hitAt)) return
    resumed = [...resumed, { workspaceId: entry.workspaceId, agentId: entry.agentId, hitAt: entry.hitAt, at }].slice(
      -MAX_RESUMED,
    )
  }

  const wasResumed = (chat: UsageLimitResumeChat, hitAt: number): boolean =>
    resumed.some((hit) => hit.hitAt === hitAt && hit.workspaceId === chat.workspaceId && hit.agentId === chat.agentId)

  // ── What the chats say ───────────────────────────────────────────────────

  function onLimitHit(hit: UsageLimitHit): void {
    if (frozen) return
    const session = deps.listSessions().find((candidate) => candidate.sessionId === hit.sessionId)
    // A chat this process does not run (a WSL or SSH server's) is that server's to resume.
    if (!session) return
    const chat = { workspaceId: session.workspaceId, agentId: session.agentId }
    if (wasResumed(chat, hit.at)) return
    const at = now()
    const limit = deps.rateLimit(hit.provider, at)
    let resetsAt = hit.resetsAt ?? limit.resetsAt
    // A reset already behind us is not one to wait for: whatever said it was
    // wrong, or the limit is one this does not know the end of.
    if (resetsAt !== null && resetsAt <= at) resetsAt = null
    const windowId = hit.windowId ?? limit.windowId
    const key = chatKey(chat)
    const record = deps.chat(chat)
    // The sub-agents of its CLI that failed in the turn that the limit has
    // just stopped, close before it, and any that an earlier notice for this
    // chat named (those that failed while the readings said it was limited).
    const turn = turns.get(key)
    const failedInTurn = [...(lanes.get(key)?.values() ?? [])]
      .filter(
        (lane) =>
          lane.status === 'failed' &&
          turn !== undefined &&
          lane.at >= turn.startedAt &&
          lane.at >= hit.at - LANE_BEFORE_HIT_MS,
      )
      .map((lane) => lane.name)
    const before = pending.get(key)
    const cliSubagents = unique([...(before?.cliSubagents ?? []), ...(before?.later?.names ?? []), ...failedInTurn])
    // A resume that the limit stopped again is the same stop, one try further
    // on: it waits for the new reset, and after the last try, for the person.
    const attempts = before?.inFlight !== undefined ? (before.attempts ?? 0) : 0
    const spent = attempts >= MAX_RESUME_ATTEMPTS
    const entry: PendingResume = {
      ...chat,
      provider: hit.provider,
      limit: deps.limitKind?.(hit.provider, windowId) ?? null,
      resetsAt,
      hitAt: hit.at,
      createdAt: at,
      fireAt: autoResume && resetsAt !== null && !spent ? fireTimeFor(resetsAt) : null,
      ...(record?.subagentOf ? { parentAgentId: record.subagentOf } : {}),
      ...(cliSubagents.length ? { cliSubagents } : {}),
      ...(attempts > 0 ? { attempts } : {}),
      ...(spent ? { failure: copy.server.stoppedWork.stoppedAgainEachTime(MAX_RESUME_ATTEMPTS) } : {}),
    }
    // One per chat: the latest limit that stopped it is the one to wait for.
    pending.set(key, entry)
    changed()
  }

  /**
   * A sub-agent of a chat's CLI failed while the provider was out of its
   * plan's usage, by the usage readings, not by the CLI's words. The chat's
   * own notice names it; a chat that the limit did not stop gets a notice of
   * its own, whose resume only names the sub-agents.
   */
  function onLaneFailedInLimit(chat: UsageLimitResumeChat, name: string, provider: UsageLimitProvider): void {
    const key = chatKey(chat)
    const existing = pending.get(key)
    if (existing) {
      if (existing.cliSubagents?.includes(name) || existing.later?.names.includes(name)) return
      // A resume under way was sent with its words already, and a restart's
      // words say that the restart stopped them: kept for after it.
      if (existing.inFlight !== undefined || existing.reason === 'restart')
        existing.later = { provider, names: [...(existing.later?.names ?? []), name] }
      else existing.cliSubagents = [...(existing.cliSubagents ?? []), name]
      changed()
      return
    }
    if (deps.chat(chat) === null) return
    pending.set(key, laneResume(chat, [name], provider))
    changed()
  }

  /** A resume of a chat that the limit did not stop itself, only sub-agents of its CLI. */
  function laneResume(chat: UsageLimitResumeChat, names: string[], provider: UsageLimitProvider): PendingResume {
    const at = now()
    const limit = deps.rateLimit(provider, at)
    const resetsAt = limit.resetsAt !== null && limit.resetsAt > at ? limit.resetsAt : null
    return {
      workspaceId: chat.workspaceId,
      agentId: chat.agentId,
      provider,
      limit: deps.limitKind?.(provider, limit.windowId) ?? null,
      resetsAt,
      hitAt: at,
      createdAt: at,
      // A limit that has lifted by now (a follow-up after a resume's turn)
      // has nothing to wait for: it goes at the next look.
      fireAt: !autoResume ? null : !limit.limited ? at : resetsAt !== null ? fireTimeFor(resetsAt) : null,
      cliSubagents: names,
      stopped: false,
    }
  }

  /** Follow a chat's turns and the sub-agents of its CLI, for what a limit hit names. */
  function followTurnsAndLanes(event: ConversationEvent): void {
    const key = chatKey(event)
    if (event.type === 'user_message' || event.type === 'turn_started') {
      const turn = turns.get(key)
      if (!turn?.open) turns.set(key, { startedAt: event.createdAt, open: true })
      return
    }
    if ((event.type === 'turn_completed' || event.type === 'turn_failed') && event.payload?.steered !== true) {
      const turn = turns.get(key)
      if (turn) turn.open = false
      return
    }
    if (event.type === 'session_closed') {
      lanes.delete(key)
      turns.delete(key)
      return
    }
    if (event.type !== 'subagent_status') return
    const status = readSubagentStatus(event.payload)
    if (!status) return
    let chatLanes = lanes.get(key)
    if (!chatLanes) lanes.set(key, (chatLanes = new Map()))
    const before = chatLanes.get(status.toolUseId)
    // not-copy: A sub-agent's name goes only into the turn that resumes its parent, which the agent reads as its input.
    const name =
      subagentName(status.description ?? status.subagentType) ?? before?.name ?? 'a sub-agent with no description'
    chatLanes.delete(status.toolUseId)
    chatLanes.set(status.toolUseId, { name, status: status.status, at: event.createdAt })
    while (chatLanes.size > MAX_LANES_PER_CHAT) chatLanes.delete(chatLanes.keys().next().value!)
    if (status.status !== 'failed' || before?.status === 'failed') return
    const provider = usageLimitProviderOfConversation(event.providerId)
    if (!provider || !deps.rateLimit(provider, event.createdAt).limited) return
    onLaneFailedInLimit({ workspaceId: event.workspaceId, agentId: event.agentId }, name, provider)
  }

  function onConversationEvent(event: ConversationEvent): void {
    // The app is stopping: the turns that it interrupts are not anyone's choice.
    if (frozen) return
    followTurnsAndLanes(event)
    const key = chatKey(event)
    if (
      (event.type === 'turn_completed' || event.type === 'turn_failed') &&
      event.payload?.steered !== true &&
      pending.get(key)?.inFlight !== undefined
    ) {
      const entry = pending.get(key)!
      // The limit stopped the resume again: the hit (heard before the turn's
      // end) has put a new notice in its place, or is about to.
      if (event.type === 'turn_failed' && failureKindOf(event) === 'usage_limit') {
        entry.inFlight = undefined
        entry.fireAt = null
        changed()
        return
      }
      // It ran, or it failed some other way, or the person stopped it: either
      // way it is no longer Studio's to send on. Sub-agents of its CLI that
      // the limit stopped meanwhile get a resume of their own, unless the
      // person stopped the turn.
      pending.delete(key)
      if (entry.later && !turnWasStopped(event))
        pending.set(key, laneResume(entry, entry.later.names, entry.later.provider))
      changed()
      return
    }
    if (event.type !== 'user_message') return
    // Studio's own message (this resume going in, a launched agent's notice)
    // is not the person taking the chat's next step.
    if (readConversationMessageOrigin(event.payload?.origin)) return
    // The person said something: that is the chat's next step, not this.
    if (pending.delete(key)) changed()
  }

  // ── What a stop of the app leaves ────────────────────────────────────────

  async function recordRestart(): Promise<void> {
    if (frozen) return
    const at = now()
    const sessions = deps.listSessions()
    // When someone last asked each chat to stop. A Stop that the CLI has not
    // confirmed yet leaves the turn and its sub-agents reading as running,
    // and a quit in that moment is not what stopped them.
    const stopAsked = new Map<string, number>()
    for (const session of sessions) {
      const asked = deps.stopAskedAt?.(session.sessionId)
      if (asked === undefined) continue
      const key = chatKey(session)
      stopAsked.set(key, Math.max(asked, stopAsked.get(key) ?? 0))
    }
    const working = new Map<string, ConversationSessionSummary>()
    for (const session of sessions) {
      if (session.status === 'stopped' || session.status === 'failed') continue
      // Its own turn, not the background work that keeps a finished chat reading
      // as busy, nor a question or a secret that waits on the person after it.
      if (session.turnStartedAt === undefined && !conversationTurnOpen(session)) continue
      const asked = deps.stopAskedAt?.(session.sessionId)
      if (asked !== undefined && asked >= (session.turnStartedAt ?? 0)) continue
      working.set(chatKey(session), session)
    }
    // A chat whose turn is over but whose CLI still runs sub-agents of its own:
    // the stop ends them, and the chat is told which. Not the ones that were
    // already running when someone asked the chat to stop.
    const runningLanes = new Map<string, string[]>()
    for (const [key, chatLanes] of lanes) {
      const asked = stopAsked.get(key)
      const names = [...chatLanes.values()]
        .filter((lane) => lane.status === 'running' && (asked === undefined || lane.at > asked))
        .map((lane) => lane.name)
      if (names.length) runningLanes.set(key, unique(names))
    }
    for (const key of new Set([...working.keys(), ...runningLanes.keys()])) {
      const [workspaceId, agentId] = key.split('\0') as [string, string]
      const chat = { workspaceId, agentId }
      const record = deps.chat(chat)
      if (!record || record.settled) continue
      const before = pending.get(key)
      // A chat waiting on a reset keeps waiting for it: the restart changes nothing.
      if (before && before.inFlight === undefined && before.reason !== 'restart') continue
      const session = working.get(key)
      const providerId =
        session?.providerId ?? sessions.find((candidate) => chatKey(candidate) === key)?.providerId ?? record.providerId
      const cliSubagents = runningLanes.get(key) ?? []
      pending.set(key, {
        ...chat,
        reason: 'restart',
        provider: usageLimitProviderOfConversation(providerId),
        limit: null,
        resetsAt: null,
        hitAt: at,
        createdAt: at,
        // Sent once the app is back, after its start's grace.
        fireAt: at,
        ...(record.subagentOf ? { parentAgentId: record.subagentOf } : {}),
        ...(cliSubagents.length ? { cliSubagents } : {}),
        ...(session ? {} : { stopped: false as const }),
        // A resume that was itself under way counts as one more try.
        ...(before?.attempts ? { attempts: before.attempts } : {}),
      })
    }
    persist()
    frozen = true
    await writing
  }

  function noteInterruptedTurns(chats: readonly UsageLimitResumeInterruptedChat[]): void {
    if (frozen || chats.length === 0) return
    if (!loaded) {
      interruptedBeforeLoad.push(...chats)
      return
    }
    const at = now()
    let moved = false
    const sessions = deps.listSessions()
    for (const chat of chats) {
      // A turn that a crash left open long ago is not work to send on now:
      // the person has long since moved past it.
      if (chat.lastEventAt !== undefined && at - chat.lastEventAt > RESTART_MAX_AGE_MS) continue
      const key = chatKey(chat)
      const before = pending.get(key)
      // Its resume was under way when the app went down: it was sent once
      // already, and sending it again could be what keeps bringing the app down.
      if (before?.inFlight !== undefined) {
        pending.delete(key)
        log(`A chat's resume after a stop was not sent again: the app stopped while that resume ran.`)
        moved = true
        continue
      }
      // Written down already, by the stop or by the limit: that one stands.
      if (before) continue
      const record = deps.chat(chat)
      if (!record || record.settled) continue
      // Its provider, so that a limit still in force holds its resume back
      // instead of spending a try on it.
      const providerId = sessions.find((session) => chatKey(session) === key)?.providerId ?? record.providerId
      pending.set(key, {
        workspaceId: chat.workspaceId,
        agentId: chat.agentId,
        reason: 'restart',
        provider: usageLimitProviderOfConversation(providerId),
        limit: null,
        resetsAt: null,
        hitAt: at,
        createdAt: at,
        // After a notice that the person can cancel.
        fireAt: at + RESTART_NOTICE_MS,
        ...(record.subagentOf ? { parentAgentId: record.subagentOf } : {}),
      })
      moved = true
    }
    if (moved) changed()
  }

  // ── When one comes due ───────────────────────────────────────────────────

  function arm(): void {
    if (timer !== null) clearTimer(timer)
    timer = null
    if (!running || frozen) return
    let soonest: number | null = null
    for (const entry of pending.values())
      if (entry.fireAt !== null && (soonest === null || entry.fireAt < soonest)) soonest = entry.fireAt
    if (soonest === null) return
    const delay = Math.max(0, Math.min(Math.max(soonest, quietUntil) - now(), MAX_TIMER_MS))
    timer = setTimer(tick, delay)
  }

  function tick(): void {
    timer = null
    if (!running || frozen) return
    const at = now()
    const dropped = dropStale(at)
    if (at >= quietUntil) {
      // A few at a time: sub-agents before the chats that wait on them, then
      // the soonest first.
      const due = [...pending.values()]
        .filter((entry) => entry.fireAt !== null && entry.fireAt <= at)
        .sort(
          (a, b) =>
            Number(a.parentAgentId === undefined) - Number(b.parentAgentId === undefined) || a.fireAt! - b.fireAt!,
        )
        .slice(0, RESUME_BATCH)
      if (due.length) {
        quietUntil = at + RESUME_GAP_MS
        // Every way out of `fire` says what changed, and arms again.
        for (const entry of due) fire(entry, at)
        return
      }
    }
    if (dropped) changed()
    else arm()
  }

  const sessionsOf = (chat: UsageLimitResumeChat): ConversationSessionSummary[] =>
    deps
      .listSessions()
      .filter((session) => session.workspaceId === chat.workspaceId && session.agentId === chat.agentId)

  function fire(entry: PendingResume, at: number): void {
    const key = chatKey(entry)
    // not-copy: This goes only into the log line that a dropped resume writes, which no window shows.
    const what = entry.reason === 'restart' ? 'a restart of the app' : 'its usage limit'
    const drop = (why: string): void => {
      pending.delete(key)
      log(`A chat's resume after ${what} was not sent: ${why}.`)
      changed()
    }
    const record = deps.chat(entry)
    // not-copy: This reason goes only into the log line that a dropped resume writes, which no window shows.
    if (!record) return drop('the chat was deleted')
    // not-copy: This reason goes only into the log line that a dropped resume writes, which no window shows.
    if (record.settled) return drop('the chat was put to rest')
    // A sub-agent whose parent gave it another task since: that is its next
    // step. The round that this resume began itself is not that.
    if (record.roundStartedAt !== undefined && record.roundStartedAt > (entry.round ?? entry.hitAt))
      // not-copy: This reason goes only into the log line that a dropped resume writes, which no window shows.
      return drop('its parent gave it another task since')
    // Resumed as often as one stop is: what stopped it each time needs the person.
    // not-copy: This reason goes only into the log line that a dropped resume writes, which no window shows.
    if ((entry.attempts ?? 0) >= MAX_RESUME_ATTEMPTS) return drop(`it was resumed ${MAX_RESUME_ATTEMPTS} times already`)
    // This chat's own sessions: another chat in its workspace being written to
    // is not this one's next step.
    const sessions = sessionsOf(entry)
    // not-copy: This reason goes only into the log line that a dropped resume writes, which no window shows.
    if (lastSentTo(sessions) > entry.hitAt) return drop('the person has written to it since')
    // A sub-agent works for its parent: a parent that has gone has nobody to
    // tell, and one that the person has written to since has a new next step,
    // which may not want this sub-agent's work any more.
    if (record.subagentOf) {
      const parent = { workspaceId: entry.workspaceId, agentId: record.subagentOf }
      // not-copy: This reason goes only into the log line that a dropped resume writes, which no window shows.
      if (deps.chat(parent) === null) return drop('its parent was deleted')
      // not-copy: This reason goes only into the log line that a dropped resume writes, which no window shows.
      if (lastSentTo(sessionsOf(parent)) > entry.hitAt) return drop('the person has written to its parent since')
    }
    // Still held back by a window that resets later: wait for that one.
    const limit = entry.provider ? deps.rateLimit(entry.provider, at) : null
    if (entry.provider && limit?.limited && limit.resetsAt !== null && limit.resetsAt > at) {
      entry.resetsAt = limit.resetsAt
      entry.limit = deps.limitKind?.(entry.provider, limit.windowId) ?? entry.limit
      entry.fireAt = fireTimeFor(limit.resetsAt)
      entry.dueSince = undefined
      return changed()
    }
    const live = sessions.filter((session) => session.status !== 'stopped' && session.status !== 'failed')
    if (live.some((session) => BUSY_PHASES.has(conversationSummaryPhase(session)))) {
      entry.dueSince ??= at
      // not-copy: This reason goes only into the log line that a dropped resume writes, which no window shows.
      if (at - entry.dueSince > BUSY_GIVE_UP_MS) return drop('the chat stayed busy')
      entry.fireAt = at + BUSY_RETRY_MS
      return changed()
    }
    // Kept, marked as under way, until its turn is heard to end: a stop that
    // follows reads from it that this was a resume, and which try.
    entry.attempts = (entry.attempts ?? 0) + 1
    entry.inFlight = at
    entry.fireAt = null
    entry.dueSince = undefined
    if (entry.reason !== 'restart') rememberResumed(entry, at)
    changed()
    // Sent only once the mark is written: a crash after the send then finds
    // the resume under way, and does not send it again.
    leaving.add(key)
    void writing.then(() => launch(entry)).finally(() => leaving.delete(key))
  }

  async function launch(entry: PendingResume): Promise<void> {
    const key = chatKey(entry)
    // Something changed while the mark was being written: the app began to
    // stop, or the person took the chat's next step.
    if (!running || frozen || pending.get(key) !== entry || entry.inFlight === undefined) return
    const message = resumeMessageOf(entry)
    if (deps.chat(entry)?.subagentOf && deps.beforeSubagentResume) {
      let round: number | null
      try {
        round = deps.beforeSubagentResume(entry, message)
      } catch (error) {
        log(`A sub-agent's next round did not start: ${errorMessage(error)}`)
        round = null
      }
      if (round === null) {
        pending.delete(key)
        log(`A sub-agent's resume was not sent: its next round could not start.`)
        changed()
        return
      }
      entry.round = round
      persist()
    }
    await send(entry, message)
  }

  function resumeMessageOf(entry: PendingResume): string {
    const input = { stopped: entry.stopped !== false, subagents: entry.cliSubagents ?? [] }
    return entry.reason === 'restart' ? restartResumeMessage(input) : usageLimitResumeMessage(input)
  }

  function commandIdOf(entry: PendingResume): string {
    // A retry is a new command: the first one's receipt answers its own id
    // with its refusal.
    if (entry.reason === 'restart')
      return `restart-resume:${entry.hitAt}:${entry.attempts ?? 0}${entry.attempt ? `:${entry.attempt}` : ''}`
    return `usage-limit-resume:${entry.hitAt}${entry.attempt ? `:${entry.attempt}` : ''}`
  }

  async function send(entry: PendingResume, message: string): Promise<void> {
    const key = chatKey(entry)
    let result: UsageLimitResumeSendResult
    try {
      result = await deps.send({ workspaceId: entry.workspaceId, agentId: entry.agentId }, message, commandIdOf(entry))
    } catch (error) {
      result = { ok: false, message: errorMessage(error) }
    }
    if (entry.round !== undefined) {
      try {
        deps.afterSubagentResume?.({ workspaceId: entry.workspaceId, agentId: entry.agentId }, result)
      } catch (error) {
        log(`A sub-agent's resume was not followed up: ${errorMessage(error)}`)
      }
    }
    if (result.ok || !running || frozen) return
    // Something newer has taken the chat's place meanwhile: that one stands.
    if (pending.get(key) !== entry) return
    entry.inFlight = undefined
    // A turn that started between the look and the send: the same wait as a
    // busy chat.
    if (result.code === 'busy') {
      const at = now()
      entry.dueSince ??= at
      if (at - entry.dueSince <= BUSY_GIVE_UP_MS) {
        entry.attempts = Math.max(0, (entry.attempts ?? 1) - 1)
        entry.fireAt = at + Math.max(BUSY_RETRY_MS, result.retryAfterMs ?? 0)
        changed()
        return
      }
    }
    const reason = failureWords(result.message)
    // Refused: the chat says so, with Retry, rather than a line in a log
    // nobody reads.
    log(
      `A chat's resume after ${entry.reason === 'restart' ? 'a restart of the app' : 'its usage limit'} was not sent: ${reason}.`,
    )
    entry.failure = reason
    entry.fireAt = null
    entry.dueSince = undefined
    changed()
  }

  // ── What a window asks ───────────────────────────────────────────────────

  /** Schedule every chat whose notice waits on a reset still ahead. */
  function scheduleWaiting(at: number): void {
    for (const entry of pending.values())
      if (
        entry.reason !== 'restart' &&
        entry.inFlight === undefined &&
        entry.fireAt === null &&
        entry.failure === undefined &&
        entry.resetsAt !== null &&
        entry.resetsAt > at
      )
        entry.fireAt = fireTimeFor(entry.resetsAt)
  }

  function update(input: UsageLimitResumeUpdate, options: { handed?: boolean } = {}): UsageLimitResumeState {
    if (input.kind === 'auto') {
      const here = input.enabled && !options.handed
      const said = here !== turnedOnHere
      turnedOnHere = here
      if (autoResume !== input.enabled) {
        autoResume = input.enabled
        // On, it schedules every chat already waiting on a reset still ahead,
        // as it would have had it been on when the limit stopped them. A
        // resume that failed waits for its Retry; one cancelled is
        // scheduled again, which is what turning this on asks for.
        if (autoResume) scheduleWaiting(now())
        // Off, it takes back every resume after a limit that is still only
        // scheduled: the notice stays, with Resume at reset. One under way has
        // gone already, and a restart's does not follow this setting.
        else
          for (const entry of pending.values())
            if (
              entry.reason !== 'restart' &&
              entry.inFlight === undefined &&
              entry.failure === undefined &&
              entry.fireAt !== null
            ) {
              entry.fireAt = null
              entry.dueSince = undefined
            }
        changed()
      } else if (said) changed()
      return state()
    }
    const key = chatKey(input)
    const entry = pending.get(key)
    // Only a notice is the person's to act on, not a resume under way.
    if (!entry || entry.inFlight !== undefined) return state()
    // A restart's has nothing to wait for once cancelled: it goes, notice and all.
    if (entry.reason === 'restart' && input.kind === 'cancel') {
      pending.delete(key)
      changed()
      return state()
    }
    // What the person asks for starts the count of tries again.
    if (input.kind === 'schedule' || input.kind === 'retry') entry.attempts = undefined
    if (input.kind === 'dismiss') pending.delete(key)
    else if (input.kind === 'cancel') {
      entry.fireAt = null
      entry.dueSince = undefined
    } else if (input.kind === 'retry') {
      if (entry.failure === undefined) return state()
      entry.failure = undefined
      entry.attempt = (entry.attempt ?? 0) + 1
      entry.dueSince = undefined
      entry.fireAt = now()
    } else {
      if (entry.resetsAt === null) return state()
      entry.failure = undefined
      entry.fireAt = entry.resetsAt > now() ? fireTimeFor(entry.resetsAt) : now()
    }
    changed()
    return state()
  }

  // ── Life ─────────────────────────────────────────────────────────────────

  async function start(): Promise<void> {
    if (running) return
    running = true
    quietUntil = now() + STARTUP_GRACE_MS
    unsubscribers.push(deps.onLimitHit(onLimitHit), deps.onConversationEvent(onConversationEvent))
    const saved = readSaved(
      await deps.storage.read().catch((error: unknown) => {
        unreadable = true
        log(
          `The usage-limit resumes could not be read, so no change is saved until they can be: ${errorMessage(error)}`,
        )
        return null
      }),
    )
    if (!running) return
    loaded = true
    autoResume = saved.autoResume
    resumed = saved.resumed
    // A hit heard while the file was being read is newer than the file. It was
    // heard before the setting was known: scheduled now if the setting says
    // so, and dropped if the file remembers it as resumed already.
    const at = now()
    const heard = pending.size > 0
    for (const [key, entry] of pending) if (wasResumed(entry, entry.hitAt)) pending.delete(key)
    if (autoResume) scheduleWaiting(at)
    for (const entry of saved.pending) {
      if (pending.has(chatKey(entry))) continue
      // Work that the last stop cut short is said in its chat first, for a
      // minute, with Cancel, before it is sent on.
      if (entry.reason === 'restart' && entry.inFlight === undefined && entry.fireAt !== null)
        entry.fireAt = Math.max(entry.fireAt, at + RESTART_NOTICE_MS)
      pending.set(chatKey(entry), entry)
    }
    if (dropStale(at) || heard) persist()
    const next = state()
    for (const listener of [...listeners]) listener(next)
    arm()
    const interrupted = interruptedBeforeLoad
    interruptedBeforeLoad = []
    noteInterruptedTurns(interrupted)
  }

  return {
    start,
    wake() {
      if (!running) return
      if (timer !== null) clearTimer(timer)
      timer = null
      tick()
    },
    prune() {
      if (pending.size === 0) return
      if (dropStale(now())) changed()
    },
    state() {
      if (dropStale(now())) changed()
      return state()
    },
    update,
    recordRestart,
    noteInterruptedTurns,
    restartResumeDue(chat) {
      const entry = pending.get(chatKey(chat))
      return entry?.reason === 'restart' && (entry.fireAt !== null || leaving.has(chatKey(chat)))
    },
    onChanged(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    flush: () => writing,
    async dispose() {
      running = false
      if (timer !== null) clearTimer(timer)
      timer = null
      for (const unsubscribe of unsubscribers.splice(0)) unsubscribe()
      listeners.clear()
      await writing
    },
  }
}

// ── The file ──────────────────────────────────────────────────────────────

type Saved = { autoResume: boolean; pending: PendingResume[]; resumed: ResumedHit[] }

function readSaved(text: string | null): Saved {
  const empty: Saved = { autoResume: true, pending: [], resumed: [] }
  if (!text) return empty
  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch {
    return empty
  }
  if (!isRecord(parsed) || parsed.version !== FORMAT_VERSION) return empty
  const pendingEntries = Array.isArray(parsed.pending) ? parsed.pending.flatMap(readPending) : []
  const resumedHits = Array.isArray(parsed.resumed) ? parsed.resumed.flatMap(readResumed).slice(-MAX_RESUMED) : []
  return { autoResume: parsed.autoResume !== false, pending: pendingEntries, resumed: resumedHits }
}

function readPending(raw: unknown): PendingResume[] {
  if (!isRecord(raw) || !id(raw.workspaceId) || !id(raw.agentId)) return []
  const restart = raw.reason === 'restart'
  const provider = USAGE_LIMIT_PROVIDERS.includes(raw.provider as UsageLimitProvider)
    ? (raw.provider as UsageLimitProvider)
    : null
  // A usage limit's always has its provider; a restart's has one only when the chat's provider has limits.
  if (!provider && !restart) return []
  if (!time(raw.hitAt) || !time(raw.createdAt)) return []
  const limit: UsageLimitKind = raw.limit === 'session' || raw.limit === 'weekly' ? raw.limit : null
  return [
    {
      workspaceId: raw.workspaceId,
      agentId: raw.agentId,
      ...(restart ? { reason: 'restart' as const } : {}),
      provider,
      limit,
      resetsAt: time(raw.resetsAt) ? raw.resetsAt : null,
      hitAt: raw.hitAt,
      createdAt: raw.createdAt,
      fireAt: time(raw.fireAt) ? raw.fireAt : null,
      ...(time(raw.dueSince) ? { dueSince: raw.dueSince } : {}),
      ...(typeof raw.failure === 'string' && raw.failure ? { failure: failureWords(raw.failure) } : {}),
      ...(count(raw.attempt) ? { attempt: raw.attempt } : {}),
      ...(id(raw.parentAgentId) ? { parentAgentId: raw.parentAgentId } : {}),
      ...(Array.isArray(raw.cliSubagents) && raw.cliSubagents.length
        ? { cliSubagents: unique(raw.cliSubagents.flatMap((name) => subagentName(name) ?? [])) }
        : {}),
      ...(raw.stopped === false ? { stopped: false as const } : {}),
      ...(count(raw.attempts) ? { attempts: raw.attempts } : {}),
      ...(time(raw.inFlight) ? { inFlight: raw.inFlight } : {}),
      ...(time(raw.round) ? { round: raw.round } : {}),
      ...readLater(raw.later),
    },
  ]
}

function readLater(raw: unknown): { later: NonNullable<PendingResume['later']> } | null {
  if (!isRecord(raw) || !USAGE_LIMIT_PROVIDERS.includes(raw.provider as UsageLimitProvider)) return null
  const names = Array.isArray(raw.names) ? unique(raw.names.flatMap((name) => subagentName(name) ?? [])) : []
  return names.length ? { later: { provider: raw.provider as UsageLimitProvider, names } } : null
}

/** Whether a turn's end says that someone stopped it, as the sub-agent lifecycle reads it. */
function turnWasStopped(event: ConversationEvent): boolean {
  if (event.type === 'turn_completed') return event.payload?.interrupted === true
  return event.payload?.reason === 'interrupted' || event.payload?.message === 'interrupted'
}

/** The kind of failure that a failed turn carries (`AgentFailure`), or null when it carries none. */
function failureKindOf(event: ConversationEvent): string | null {
  const failure = event.payload?.failure
  return isRecord(failure) && typeof failure.kind === 'string' ? failure.kind : null
}

/** A sub-agent's name as a resume says it: one line, bounded; null for none. */
function subagentName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  return bounded(oneLine(value), MAX_SUBAGENT_NAME_LENGTH) || null
}

const oneLine = (text: string): string => text.replace(/\s+/gu, ' ').trim()

const bounded = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text

function unique(names: readonly string[]): string[] {
  return [...new Set(names)]
}

/** A refusal in a few words, one line, as the notice shows it. */
function failureWords(message: string | undefined): string {
  const words = oneLine(message ?? '').replace(/\.$/u, '')
  return bounded(words, MAX_FAILURE_LENGTH) || copy.main.usageLimits.resume.theChatRefusedIt
}

function readResumed(raw: unknown): ResumedHit[] {
  if (!isRecord(raw) || !id(raw.workspaceId) || !id(raw.agentId) || !time(raw.hitAt) || !time(raw.at)) return []
  return [{ workspaceId: raw.workspaceId, agentId: raw.agentId, hitAt: raw.hitAt, at: raw.at }]
}

function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= MAX_ID_LENGTH
}

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0
}

/** When a person last wrote to any of these sessions, or 0. */
function lastSentTo(sessions: readonly ConversationSessionSummary[]): number {
  return Math.max(0, ...sessions.map((session) => session.lastUserMessageAt ?? 0))
}

function time(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}
