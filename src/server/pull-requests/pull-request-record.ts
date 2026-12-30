// The pull request record: which pull requests a conversation opened, and what
// state each is in. This is
// the OWNER of that fact — the sidebar mark, the peek's split control and the
// tooltip all read what is written here, through the Studio protocol, and
// nothing else may decide it. It is a server domain: the Studio server builds
// it with its core, in process and out of process alike, and every client
// displays what it answers (owner ruling 2026-10-03).
//
// A CONVERSATION OWNS A PULL REQUEST WHEN ITS AGENT OPENED IT (owner ruling
// 2026-10-04). Two things say so, and nothing else does:
//
// - its agent ran a create command or tool, and the call's output named the
//   pull request (`src/shared/git/pull-request-opened.ts`, the one reader of
//   that, for chats and terminal agents alike);
// - its agent called the Studio gateway's `pull_request.link` with the URL,
//   which is how an agent says so for a forge or a way of opening one the
//   reader does not know.
//
// The conversation (a workspace and one agent in it) is stamped on the entry
// at that moment, and the first conversation to claim a pull request keeps it.
// A branch is never asked who owns anything. The rule this replaces looked up
// every branch a conversation worked on and wore whatever pull requests were
// there, so a chat started in a checkout that happened to be on someone
// else's branch wore that branch's merged pull requests, and two agents on one
// branch both wore its pull request.
//
// STATE COMES ONLY FROM THE HOST, AND ONLY FOR GITHUB. A pull request's state
// is read by its URL (`gh pr view`, `github/branch-pull-request.ts`): once when
// it is recorded, on the watch below, and when a client asks. A pull request on
// another forge is recorded with `forge` set and is shown as opened; nothing
// is guessed about it. There is no ancestry inference anywhere in this file,
// because a squash merge or a rebase would make it lie for ever.
//
// WHAT MAY BE WRITTEN DOWN. Only a SETTLED read. "I could not ask" changes
// nothing at all — a mark must never blink out because a laptop was offline
// for one probe, or because a server has no `gh`.
//
// THE WATCH IS BOUNDED (decision 9's schedule, not its scope). Only a GitHub
// pull request still open, and opened inside `PR_WATCH_BOOT_SCAN_MAX_AGE_MS` —
// a 30-day window — holds a timer.
//
// ONE QUESTION PER SWEEP. The watch's timers fall into step (the poller's
// sweeps), and a sweep asks GitHub one batched GraphQL question about every
// pull request due in it: a fingerprint of each
// (`github/pull-request-fingerprint.ts`), up to twenty per call. The
// fingerprint holds every field the plain state read asks for, so it IS that
// read for a pull request nobody watches. A watched one is read in full only
// when its fingerprint moved, when its last full read left line comments
// unread, or every {@link WATCH_FULL_REREAD_MS} regardless; otherwise its last
// full read is evaluated again as of now, which costs nothing and keeps the
// watch's time-based news ("no check reported") on time. A window's return and
// a hover's stale readings go through the same sweep. With no fingerprint
// reader (a test's injected reads), every read is a full one, as it was.
//
// THE QUOTA. Every answer that says how much API quota is left feeds one
// tracker per host (`github/github-quota.ts`): the fingerprint's `rateLimit`,
// and the `x-ratelimit-*` headers of the conditional REST reads of which
// checks a base branch requires (`github/github-conditional.ts`, kept per
// repository and base with their ETags, so a branch that has not moved costs
// no quota). Down to a tenth of a quota, the watch pauses on that host until
// it resets, leaving the rest for the agents. A refused read holds the host
// the same way (RATE_LIMIT_FALLBACK_HOLD_MS).
//
// AN AGENT CAN ASK FOR MORE (`pull_request.watch`). A pull request its
// conversation's agent asked Studio to babysit holds a timer however old it
// is, keeps the two-minute pace with no window in front, and is read with
// everything the agent may need to hear about (`readPullRequestWatch`: its
// checks, reviews, comments and merge state) in the same one probe. What is
// news is decided by `pull-request-watch.ts`, and the news is handed to
// `onWatchNews` to be said in the chat. The watch is stored with the pull
// request, so it outlives a restart, and ends when the pull request merges or
// closes, or when it is stopped.
//
// AN EXTENSION CAN HOLD ONE TOO (`follow`, `getPullRequestService(host).watch`).
// A chat owns a pull request because its agent opened it; an extension owns
// none, and is not stamped on an entry as if it were a chat. It HOLDS one:
// for as long as it holds it, the pull request is read on the same watch as
// every other (one sweep, the same quota), however old it is, and every
// reading that moves is told to the hold's own listener. A pull request
// no chat opened is kept for the holds alone: in memory, never written to the
// table and never shown on a chat or a workspace, and no longer read once
// nothing holds it. A chat that later says it opened one claims it as it would
// any other. Holds are for this run: the extension's listener dies with its
// worker, and so does its hold. An extension does not keep the pace an agent
// waiting on its pull request keeps: it is read every two minutes while a
// window is in front and less often while none is, as the sidebar's are.
//
// AN EXTENSION IS LIMITED, so that it cannot crowd out the chats' reads. It
// may hold so many pull requests (MAX_HOLDS_PER_HOLDER), its reads of GitHub
// keep a budget and a short queue and take one read slot at most, a pull
// request that could not be read is not asked for again for a while
// (UNREADABLE_HOLD_MS), and the pull requests that no chat opened are not
// counted against the chats' allowance. When an extension's worker ends, the
// host calls the stop of each watch that it holds, and it lets go of
// everything that an extension holds when the extension is switched off or
// no longer approved (`releaseHolder`).
//
// A ROW PER PULL REQUEST. The record is the `pull_requests` table of the
// server's database (`record-table.ts`), a row per pull request with its watch
// and the news its chat was not told yet, written as it changes: only the rows
// that changed.

import { randomUUID } from 'node:crypto'

import { copy } from '../../shared/copy'
import { classifyPullRequestUrl } from '../../shared/git/pr-url'
import {
  canonicalPullRequestUrlOf,
  pullRequestRepository,
  type BranchPullRequest,
  type PullRequestState,
} from '../../shared/git/pull-request'
import { isRecord } from '../../shared/records'
import { createPullRequestUntoldWakes, parsePullRequestWake, type PullRequestWakeMessage } from './pull-request-untold'
import type { StudioDatabase } from '../db/database'
import { createRecordTable, type RecordRow } from '../db/record-table'
import {
  readPullRequestState as readPullRequestStateDefault,
  readRateLimitReset as readRateLimitResetDefault,
} from '../../main/github/branch-pull-request'
import { createRequiredChecksReader } from '../../main/github/github-conditional'
import { createGitHubQuota } from '../../main/github/github-quota'
import {
  planFingerprintBatches,
  readPullRequestFingerprints as readPullRequestFingerprintsDefault,
  type PullRequestFingerprint,
} from '../../main/github/pull-request-fingerprint'
import { readPullRequestWatch as readPullRequestWatchDefault } from '../../main/github/pull-request-watch-read'
import {
  createPullRequestWatchPoller,
  PR_WATCH_BOOT_SCAN_MAX_AGE_MS,
  type WatchPollerFocus,
  type WatchPollerTimers,
} from '../../main/github/pull-request-watch-poller'
import { sameCheckCounts, type PullRequestCheckCounts } from '../../main/github/pull-request-check-counts'
import {
  evaluatePullRequestWatch,
  notePullRequestWatchReadFailed,
  parsePullRequestWatchState,
  resumePullRequestWatch,
  startPullRequestWatch,
  type PullRequestWake,
  type PullRequestWatchState,
} from './pull-request-watch'

/**
 * How long every read is skipped once `gh` turned out not to be installed. A
 * server on a machine with no `gh` (a fresh remote box) shows its pull
 * requests as last read, and says nothing about it; this keeps it from
 * spawning a doomed process for every pull request to learn that again.
 */
export const GH_MISSING_HOLD_MS = 5 * 60_000

/** How long an unsettled read holds before the same pull request is asked about again. */
export const READ_RETRY_AFTER_FAILURE_MS = 10_000

/**
 * A rate limit holds every read on that host, not just the one refused: each
 * other pull request's read would be refused the same way, and calls made
 * while a secondary limit holds can lengthen it. The hold lasts until the
 * spent quota resets (`readRateLimitReset`), within these bounds, or for the
 * fallback when the reset cannot be read or no quota is spent (a secondary
 * limit, which says no reset).
 */
export const RATE_LIMIT_FALLBACK_HOLD_MS = 5 * 60_000
export const RATE_LIMIT_MIN_HOLD_MS = 30_000
export const RATE_LIMIT_MAX_HOLD_MS = 65 * 60_000

/**
 * How old a state reading may be before a refresh re-reads it.
 * Coalesced by the per-URL in-flight map, so a burst of refreshes buys one
 * `gh` call per pull request.
 */
export const HOVER_REFRESH_STALE_MS = 60_000

/** A watched pull request is read in full at least this often, its fingerprint unmoved or not. */
export const WATCH_FULL_REREAD_MS = 30 * 60_000

/**
 * A pull request read this recently is left out of a sweep. A window coming
 * back asks twice, a moment apart (the poller's return and the domain's
 * outstanding refresh), and the second would learn nothing.
 */
export const SWEEP_FRESH_MS = 15_000

/** How old an OPEN pull request may be and still hold a watch timer — see the header. */
export const WATCH_MAX_AGE_MS = PR_WATCH_BOOT_SCAN_MAX_AGE_MS

/**
 * How many `gh` reads may be in flight at once. Each is a subprocess — plus,
 * on a GUI-launched macOS app whose `gh` is not on the inherited PATH, a whole
 * `$SHELL -ilc` login shell.
 */
export const MAX_CONCURRENT_GITHUB_READS = 3

/** The most pull requests on the record; the longest-opened go first. */
export const MAX_PULL_REQUESTS = 5_000

/**
 * The most pull requests the record keeps that no chat opened, for an
 * extension's holds and reads; the oldest one nothing holds goes first.
 */
export const MAX_UNOWNED_PULL_REQUESTS = 200

/** The most different pull requests that one extension may hold at once. */
export const MAX_HOLDS_PER_HOLDER = 50

/** The most holds that one extension may have at once, each watch of the same pull request counted. */
export const MAX_HOLD_COUNT_PER_HOLDER = 2 * MAX_HOLDS_PER_HOLDER

/** The reads of GitHub that one extension's `get` may cause in each {@link EXTENSION_READ_WINDOW_MS}. */
export const EXTENSION_READS_PER_WINDOW = 30
export const EXTENSION_READ_WINDOW_MS = 10 * 60_000

/** How many of one extension's reads may wait for GitHub at once. */
export const MAX_QUEUED_EXTENSION_READS = 5

/**
 * How many of the {@link MAX_CONCURRENT_GITHUB_READS} read slots extensions'
 * reads may take at once, so that the chats' own reads keep the rest.
 */
export const MAX_CONCURRENT_EXTENSION_READS = 1

/** How long a pull request that no chat opened, and that could not be read, is not asked for again. */
export const UNREADABLE_HOLD_MS = 10 * 60_000

/** The most conversations whose own checkout is remembered; the least recently active go first. */
export const MAX_CONVERSATIONS = 2_000

/** A conversation: a workspace and one agent in it. */
export type PullRequestConversationKey = { workspaceId: string; agentId: string }

/** A checkout and the branch it is on. */
export type PullRequestCheckout = { gitRoot: string; branch: string }

/** Some conversations' lists changed: the readers it reaches, which is how a client knows what to ask again. */
export type PullRequestRecordChange = {
  workspaceIds: string[]
  conversations: PullRequestConversationKey[]
}

export type PullRequestRecordOptions = {
  /** The server's database: the record is its `pull_requests` table. */
  database: StudioDatabase
  /** The GitHub reads, injected so tests never spawn `gh`. */
  reads?: {
    readPullRequestState?: typeof readPullRequestStateDefault
    readPullRequestWatch?: typeof readPullRequestWatchDefault
    readRateLimitReset?: typeof readRateLimitResetDefault
    /**
     * The batched fingerprint. Absent while other reads are given, every read
     * is a full one: the injected reads stand for GitHub, and a real query
     * beside them would spawn `gh`.
     */
    readPullRequestFingerprints?: typeof readPullRequestFingerprintsDefault
  }
  /** A list changed; see `PullRequestRecordChange`. */
  onRecordChanged?: (change: PullRequestRecordChange) => void
  /** A watched pull request has news for the conversation watching it, or its watch stopped on its own. */
  onWatchNews?: (news: PullRequestWatchNewsEvent) => void
  /** Read what is stored at start rather than on first use. */
  loadStoredOnStart?: boolean
  now?: () => number
  timers?: WatchPollerTimers
  /** Whether an app window has focus: the watch slows while none does. Absent, it never slows. */
  focus?: WatchPollerFocus
  random?: () => number
  logWarning?: (message: string, error: unknown) => void
  /**
   * What this machine lacks for a watch's read that failed, in words (`gh`
   * not installed, or not signed in, here); null when it lacks neither. A
   * watch held for it waits and says so, and the read is not counted toward
   * the failed-read stop. Absent, every failure counts.
   */
  ghLacking?: (reason: PullRequestReadFailureReason) => Promise<string | null>
  /** Smaller limits than the defaults, for a test that fills them. */
  limits?: { pullRequests?: number; unowned?: number }
}

type PullRequestReadFailureReason = Parameters<typeof notePullRequestWatchReadFailed>[1]

/** What the wakes ask of the news the record keeps for chats that have not been told it. */
export type PullRequestUntoldSource = {
  /** Chats with news to be told, once the record has been read. */
  chats(): Promise<PullRequestConversationKey[]>
  /**
   * The chat's next message, its command id stamped on what it carries and
   * written before this answers, so a send repeated after a restart goes
   * under the same id. Null when it has been told everything.
   */
  next(conversation: PullRequestConversationKey): Promise<PullRequestWakeMessage | null>
  /** The chat answered the message sent under `commandId`. */
  told(conversation: PullRequestConversationKey, commandId: string): void
  /** The chat is gone, and its news with it. */
  forget(conversation: PullRequestConversationKey): void
}

/** A watch's news, for the conversation whose agent asked for it. */
export type PullRequestWatchNewsEvent = { conversation: PullRequestConversationKey; wake: PullRequestWake }

/** What asking for a watch came to. */
export type WatchOutcome =
  | { ok: true; pullRequest: BranchPullRequest; alreadyWatching: boolean }
  | {
      ok: false
      code: 'not_a_pull_request' | 'opened_by_another_conversation' | 'not_github' | 'not_open'
      message: string
    }

/** A pull request as the record last read it, and how its checks stood then (null until a read carried them). */
export type PullRequestReading = { entry: BranchPullRequest; checks: PullRequestCheckCounts | null }

/** Why the record cannot read or hold a pull request by its URL. */
export type PullRequestTargetRefusal = {
  ok: false
  code: 'not_a_pull_request' | 'not_github'
  message: string
}

/** Why the record would not take one more hold or read for an extension: one of its limits is reached. */
export type PullRequestLimitRefusal = { ok: false; code: 'limit_reached'; message: string }

/** What holding a pull request came to: the hold, and how to let it go. */
export type PullRequestFollowOutcome =
  { ok: true; url: string; release(): void } | PullRequestTargetRefusal | PullRequestLimitRefusal

/** What reading a pull request by its URL came to. */
export type PullRequestReadOutcome =
  | { ok: true; reading: PullRequestReading }
  | PullRequestTargetRefusal
  | PullRequestLimitRefusal
  | { ok: false; code: 'unreadable'; message: string }

/** One hold on a pull request: who holds it, and who hears its readings. */
type PullRequestHold = { holder: string; listener?: (reading: PullRequestReading) => void }

/** What recording an opened pull request came to. */
export type NoteOpenedOutcome =
  | { ok: true; pullRequest: BranchPullRequest; recorded: boolean }
  | { ok: false; code: 'not_a_pull_request' | 'opened_by_another_conversation'; message: string }

/**
 * A chat's pull request, as it goes with the chat to another machine: its last
 * reading, the watch on it, and the news of it that the chat was not told yet.
 */
export type MovedPullRequest = {
  entry: BranchPullRequest
  watch: PullRequestWatchState | null
  untold: PullRequestWake[]
}

export type PullRequestRecord = {
  /**
   * This conversation's agent opened this pull request. Recorded under the
   * conversation unless another one claimed it first; `recorded` is false when
   * it was already this conversation's. A GitHub pull request's state is read
   * at once.
   */
  noteOpened(key: PullRequestConversationKey, input: { url: string; title?: string }): Promise<NoteOpenedOutcome>
  /**
   * What a conversation wears: the pull requests it opened, newest first, the
   * ones from its own checkout's branch stamped `onSessionBranch`.
   * Synchronous; the stored entries are never mutated.
   */
  forConversation(key: PullRequestConversationKey): BranchPullRequest[]
  /**
   * What a sidebar row wears: every pull request any conversation in the
   * workspace opened. Nothing is filtered by state: a merged pull request
   * stays on its row as merged.
   */
  forWorkspace(workspaceId: string): BranchPullRequest[]
  /**
   * The checkout the conversation is in now, which decides `onSessionBranch`.
   * Git only; never a lookup.
   */
  noteCheckout(key: PullRequestConversationKey, checkout: PullRequestCheckout): void
  /** The conversation's own checkout, as last noted. */
  homeOf(key: PullRequestConversationKey): PullRequestCheckout | null
  /** Re-read one pull request's state by URL. Unsettled leaves the last reading standing. */
  refresh(url: string): Promise<void>
  /** Re-read a conversation's stale readings. Returns whether there was anything to ask about. */
  refreshConversation(key: PullRequestConversationKey): boolean
  /** The same, for every pull request opened in a workspace. */
  refreshWorkspace(workspaceId: string): boolean
  /** Every stale open pull request on the record, re-read: what a window coming back to the front asks. */
  refreshOutstanding(): void
  /** The conversations that noted a checkout or opened a pull request at or after `since`, most recent first. */
  conversationsActiveSince(since: number): PullRequestConversationKey[]
  /** Resolves once what was stored has been read: a list asked for before then would be empty. */
  whenLoaded(): Promise<void>
  /**
   * Have Studio babysit this pull request for the conversation: it is linked
   * as the conversation's first if it is not yet (refused when another
   * conversation opened it), and read on the watch until it lands or the watch
   * is stopped. Only a GitHub pull request that is still open is watched.
   */
  watch(key: PullRequestConversationKey, input: { url: string }): Promise<WatchOutcome>
  /** Stop watching it for the conversation. False when it was not watched, or is not the conversation's. */
  unwatch(key: PullRequestConversationKey, url: string): boolean
  /** Every watch on the record: the conversation that asked, and the pull request. */
  watches(): Array<{ conversation: PullRequestConversationKey; url: string }>
  /** What the conversation has here, to go with it to another machine. */
  pack(key: PullRequestConversationKey): Promise<MovedPullRequest[]>
  /**
   * Take in the pull requests of a conversation that came from another
   * machine. A watch goes on from what the chat was last told. One that
   * another conversation here has stays with it, unless `left` says that this
   * one went away. Answers those, which the conversation does not get.
   */
  receive(
    key: PullRequestConversationKey,
    moved: readonly MovedPullRequest[],
    left: (owner: PullRequestConversationKey) => Promise<boolean>,
  ): Promise<BranchPullRequest[]>
  /** URLs holding a live watch timer. Introspection for diagnostics and tests. */
  watchedUrls(): string[]
  /**
   * Hold a GitHub pull request on the watch for `holder`, who is not a chat
   * (an extension, by its id): read with every other while open, whatever its
   * age, until every hold on it is let go. One no chat opened is kept for the
   * holds alone, in memory. See the header.
   */
  follow(url: string, holder: string, listener?: (reading: PullRequestReading) => void): PullRequestFollowOutcome
  /**
   * A GitHub pull request's reading by URL: what the record holds, read now
   * when it never was, or when it is open, stale and on no watch. A pull
   * request no chat opened is read once and kept a while, unwatched. A read
   * for a `reader` (an extension, by its id) is held to that reader's budget
   * and queue.
   */
  read(url: string, reader?: string): Promise<PullRequestReadOutcome>
  /**
   * Let go of every hold that `holder` has, and drop its listeners. The host
   * calls it when the holder is switched off or no longer approved, without
   * asking the holder's permissions again.
   */
  releaseHolder(holder: string): void
  /**
   * The news its watches found that a chat has not been told
   * (`pull-request-untold.ts`), kept on the record in the same write as the
   * watch state that saw it.
   */
  untoldWakes: PullRequestUntoldSource
  /** Settle every load, write and read in flight. The tests' synchronisation point, and the quit's. */
  flush(): Promise<void>
  dispose(): void
}

type Home = { checkout: PullRequestCheckout; at: number }

export function createPullRequestRecord(options: PullRequestRecordOptions): PullRequestRecord {
  const now = options.now ?? (() => Date.now())
  const readState = options.reads?.readPullRequestState ?? readPullRequestStateDefault
  const readWatch = options.reads?.readPullRequestWatch ?? readPullRequestWatchDefault
  const readRateLimitReset = options.reads?.readRateLimitReset ?? readRateLimitResetDefault
  const readFingerprints = options.reads
    ? (options.reads.readPullRequestFingerprints ?? null)
    : readPullRequestFingerprintsDefault
  const maxPullRequests = options.limits?.pullRequests ?? MAX_PULL_REQUESTS
  const maxUnowned = options.limits?.unowned ?? MAX_UNOWNED_PULL_REQUESTS
  const timers: WatchPollerTimers = options.timers ?? {
    setTimeout: (handler, ms) => {
      const handle = setTimeout(handler, ms)
      handle.unref?.()
      return handle
    },
    clearTimeout: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
  }
  const warn =
    options.logWarning ?? ((message: string, error: unknown) => console.warn(`[pull-request-record] ${message}`, error))

  /** Every pull request on the record, by canonical URL. */
  const entries = new Map<string, BranchPullRequest>()
  /** URL → what its watching agent has been told, for the pull requests an agent asked to have watched. */
  const watches = new Map<string, PullRequestWatchState>()
  // What each ended watch last told its chat, so watching the same pull
  // request again does not tell it the same checks or conflict a second time.
  // Held for this run only: after a restart a new watch starts from nothing.
  const endedWatches = new Map<string, PullRequestWatchState>()
  // URL → when its watch first read the head without any check, while it
  // waits for one (`checksAwaitedSince`). Kept through an ended watch, so one
  // begun again carries on the wait. Held for this run only, so the stored
  // watch is unchanged: after a restart the wait starts at the next push, and
  // a head already told it had no checks is never told again.
  const checksAwaited = new Map<string, number>()
  /** Conversation → the URLs it opened. */
  const byConversation = new Map<string, Set<string>>()
  /** Workspace → every URL opened in it, by any conversation, and by a capture that named no agent. */
  const byWorkspace = new Map<string, Set<string>>()
  /** Conversation → its own checkout, as last noted. In order of last activity: the first key is the oldest. */
  const homes = new Map<string, Home>()
  /** Conversation → when it last opened a pull request. */
  const openedAt = new Map<string, number>()
  /** Per-URL hold on a state read, so an unsettled one is not re-spawned on every focus. */
  const refreshHolds = new Map<string, { at: number; settled: boolean }>()
  const refreshesInFlight = new Map<string, Promise<void>>()
  /** A watch's first read, waiting on a state read already out; settled by `flush`. */
  const firstReads = new Set<Promise<void>>()
  let ghMissingUntil = 0
  /** Per host: how much quota is left, and until when every read on it waits; see the header. */
  const quota = createGitHubQuota({ now })
  /** Which checks a base branch requires, per repository and base, read conditionally (`readPullRequestWatch`). */
  const requiredChecks = createRequiredChecksReader({ now, onQuota: (host, reading) => quota.note(host, reading) })
  /** URL → the fingerprint its last full read was taken against. */
  const fingerprints = new Map<string, string>()
  /** URL → its watch's last full read, and when it was taken; evaluated again while the fingerprint holds. */
  const lastWatchReads = new Map<string, { read: SettledWatchRead; at: number }>()
  /** URLs whose last full read left line comments unread: the next sweep reads them in full again. */
  const inlineOutstanding = new Set<string>()
  /** Sweeps in flight; settled by `flush`. */
  const sweepsInFlight = new Set<Promise<void>>()
  /** URL → how its head's checks stood at its last read that carried them. */
  const checkCounts = new Map<string, PullRequestCheckCounts>()
  /** URL → its holds (`follow`), each by its token, with who holds it and who hears it. */
  const holds = new Map<string, Map<number, PullRequestHold>>()
  /** Holder → its holds, each token with the URL that it holds, the ones still waiting for the stored rows included. */
  const holderTokens = new Map<string, Map<number, string>>()
  let nextHoldToken = 1
  /** Holds admitted before the stored rows were read, each with room kept for a pull request that no chat opened. */
  let reservedUnowned = 0
  /** Whether the stored rows have been read. */
  let loaded = false
  /** URL → until when a pull request that no chat opened and that could not be read is not asked for again. */
  const unreadableUntil = new Map<string, number>()
  const unreadableTimers = new Set<unknown>()
  /** Reader → when it asked GitHub for a read, in the budget's window. */
  const readBudgets = new Map<string, number[]>()
  /** Reader → its reads waiting for, or being answered by, GitHub. */
  const queuedReads = new Map<string, number>()
  /** URLs on the record that no chat opened, kept for holds and reads alone; oldest first. */
  const unowned = new Set<string>()
  /** Review id → its line comments, read once per run for every watched pull request (`readPullRequestWatch`). */
  const inlineCache = new Map<string, string>()
  /** Host → its reset lookup in flight; settled by `flush`. */
  const rateLimitLookups = new Map<string, Promise<void>>()
  let load: Promise<void> | null = null
  let writes: Promise<unknown> = Promise.resolve()
  const table = createRecordTable(options.database, 'pull_requests', (message) => warn(message, null))
  // Whether the last write was committed: a wake's id must be stored before its send.
  let lastWriteOk = true
  // What chats have not been told, stored on the rows (pull-request-untold.ts).
  const untold = createPullRequestUntoldWakes()
  let dirty = false
  let disposed = false
  // The rows could not be read: nothing is written this run, or the next
  // change would replace every stored pull request with what this run knows.
  let unreadable = false

  // Every `gh` read passes through here. See MAX_CONCURRENT_GITHUB_READS.
  const readSlots = createLane(MAX_CONCURRENT_GITHUB_READS)
  // Extensions' reads have a lane of their own through the slots, so that the
  // chats' reads keep the rest and an extension cannot pause the agents'
  // watches. A budget and a bounded queue limit each extension as well.
  const extensionLane = createLane(MAX_CONCURRENT_EXTENSION_READS)

  function mayAsk(url: string): boolean {
    if (disposed || now() < ghMissingUntil) return false
    return quota.pausedUntil(hostOf(url)) === null
  }

  // The first refusal starts the fallback hold at once, so the reads already
  // queued behind it do not each spend a call learning the same; the reset
  // lookup then moves it to when the quota is actually back.
  function noteRateLimited(url: string): void {
    const host = hostOf(url)
    if (quota.pausedUntil(host) !== null) return
    quota.hold(host, now() + RATE_LIMIT_FALLBACK_HOLD_MS)
    if (rateLimitLookups.has(host)) return
    const lookup = readRateLimitReset(host)
      .then((resetAt) => {
        if (disposed || resetAt === null) return
        const hold = Math.min(Math.max(resetAt - now(), RATE_LIMIT_MIN_HOLD_MS), RATE_LIMIT_MAX_HOLD_MS)
        quota.hold(host, now() + hold)
      })
      .catch((error) =>
        // not-copy: A warning that goes only to the server's log, so no person reads it.
        warn('could not read when the rate limit resets', error),
      )
      .finally(() => rateLimitLookups.delete(host))
    rateLimitLookups.set(host, lookup)
  }

  // Every GitHub pull request still OPEN is watched, each stopping on its own
  // when it lands, so a menu never shows a stale open one.
  const watch = createPullRequestWatchPoller({
    isWatchable: (url) => {
      const entry = entries.get(url)
      return entry ? isWatchable(entry) : false
    },
    probe: (url) => refresh(url),
    probeMany: (urls) => sweep(urls),
    keepsPace: (url) => watches.has(url),
    timers,
    ...(options.focus ? { focus: options.focus } : {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.random ? { random: options.random } : {}),
  })
  watch.begin()

  function isWatchable(entry: BranchPullRequest): boolean {
    if (entry.forge || entry.state !== 'open') return false
    // An agent is waiting on this one, or an extension holds it: its age is no
    // reason to stop reading it.
    if (unreadableNow(entry.url)) return false
    if (watches.has(entry.url) || holds.has(entry.url)) return true
    // One no chat opened is read only while something holds it.
    if (unowned.has(entry.url)) return false
    // An old capture recorded no moment of opening; its first read says when.
    if (!(entry.openedAt > 0)) return true
    return now() - entry.openedAt <= WATCH_MAX_AGE_MS
  }

  // ── The index ─────────────────────────────────────────────────────────────

  function put(entry: BranchPullRequest): void {
    const previous = entries.get(entry.url)
    if (previous) unindex(previous)
    entries.set(entry.url, entry)
    if (entry.openedByWorkspaceId) {
      addTo(byWorkspace, entry.openedByWorkspaceId, entry.url)
      if (entry.openedByAgentId) {
        addTo(byConversation, conversationId(ownerOf(entry)!), entry.url)
      }
    }
  }

  function unindex(entry: BranchPullRequest): void {
    if (entry.openedByWorkspaceId) byWorkspace.get(entry.openedByWorkspaceId)?.delete(entry.url)
    const owner = ownerOf(entry)
    if (owner) byConversation.get(conversationId(owner))?.delete(entry.url)
  }

  /**
   * At most `MAX_PULL_REQUESTS` that chats opened; the ones opened longest ago
   * go first. The pull requests that no chat opened are not counted here.
   * They have limits of their own, so an extension's holds can never push a
   * chat's pull request out of the table. A chat's pull request that an
   * extension holds when its turn to go comes is no longer the chat's: it
   * leaves the table and is kept in memory for the hold alone.
   */
  function trim(): void {
    const owned = [...entries.values()].filter((entry) => !unowned.has(entry.url))
    if (owned.length <= maxPullRequests) return
    const oldest = owned.sort((a, b) => a.openedAt - b.openedAt)
    for (const entry of oldest.slice(0, owned.length - maxPullRequests)) {
      if (holds.has(entry.url)) disown(entry)
      else drop(entry)
    }
  }

  /**
   * A chat's pull request that only an extension's hold keeps now: no chat's,
   * and out of the table. `trim` passes only held ones here, since it drops the
   * rest. It joins the pull requests that no chat opened under their cap, so
   * the oldest of those that nothing holds makes room for it.
   */
  function disown(entry: BranchPullRequest): void {
    untold.drop(entry.url)
    watches.delete(entry.url)
    endedWatches.delete(entry.url)
    const { openedByWorkspaceId: _workspace, openedByAgentId: _agent, ...unclaimed } = entry
    put(unclaimed)
    unowned.add(entry.url)
    if (!isWatchable(unclaimed)) watch.disarm(entry.url)
    keepUnownedUnder(maxUnowned)
  }

  /**
   * Drop the oldest pull requests that no chat opened and that nothing holds
   * while there are more than `limit`. Held ones stay, since the holds keep
   * limits of their own.
   */
  function keepUnownedUnder(limit: number): void {
    for (const url of [...unowned]) {
      if (unowned.size <= limit) return
      if (holds.has(url)) continue
      const old = entries.get(url)
      if (old) drop(old)
      else unowned.delete(url)
    }
  }

  /**
   * Whether one more pull request that no chat opened can be kept for a hold.
   * One that nothing holds can always make room, so only the held ones, and
   * the holds still waiting for the stored rows, count.
   */
  function roomForUnowned(): boolean {
    let held = 0
    for (const url of unowned) if (holds.has(url)) held += 1
    return held + reservedUnowned < maxUnowned
  }

  function drop(entry: BranchPullRequest): void {
    unindex(entry)
    entries.delete(entry.url)
    untold.drop(entry.url)
    watches.delete(entry.url)
    endedWatches.delete(entry.url)
    checkCounts.delete(entry.url)
    unowned.delete(entry.url)
    refreshHolds.delete(entry.url)
    unreadableUntil.delete(entry.url)
    watch.disarm(entry.url)
  }

  // ── Pull requests no chat opened ──────────────────────────────────────────

  /** The GitHub pull request a URL names, or why the record cannot read it. */
  function githubTarget(
    url: unknown,
  ): { ok: true; url: string; number: number; repoKey: string; repoName: string } | PullRequestTargetRefusal {
    const classified = typeof url === 'string' ? classifyPullRequestUrl(url) : null
    const repository = classified ? pullRequestRepository(classified.url) : null
    if (!classified || !repository)
      return {
        ok: false,
        code: 'not_a_pull_request',
        message: copy.server.pullRequests.notAPullRequest,
      }
    if (classified.forge !== 'github')
      return {
        ok: false,
        code: 'not_github',
        message: copy.server.pullRequests.notGitHub,
      }
    return { ok: true, url: classified.url, number: classified.number, ...repository }
  }

  /**
   * The entry for a pull request no chat opened yet: unread, kept in memory
   * for holds and reads. The oldest that nothing holds makes room for it; with
   * every one held, there is no room, and the answer is null.
   */
  function addUnowned(target: {
    url: string
    number: number
    repoKey: string
    repoName: string
  }): BranchPullRequest | null {
    keepUnownedUnder(maxUnowned - 1)
    if (unowned.size >= maxUnowned) return null
    const entry: BranchPullRequest = {
      url: target.url,
      repoKey: target.repoKey,
      repoName: target.repoName,
      number: target.number,
      title: '',
      state: 'open',
      isDraft: false,
      openedAt: 0,
      stateAt: 0,
    }
    put(entry)
    unowned.add(entry.url)
    return entry
  }

  function limitReached(message: string): PullRequestLimitRefusal {
    return { ok: false, code: 'limit_reached', message }
  }

  /** Let go of one hold. Nothing happens for a hold that was already let go. */
  function letGo(holder: string, token: number): void {
    const mine = holderTokens.get(holder)
    const url = mine?.get(token)
    if (!mine || url === undefined) return
    mine.delete(token)
    if (mine.size === 0) holderTokens.delete(holder)
    const onUrl = holds.get(url)
    if (!onUrl) return
    onUrl.delete(token)
    if (onUrl.size > 0) return
    holds.delete(url)
    const entry = entries.get(url)
    if (entry && !isWatchable(entry)) watch.disarm(url)
    if (unowned.has(url)) keepUnownedUnder(maxUnowned)
  }

  function releaseHolder(holder: string): void {
    for (const token of [...(holderTokens.get(holder)?.keys() ?? [])]) letGo(holder, token)
  }

  function follow(
    url: string,
    holder: string,
    listener?: (reading: PullRequestReading) => void,
  ): PullRequestFollowOutcome {
    const target = githubTarget(url)
    if (!target.ok) return target
    // Everything that can refuse a hold is decided here, before the answer,
    // so a watch never answers an unsubscriber for a hold that is not taken.
    // The count includes holds still waiting for the stored rows, so a loop
    // of watches is refused before it costs anything.
    const mine = holderTokens.get(holder) ?? new Map<number, string>()
    const held = new Set(mine.values())
    if (mine.size >= MAX_HOLD_COUNT_PER_HOLDER || (!held.has(target.url) && held.size >= MAX_HOLDS_PER_HOLDER))
      return limitReached(copy.server.pullRequests.tooManyHolds(MAX_HOLDS_PER_HOLDER))
    // Before the stored rows are read, the URL may be a chat's stored pull
    // request or no one's. Room is kept for it as if it were no one's, and its
    // first read is paid for as if it were unread, so the answer given now
    // holds either way. What it did not need is given back once they are read.
    const known = loaded ? entries.get(target.url) : undefined
    if (!known && !roomForUnowned()) return limitReached(copy.server.pullRequests.recordFull)
    // A hold's first read is paid from the same budget as `get`: the limit on
    // holds at once cannot bound a watch let go and taken again. A pull request
    // that is held already has its first read under way, so another hold on it
    // pays nothing.
    const unread =
      (!known || known.stateAt === 0) && !held.has(target.url) && !holds.has(target.url) && !unreadableNow(target.url)
    const paidAt = unread ? spendRead(holder) : null
    if (unread && paidAt === null) return limitReached(copy.server.pullRequests.readBudgetSpent)
    const token = nextHoldToken++
    mine.set(token, target.url)
    holderTokens.set(holder, mine)
    const hold = { holder, token, target, listener, paidAt }
    if (loaded) place(hold)
    else {
      // The stored rows are read first: an entry made before them would hide
      // a chat's stored one.
      reservedUnowned += 1
      void whenLoaded().then(() => {
        reservedUnowned -= 1
        place(hold)
      })
    }
    return { ok: true, url: target.url, release: () => letGo(holder, token) }
  }

  /** Take a hold that `follow` admitted. */
  function place(hold: {
    holder: string
    token: number
    target: { url: string; number: number; repoKey: string; repoName: string }
    listener: ((reading: PullRequestReading) => void) | undefined
    paidAt: number | null
  }): void {
    const { holder, token, target, listener, paidAt } = hold
    if (disposed || holderTokens.get(holder)?.get(token) !== target.url) {
      // Let go before it was taken: nothing was read for it.
      if (paidAt !== null) refundRead(holder, paidAt)
      return
    }
    const existing = entries.get(target.url)
    // A stored reading answered it, or another hold's first read is under way:
    // the read paid for is given back.
    const paid = paidAt !== null && !(existing && existing.stateAt > 0) && !holds.has(target.url)
    if (paidAt !== null && !paid) refundRead(holder, paidAt)
    // `follow` kept room for it, so there is room.
    const entry = existing ?? addUnowned(target)
    if (!entry) {
      if (paid) refundRead(holder, paidAt!)
      letGo(holder, token)
      // not-copy: A warning that goes only to the server's log, so no person reads it.
      warn('a pull request hold found no room that was kept for it', new Error(target.url))
      return
    }
    const onUrl = holds.get(entry.url) ?? new Map<number, PullRequestHold>()
    onUrl.set(token, { holder, ...(listener ? { listener } : {}) })
    holds.set(entry.url, onUrl)
    if (listener && entry.stateAt > 0) tellHold(listener, readingOf(entry.url)!)
    if (!isWatchable(entry)) {
      if (paid) refundRead(holder, paidAt!)
      return
    }
    watch.arm(entry.url)
    if (!paid) return
    // Paid for in `follow`. With the queue full, the watch reads it instead.
    void extensionRead(holder, entry.url, { charge: false }).then((asked) => {
      if (!asked) refundRead(holder, paidAt!)
    })
  }

  /** Spend one of `reader`'s reads of GitHub, answering when; null when its budget for the window is spent. */
  function spendRead(reader: string): number | null {
    const at = now()
    const spent = (readBudgets.get(reader) ?? []).filter((time) => at - time < EXTENSION_READ_WINDOW_MS)
    readBudgets.set(reader, spent)
    if (spent.length >= EXTENSION_READS_PER_WINDOW) return null
    spent.push(at)
    return at
  }

  /** Give back a read that was paid for and not made. */
  function refundRead(reader: string, at: number): void {
    const spent = readBudgets.get(reader)
    const index = spent?.indexOf(at) ?? -1
    if (index >= 0) spent!.splice(index, 1)
  }

  /**
   * Read a pull request for `reader` now. False when its budget is spent or
   * its queue is full, and then nothing was asked. A read that `charge`s is
   * paid for here; a hold's first read was paid for when the hold was taken.
   */
  async function extensionRead(reader: string, url: string, ask: { charge: boolean }): Promise<boolean> {
    if (ask.charge && spendRead(reader) === null) return false
    const queued = queuedReads.get(reader) ?? 0
    if (queued >= MAX_QUEUED_EXTENSION_READS) return false
    queuedReads.set(reader, queued + 1)
    try {
      await extensionLane.run(() => refresh(url, { checks: true }))
    } finally {
      const left = (queuedReads.get(reader) ?? 1) - 1
      if (left > 0) queuedReads.set(reader, left)
      else queuedReads.delete(reader)
    }
    return true
  }

  function unreadableNow(url: string): boolean {
    const until = unreadableUntil.get(url)
    return until !== undefined && until > now()
  }

  /**
   * A pull request that no chat opened could not be read the first time.
   * It is not asked for again for {@link UNREADABLE_HOLD_MS}, and a hold on it
   * leaves the sweeps until then: a made-up URL costs one read, not one on
   * every sweep.
   */
  function markUnreadable(url: string): void {
    unreadableUntil.set(url, now() + UNREADABLE_HOLD_MS)
    watch.disarm(url)
    const retry = timers.setTimeout(() => {
      unreadableTimers.delete(retry)
      unreadableUntil.delete(url)
      const entry = entries.get(url)
      if (!disposed && entry && holds.has(url) && isWatchable(entry)) watch.arm(url)
    }, UNREADABLE_HOLD_MS)
    unreadableTimers.add(retry)
  }

  async function read(url: string, reader?: string): Promise<PullRequestReadOutcome> {
    const target = githubTarget(url)
    if (!target.ok) return target
    await whenLoaded()
    const unreadableAnswer = {
      ok: false,
      code: 'unreadable',
      message: copy.server.pullRequests.unreadable,
    } as const
    if (disposed) return unreadableAnswer
    const entry = entries.get(target.url) ?? addUnowned(target)
    if (!entry) return limitReached(copy.server.pullRequests.recordFull)
    if (entry.stateAt === 0 && unreadableNow(entry.url)) return unreadableAnswer
    const watched = watch.watchedKeys().includes(entry.url)
    const stale =
      entry.stateAt === 0 || (entry.state === 'open' && !watched && now() - entry.stateAt > HOVER_REFRESH_STALE_MS)
    if (stale) {
      if (reader === undefined) await refresh(entry.url, { checks: true })
      else if (!(await extensionRead(reader, entry.url, { charge: true })) && entry.stateAt === 0)
        // Nothing read yet, and nothing may be asked now. A stale reading is
        // answered as it stands instead.
        return limitReached(copy.server.pullRequests.readBudgetSpent)
    }
    const current = entries.get(target.url)
    if (!current || current.stateAt === 0) return unreadableAnswer
    return { ok: true, reading: readingOf(current.url)! }
  }

  function readingOf(url: string): PullRequestReading | null {
    const entry = entries.get(url)
    return entry ? { entry, checks: checkCounts.get(url) ?? null } : null
  }

  function tellHold(listener: (reading: PullRequestReading) => void, reading: PullRequestReading): void {
    try {
      listener(reading)
    } catch (error) {
      // not-copy: A warning that goes only to the server's log, so no person reads it.
      warn('a pull request hold listener failed', error)
    }
  }

  /** Tell the holds on `url` when what they read of it moved since `before`, or was read for the first time. */
  function tellReading(url: string, before: PullRequestReading): void {
    const onUrl = holds.get(url)
    if (!onUrl || disposed) return
    const after = readingOf(url)
    if (!after || after.entry.stateAt === 0) return
    const first = before.entry.stateAt === 0
    const moved =
      first ||
      before.entry.state !== after.entry.state ||
      before.entry.title !== after.entry.title ||
      before.entry.isDraft !== after.entry.isDraft ||
      before.entry.endedAt !== after.entry.endedAt ||
      before.entry.number !== after.entry.number ||
      !sameCheckCounts(before.checks, after.checks)
    if (!moved) return
    for (const hold of [...onUrl.values()]) if (hold.listener) tellHold(hold.listener, after)
  }

  /** The readers one entry reaches: its workspace, and its conversation or every one known in that workspace. */
  function emitFor(entry: BranchPullRequest): void {
    if (!options.onRecordChanged || disposed || !entry.openedByWorkspaceId) return
    const owner = ownerOf(entry)
    const conversations: PullRequestConversationKey[] = owner ? [owner] : []
    if (!owner) {
      for (const id of new Set([...homes.keys(), ...openedAt.keys()])) {
        const key = keyOfId(id)
        if (key.workspaceId === entry.openedByWorkspaceId) conversations.push(key)
      }
    }
    emit({ workspaceIds: [entry.openedByWorkspaceId], conversations })
  }

  function emit(change: PullRequestRecordChange): void {
    if (!options.onRecordChanged || disposed) return
    if (change.workspaceIds.length === 0 && change.conversations.length === 0) return
    try {
      options.onRecordChanged(change)
    } catch (error) {
      // not-copy: A warning that goes only to the server's log, so no person reads it.
      warn('a pull request record listener failed', error)
    }
  }

  // ── Storage ───────────────────────────────────────────────────────────────

  function whenLoaded(): Promise<void> {
    load ??= (async () => {
      let stored: StoredRow[] = []
      try {
        stored = (await table.load()).flatMap((row) => {
          const parsed = parseStoredRow(parseJson(row.body))
          return parsed ? [parsed] : []
        })
      } catch (error) {
        unreadable = true
        // not-copy: A warning that goes only to the server's log, so no person reads it.
        warn('could not read the pull request record; keeping what is recorded this run in memory only', error)
      }
      if (disposed) return
      // Anything recorded while the rows were being read is newer.
      for (const { entry, watch: stillWatched, untold: untoldNews } of stored) {
        if (entries.has(entry.url)) continue
        put(entry)
        // With nobody to wake, news is not kept for anyone.
        if (options.onWatchNews) untold.load(entry.url, untoldNews)
        // A watch on a pull request that has since landed, or that nobody owns, has nobody to wake.
        if (stillWatched && entry.state === 'open' && !entry.forge && ownerOf(entry))
          watches.set(entry.url, stillWatched)
      }
      trim()
      for (const entry of entries.values()) if (isWatchable(entry)) watch.arm(entry.url)
      loaded = true
    })().catch((error) =>
      // not-copy: A warning that goes only to the server's log, so no person reads it.
      warn('could not load the pull request record', error),
    )
    return load
  }

  /** The record as rows: each pull request with its watch and the news its chat was not told yet. */
  function storedRows(): RecordRow[] {
    // One no chat opened is held for this run only.
    return [...entries.values()]
      .filter((entry) => !unowned.has(entry.url))
      .map((entry) => {
        const watched = watches.get(entry.url)
        const news = untold.of(entry.url)
        return {
          id: entry.url,
          body: JSON.stringify({
            ...entry,
            ...(watched ? { watch: watched } : {}),
            ...(news.length > 0 ? { untold: news } : {}),
          }),
        }
      })
  }

  function persist(): void {
    dirty = true
    writes = writes.then(
      async () => {
        if (!dirty || disposed || unreadable) return
        dirty = false
        // A failed write is logged by the table, and its rows are written
        // again by the next one: a change, or a wake that needs them stored.
        lastWriteOk = await table.save(storedRows())
      },
      () => undefined,
    )
  }

  // ── Opening ───────────────────────────────────────────────────────────────

  async function noteOpened(
    key: PullRequestConversationKey,
    input: { url: string; title?: string },
  ): Promise<NoteOpenedOutcome> {
    const classified = typeof input?.url === 'string' ? classifyPullRequestUrl(input.url) : null
    const repository = classified ? pullRequestRepository(classified.url) : null
    if (!classified || !repository) {
      return {
        ok: false,
        code: 'not_a_pull_request',
        message: copy.server.pullRequests.pullRequestRecord.thatIsNotAPull,
      }
    }
    if (!validKey(key)) {
      return {
        ok: false,
        code: 'not_a_pull_request',
        message: copy.server.pullRequests.pullRequestRecord.aPullRequestIsRecorded,
      }
    }
    await whenLoaded()
    if (disposed)
      return {
        ok: false,
        code: 'not_a_pull_request',
        message: copy.server.pullRequests.pullRequestRecord.thePullRequestRecordIs,
      }
    const id = conversationId(key)
    keepLatest(openedAt, id, now())
    const existing = entries.get(classified.url)
    if (existing?.openedByWorkspaceId) {
      const owner = ownerOf(existing)
      const ours = owner ? conversationId(owner) === id : existing.openedByWorkspaceId === key.workspaceId
      if (!ours) {
        return {
          ok: false,
          code: 'opened_by_another_conversation',
          message: copy.server.pullRequests.pullRequestRecord.anotherConversationOpenedThatPull,
        }
      }
      // A capture from before the agent was known names the workspace alone:
      // this conversation is in it, and now says which agent it was.
      if (owner) return { ok: true, pullRequest: existing, recorded: false }
      const claimed: BranchPullRequest = { ...existing, openedByAgentId: key.agentId }
      put(claimed)
      persist()
      emitFor(claimed)
      return { ok: true, pullRequest: claimed, recorded: false }
    }
    const title = typeof input.title === 'string' ? input.title.trim().slice(0, 300) : ''
    // One an extension held or read before any chat said it opened it keeps
    // what was read of it, and is the chat's from now on.
    const read = existing && existing.stateAt > 0 ? existing : null
    unowned.delete(classified.url)
    unreadableUntil.delete(classified.url)
    const entry: BranchPullRequest = {
      url: classified.url,
      repoKey: repository.repoKey,
      repoName: repository.repoName,
      number: read?.number ?? classified.number,
      title: title || read?.title || '',
      state: read?.state ?? 'open',
      isDraft: read?.isDraft ?? false,
      openedAt: read && read.openedAt > 0 ? read.openedAt : now(),
      stateAt: read?.stateAt ?? 0,
      ...(read?.endedAt !== undefined ? { endedAt: read.endedAt } : {}),
      ...(read?.headRefName ? { headRefName: read.headRefName } : {}),
      ...(classified.forge !== 'github' ? { forge: classified.forge } : {}),
      openedByWorkspaceId: key.workspaceId,
      openedByAgentId: key.agentId,
    }
    put(entry)
    trim()
    persist()
    emitFor(entry)
    if (isWatchable(entry)) {
      watch.arm(entry.url)
      void refresh(entry.url)
    } else watch.disarm(entry.url)
    return { ok: true, pullRequest: entry, recorded: true }
  }

  // ── State ─────────────────────────────────────────────────────────────────

  function applyState(
    url: string,
    next: {
      state: PullRequestState
      isDraft: boolean
      stateAt: number
      headRefName: string | null
      title?: string | null
      openedAt?: number | null
      number?: number | null
      endedAt?: number
      checkCounts?: PullRequestCheckCounts
    },
  ): void {
    const entry = entries.get(url)
    if (!entry) return
    const before: PullRequestReading = { entry, checks: checkCounts.get(url) ?? null }
    // The host's word wins where it gave one; a read that said nothing never
    // blanks what we have. One that is open again (reopened) has no end.
    const { endedAt: _endedAt, ...unended } = entry
    const updated: BranchPullRequest = {
      ...(next.state === 'open' ? unended : entry),
      ...(next.state !== 'open' && typeof next.endedAt === 'number' ? { endedAt: next.endedAt } : {}),
      ...(next.title ? { title: next.title } : {}),
      ...(typeof next.openedAt === 'number' && next.openedAt > 0 ? { openedAt: next.openedAt } : {}),
      ...(typeof next.number === 'number' && next.number > 0 ? { number: next.number } : {}),
      ...(next.headRefName ? { headRefName: next.headRefName } : {}),
      state: next.state,
      isDraft: next.isDraft,
      stateAt: next.stateAt,
    }
    const learned = !sameReading(entry, updated)
    put(updated)
    if (next.checkCounts) checkCounts.set(url, next.checkCounts)
    tellReading(url, before)
    // A read that learned nothing is not worth a write: only its time moved.
    if (!learned) return
    persist()
    watch.noteChanged(url)
    if (!isWatchable(updated)) watch.disarm(url)
    emitFor(updated)
  }

  /**
   * Read one pull request now. `checks` asks for its head's check rollup as
   * well, which only an extension reads, so a pull request that an extension
   * holds, or one that no chat opened, is read with them.
   */
  async function refresh(url: string, ask: { checks?: boolean } = {}): Promise<void> {
    if (disposed) return
    const entry = entries.get(url)
    if (!entry || entry.forge) return
    const inFlight = refreshesInFlight.get(url)
    if (inFlight) return inFlight
    // A read that could not settle is HELD: with `gh` unauthenticated or rate
    // limited every read fails instantly, and each focus would otherwise spawn
    // `gh` once per open pull request, for ever, learning nothing.
    const hold = refreshHolds.get(url)
    if (hold && !hold.settled && now() - hold.at < READ_RETRY_AFTER_FAILURE_MS) return
    if (!mayAsk(url)) return
    // A watched pull request is read with everything its agent may need to
    // hear, and that one read answers its state too.
    const watched = watches.has(url)
    const checks = ask.checks === true || holds.has(url) || unowned.has(url)
    const read = (async () => {
      const outcome = await readSlots.run(() =>
        !mayAsk(url)
          ? Promise.resolve({ settled: false, reason: 'bad-request' } as const)
          : watched
            ? readWatch(
                url,
                { now },
                { inlineSince: watches.get(url)?.startedAt ?? now(), inlineCache, requiredChecks },
              )
            : readState(url, { now }, { checks }),
      )
      if (disposed) return
      if (!outcome.settled) {
        if (outcome.reason === 'gh-missing') ghMissingUntil = now() + GH_MISSING_HOLD_MS
        if (outcome.reason === 'rate-limited') noteRateLimited(url)
        refreshHolds.set(url, { at: now(), settled: false })
        // One that no chat opened and that was never read is remembered as
        // unreadable for a while. A refusal of the quota is the quota's hold.
        if (entries.get(url)?.stateAt === 0 && unowned.has(url) && outcome.reason !== 'rate-limited')
          markUnreadable(url)
        if (watched) {
          const lacking = options.ghLacking ? await options.ghLacking(outcome.reason).catch(() => null) : null
          if (!disposed) noteWatchReadFailed(url, outcome.reason, lacking)
        }
        return
      }
      refreshHolds.delete(url)
      unreadableUntil.delete(url)
      applyState(url, outcome)
      // `watched` chose the watch's read above, so this is its answer.
      if (watched) {
        const full = outcome as SettledWatchRead
        lastWatchReads.set(url, { read: full, at: now() })
        if (leftInlineUnread(url, full)) inlineOutstanding.add(url)
        else inlineOutstanding.delete(url)
        applyWatchRead(url, full)
      }
    })().catch((error) => {
      // not-copy: A warning that goes only to the server's log, so no person reads it.
      warn('could not refresh a pull request state', error)
    })
    refreshesInFlight.set(url, read)
    try {
      await read
    } finally {
      if (refreshesInFlight.get(url) === read) refreshesInFlight.delete(url)
    }
  }

  // ── Sweeps ────────────────────────────────────────────────────────────────

  /**
   * Many pull requests' readings at once: one fingerprint call per batch, and
   * a full read only where one is needed (see the header). Tracked so `flush`
   * settles it.
   */
  function sweep(urls: readonly string[]): Promise<void> {
    // not-copy: A warning that goes only to the server's log, so no person reads it.
    const run = runSweep(urls).catch((error) => warn('could not sweep the watched pull requests', error))
    sweepsInFlight.add(run)
    void run.finally(() => sweepsInFlight.delete(run))
    return run
  }

  async function runSweep(urls: readonly string[]): Promise<void> {
    if (disposed) return
    const cutoff = now() - SWEEP_FRESH_MS
    const due = urls.filter((url) => {
      const entry = entries.get(url)
      return entry && !entry.forge && !refreshesInFlight.has(url) && !(entry.stateAt > cutoff) && mayAsk(url)
    })
    if (due.length === 0) return
    if (!readFingerprints) {
      await Promise.all(due.map((url) => refresh(url)))
      return
    }
    await Promise.all(planFingerprintBatches(due).map((batch) => sweepBatch(batch)))
  }

  async function sweepBatch(batch: { host: string; urls: string[] }): Promise<void> {
    const answer = await readSlots.run(() =>
      mayAsk(batch.urls[0]!) ? readFingerprints!(batch, { now }) : Promise.resolve(null),
    )
    if (disposed || answer === null) return
    if (!answer.settled) {
      if (answer.reason === 'gh-missing') {
        ghMissingUntil = now() + GH_MISSING_HOLD_MS
        return
      }
      if (answer.reason === 'rate-limited') {
        noteRateLimited(batch.urls[0]!)
        for (const url of batch.urls) refreshHolds.set(url, { at: now(), settled: false })
        return
      }
      // Anything else: each read on its own, as before the batch, so a failure
      // is met where it always was (and a watch counts it there).
      await Promise.all(batch.urls.map((url) => refresh(url)))
      return
    }
    if (answer.quota) quota.note(hostOf(batch.urls[0]!), answer.quota)
    await Promise.all(batch.urls.map((url) => settleFingerprint(url, answer.pullRequests.get(url))))
  }

  async function settleFingerprint(url: string, answer: PullRequestFingerprint | undefined): Promise<void> {
    if (disposed || !entries.has(url)) return
    // Not in the answer (gone, or no access to it): the full read finds out
    // the way it always has.
    if (!answer?.settled) {
      await refresh(url)
      return
    }
    // A read that began before the fingerprint was taken answers for itself;
    // the next sweep compares against what it stored.
    const inFlight = refreshesInFlight.get(url)
    if (inFlight) {
      await inFlight
      return
    }
    if (!watches.has(url)) {
      // The fingerprint holds every field the state read asks for.
      refreshHolds.delete(url)
      applyState(url, answer.state)
      return
    }
    const last = lastWatchReads.get(url)
    const holds =
      last !== undefined &&
      fingerprints.get(url) === answer.fingerprint &&
      now() - last.at < WATCH_FULL_REREAD_MS &&
      !inlineOutstanding.has(url)
    if (holds) {
      refreshHolds.delete(url)
      applyState(url, answer.state)
      applyWatchRead(url, { ...last.read, stateAt: answer.state.stateAt })
      return
    }
    const asked = now()
    await refresh(url)
    // Only a full read taken after the fingerprint is the one it describes.
    if ((lastWatchReads.get(url)?.at ?? -Infinity) >= asked) fingerprints.set(url, answer.fingerprint)
  }

  /** Whether a full read left a line-only review's comments unread (a bounded number are read per read). */
  function leftInlineUnread(url: string, read: SettledWatchRead): boolean {
    const since = watches.get(url)?.startedAt ?? 0
    return read.remarks.some(
      (remark) =>
        remark.kind === 'review' &&
        !remark.own &&
        remark.body.trim() === '' &&
        remark.at > since &&
        !inlineCache.has(remark.id),
    )
  }

  // ── Watching ──────────────────────────────────────────────────────────────

  type SettledWatchRead = Extract<Awaited<ReturnType<typeof readWatch>>, { settled: true }>

  function applyWatchRead(url: string, read: SettledWatchRead): void {
    const previous = watches.get(url)
    const entry = entries.get(url)
    const owner = entry ? ownerOf(entry) : null
    // Unwatched while the read was out: what it found is nobody's news.
    if (!previous || !entry || !owner) return
    const outcome = evaluatePullRequestWatch(previous, read, checksAwaited.get(url) ?? null)
    if (outcome.checksAwaitedSince === null) checksAwaited.delete(url)
    else checksAwaited.set(url, outcome.checksAwaitedSince)
    if (outcome.stop) endWatch(url, outcome.state)
    else watches.set(url, outcome.state)
    if (outcome.stop || JSON.stringify(outcome.state) !== JSON.stringify(previous)) persist()
    if (outcome.stop || JSON.stringify(outcome.state.view) !== JSON.stringify(previous.view)) emitFor(entry)
    if (!isWatchable(entry)) watch.disarm(url)
    if (outcome.news.length === 0 && !outcome.stop) return
    tellWatcher(owner, {
      url,
      number: entry.number,
      repo: ghRepoOf(entry.repoKey),
      base: read.baseRefName,
      headSha: read.headSha,
      autoMerge: read.autoMerge,
      checksGreen: outcome.checksGreen,
      reviewDecision: read.reviewDecision,
      news: outcome.news,
      stop: outcome.stop,
    })
  }

  function noteWatchReadFailed(url: string, reason: PullRequestReadFailureReason, lacking: string | null = null): void {
    const previous = watches.get(url)
    const entry = entries.get(url)
    const owner = entry ? ownerOf(entry) : null
    if (!previous || !entry || !owner) return
    const failed = notePullRequestWatchReadFailed(previous, reason, lacking)
    if (failed.state === previous && !failed.stop) return
    if (failed.stop) endWatch(url, failed.state)
    else watches.set(url, failed.state)
    persist()
    // A watch that began or stopped waiting says so on every surface.
    if (failed.state.view.waiting !== previous.view.waiting) emitFor(entry)
    if (!failed.stop) return
    emitFor(entry)
    if (!isWatchable(entry)) watch.disarm(url)
    tellWatcher(owner, {
      url,
      number: entry.number,
      repo: ghRepoOf(entry.repoKey),
      base: previous.view.base ?? null,
      headSha: previous.headSha,
      autoMerge: previous.view.autoMerge === true,
      checksGreen: false,
      news: [],
      stop: failed.stop,
    })
  }

  /** A watch stops, keeping what it last told its chat for a watch begun again. */
  function endWatch(url: string, last: PullRequestWatchState): void {
    watches.delete(url)
    lastWatchReads.delete(url)
    fingerprints.delete(url)
    inlineOutstanding.delete(url)
    endedWatches.set(url, last)
  }

  /**
   * News for the chat watching. Kept as untold news first, in the record's
   * next write, which is the same one that records the watch state the news
   * came from; then the wakes are told there is news.
   */
  function tellWatcher(conversation: PullRequestConversationKey, wake: PullRequestWake): void {
    if (!options.onWatchNews || disposed) return
    untold.add(conversation, wake)
    persist()
    try {
      options.onWatchNews({ conversation, wake })
    } catch (error) {
      // not-copy: A warning that goes only to the server's log, so no person reads it.
      warn('a pull request watch listener failed', error)
    }
  }

  /** Whether the conversation may speak for this entry: it opened it, or a capture named its workspace alone. */
  function isTheirs(entry: BranchPullRequest, key: PullRequestConversationKey): boolean {
    const owner = ownerOf(entry)
    return owner ? conversationId(owner) === conversationId(key) : entry.openedByWorkspaceId === key.workspaceId
  }

  async function startWatch(key: PullRequestConversationKey, input: { url: string }): Promise<WatchOutcome> {
    const linked = await noteOpened(key, { url: input.url })
    if (!linked.ok) return linked
    const entry = entries.get(linked.pullRequest.url) ?? linked.pullRequest
    if (entry.forge) {
      return {
        ok: false,
        code: 'not_github',
        message: copy.server.pullRequests.pullRequestRecord.buildDogReadsPullRequestsOn,
      }
    }
    // A state read once already (`stateAt`) that says it landed: nothing is left to watch.
    if (entry.stateAt > 0 && entry.state !== 'open') {
      return {
        ok: false,
        code: 'not_open',
        message: copy.server.pullRequests.pullRequestRecord.pullRequestIsSoThere(entry.number, entry.state),
      }
    }
    const alreadyWatching = watches.has(entry.url)
    if (!alreadyWatching) {
      const ended = endedWatches.get(entry.url)
      endedWatches.delete(entry.url)
      watches.set(entry.url, ended ? resumePullRequestWatch(ended, now()) : startPullRequestWatch(now()))
      persist()
      emitFor(entry)
    }
    watch.arm(entry.url)
    // The first read learns where it stands; waiting a whole step for it would
    // leave the surfaces saying "Watching" and nothing more. A plain state read
    // still out (linking just asked for one) is let land first, or this one
    // would coalesce into it and learn nothing about the checks.
    const url = entry.url
    const first = Promise.resolve(refreshesInFlight.get(url))
      .then(() => refresh(url))
      .finally(() => firstReads.delete(first))
    firstReads.add(first)
    return { ok: true, pullRequest: decorate(entry), alreadyWatching }
  }

  function stopWatch(key: PullRequestConversationKey, url: string): boolean {
    const canonical = canonicalPullRequestUrlOf(url?.trim() ?? '')
    const entry = canonical ? entries.get(canonical) : undefined
    const watched = entry ? watches.get(entry.url) : undefined
    if (!entry || !watched || !isTheirs(entry, key)) return false
    endWatch(entry.url, watched)
    // What it had not told yet goes with it: nobody waits for it, and it would say that the watch goes on.
    untold.drop(entry.url)
    persist()
    emitFor(entry)
    if (!isWatchable(entry)) watch.disarm(entry.url)
    return true
  }

  async function pack(key: PullRequestConversationKey): Promise<MovedPullRequest[]> {
    await whenLoaded()
    return entriesAt(byConversation.get(conversationId(key))).map((entry) => {
      const { openedByWorkspaceId: _workspace, openedByAgentId: _agent, ...unclaimed } = entry
      const news = untold.of(entry.url).filter((item) => conversationId(item.conversation) === conversationId(key))
      return { entry: unclaimed, watch: watches.get(entry.url) ?? null, untold: news.map((item) => item.wake) }
    })
  }

  async function receive(
    key: PullRequestConversationKey,
    moved: readonly MovedPullRequest[],
    left: (owner: PullRequestConversationKey) => Promise<boolean>,
  ): Promise<BranchPullRequest[]> {
    await whenLoaded()
    const kept: BranchPullRequest[] = []
    for (const { entry, watch: watched, untold: news } of moved) {
      const owned = entries.get(entry.url)?.openedByWorkspaceId ? entries.get(entry.url)! : null
      const owner = owned && ownerOf(owned)
      if (disposed || (owned && !(owner && (await left(owner))))) {
        kept.push(entry)
        continue
      }
      // What the chat that went away had of it goes: this chat brings its own.
      const known = entries.get(entry.url)
      if (known) drop(known)
      const mine = { ...entry, openedByWorkspaceId: key.workspaceId, openedByAgentId: key.agentId }
      put(mine)
      if (watched && entry.state === 'open' && !entry.forge) watches.set(entry.url, watched)
      // The chat hears of these after its first message here (`pruneWatches`).
      if (options.onWatchNews) for (const wake of news) untold.add(key, wake)
      if (owned) emitFor(owned)
      emitFor(mine)
      if (isWatchable(mine)) watch.arm(entry.url)
      // One that is watched is read by its watch, so that no news of it comes before that first message.
      if (!watched && !entry.forge && entry.state === 'open') void refresh(entry.url)
    }
    if (moved.length > kept.length) {
      keepLatest(openedAt, conversationId(key), now())
      trim()
      persist()
    }
    return kept
  }

  /** An entry as a reader sees it: with what its watch waits on, while it is watched. */
  function decorate(entry: BranchPullRequest): BranchPullRequest {
    const watched = watches.get(entry.url)
    return watched ? { ...entry, watch: watched.view } : entry
  }

  /** The stale open readings in a list, re-read. Each URL's refresh coalesces itself. */
  function refreshStale(list: readonly BranchPullRequest[]): void {
    const cutoff = now() - HOVER_REFRESH_STALE_MS
    const stale = list.filter((entry) => !entry.forge && entry.state === 'open' && !(entry.stateAt > cutoff))
    if (stale.length > 0) void sweep(stale.map((entry) => entry.url))
  }

  // ── Reading ───────────────────────────────────────────────────────────────

  function entriesAt(urls: Iterable<string> | undefined): BranchPullRequest[] {
    const found: BranchPullRequest[] = []
    for (const url of urls ?? []) {
      const entry = entries.get(url)
      if (entry) found.push(entry)
    }
    return found
  }

  function forConversation(key: PullRequestConversationKey): BranchPullRequest[] {
    if (!validKey(key)) return []
    const own = entriesAt(byConversation.get(conversationId(key)))
    // A capture from before the agent was known: every conversation in its workspace wears it.
    const unclaimed = entriesAt(byWorkspace.get(key.workspaceId)).filter((entry) => !entry.openedByAgentId)
    const home = homes.get(conversationId(key))?.checkout.branch
    return [...own, ...unclaimed]
      .sort(newestFirst)
      .map(decorate)
      .map((entry) => (home && entry.headRefName === home ? { ...entry, onSessionBranch: true } : entry))
  }

  function forWorkspace(workspaceId: string): BranchPullRequest[] {
    return entriesAt(byWorkspace.get(workspaceId)).sort(newestFirst).map(decorate)
  }

  function noteCheckout(key: PullRequestConversationKey, input: PullRequestCheckout): void {
    if (disposed || !validKey(key)) return
    const gitRoot = input?.gitRoot?.trim()
    const branch = input?.branch?.trim()
    if (!gitRoot || !branch) return
    const id = conversationId(key)
    const before = homes.get(id)?.checkout.branch
    keepLatest(homes, id, { checkout: { gitRoot, branch }, at: now() })
    // The branch decides which of its pull requests may say the branch landed.
    if (before !== branch && forConversation(key).some((entry) => entry.headRefName)) {
      emit({ workspaceIds: [key.workspaceId], conversations: [{ ...key }] })
    }
  }

  if (options.loadStoredOnStart) void whenLoaded()

  return {
    noteOpened,
    forConversation,
    forWorkspace,
    noteCheckout,
    homeOf(key) {
      const home = homes.get(conversationId(key))
      return home ? { ...home.checkout } : null
    },
    refresh,
    refreshConversation(key) {
      if (disposed) return false
      const own = forConversation(key)
      refreshStale(own)
      return own.length > 0
    },
    refreshWorkspace(workspaceId) {
      if (disposed || !workspaceId) return false
      const opened = forWorkspace(workspaceId)
      refreshStale(opened)
      return opened.length > 0
    },
    refreshOutstanding() {
      if (disposed) return
      void whenLoaded().then(() => {
        if (!disposed) refreshStale([...entries.values()].filter(isWatchable))
      })
    },
    conversationsActiveSince(since) {
      const latest = new Map<string, number>()
      for (const [id, home] of homes) latest.set(id, home.at)
      for (const [id, at] of openedAt) latest.set(id, Math.max(at, latest.get(id) ?? 0))
      return [...latest.entries()]
        .filter(([, at]) => at >= since)
        .sort((a, b) => b[1] - a[1])
        .map(([id]) => keyOfId(id))
    },
    whenLoaded,
    pack,
    receive,
    watch: startWatch,
    unwatch: stopWatch,
    watches() {
      const list: Array<{ conversation: PullRequestConversationKey; url: string }> = []
      for (const url of watches.keys()) {
        const entry = entries.get(url)
        const owner = entry ? ownerOf(entry) : null
        if (owner) list.push({ conversation: owner, url })
      }
      return list
    },
    watchedUrls() {
      return watch.watchedKeys()
    },
    follow,
    read,
    releaseHolder,
    untoldWakes: {
      async chats() {
        await whenLoaded()
        return untold.chats()
      },
      async next(conversation) {
        await whenLoaded()
        const message = untold.next(conversation, () => `pull-request-watch:${randomUUID()}`)
        if (!message) return null
        // Stamped now, or by a call whose write failed: written before it goes.
        if (message.stamped || !lastWriteOk) {
          persist()
          await writes
        }
        // A send under an id the record does not hold could be made again
        // under another after a restart, and the chat told twice. A record
        // that could not be read keeps everything in memory, and sends.
        if (disposed) return null
        // not-copy: The wake sender only logs this and tries again later.
        if (!unreadable && !lastWriteOk) throw new Error('The pull request record could not be written.')
        return { commandId: message.commandId, wakes: message.wakes }
      },
      told(conversation, commandId) {
        if (untold.told(conversation, commandId)) persist()
      },
      forget(conversation) {
        if (untold.forget(conversation)) persist()
      },
    },
    async flush() {
      for (let pass = 0; pass < 8; pass += 1) {
        await Promise.allSettled([
          load ?? Promise.resolve(),
          writes,
          ...refreshesInFlight.values(),
          ...sweepsInFlight,
          ...firstReads,
          ...rateLimitLookups.values(),
        ])
        if (
          refreshesInFlight.size === 0 &&
          sweepsInFlight.size === 0 &&
          firstReads.size === 0 &&
          rateLimitLookups.size === 0
        ) {
          // One more pass over the write chain, which the last read extended.
          await writes
          return
        }
      }
    },
    dispose() {
      disposed = true
      holds.clear()
      holderTokens.clear()
      for (const handle of unreadableTimers) timers.clearTimeout(handle)
      unreadableTimers.clear()
      watch.dispose()
      readSlots.release()
      refreshHolds.clear()
      refreshesInFlight.clear()
    },
  }
}

// ── Helpers ─────────────────────────────────────────────────────────────────

/** Work of which at most `limit` runs at once; the rest waits its turn. */
function createLane(limit: number) {
  let active = 0
  const waiting: (() => void)[] = []
  return {
    async run<T>(work: () => Promise<T>): Promise<T> {
      if (active >= limit) await new Promise<void>((resolve) => waiting.push(resolve))
      active += 1
      try {
        return await work()
      } finally {
        active -= 1
        waiting.shift()?.()
      }
    },
    /** Let everything that waits go on, for a record that is closed. */
    release(): void {
      for (const go of waiting.splice(0)) go()
    },
  }
}

function newestFirst(a: BranchPullRequest, b: BranchPullRequest): number {
  return b.openedAt - a.openedAt || b.number - a.number
}

function addTo(index: Map<string, Set<string>>, key: string, value: string): void {
  const values = index.get(key) ?? new Set<string>()
  values.add(value)
  index.set(key, values)
}

/** Keep what a conversation did last, letting go of the conversations that did nothing for longest. */
function keepLatest<T>(map: Map<string, T>, id: string, value: T): void {
  map.delete(id)
  map.set(id, value)
  for (const oldest of map.keys()) {
    if (map.size <= MAX_CONVERSATIONS) return
    map.delete(oldest)
  }
}

function conversationId(key: PullRequestConversationKey): string {
  return `${key.workspaceId}\0${key.agentId}`
}

function keyOfId(id: string): PullRequestConversationKey {
  const split = id.indexOf('\0')
  return { workspaceId: id.slice(0, split), agentId: id.slice(split + 1) }
}

function ownerOf(entry: BranchPullRequest): PullRequestConversationKey | null {
  return entry.openedByWorkspaceId && entry.openedByAgentId
    ? { workspaceId: entry.openedByWorkspaceId, agentId: entry.openedByAgentId }
    : null
}

function validKey(key: PullRequestConversationKey | null | undefined): key is PullRequestConversationKey {
  return Boolean(
    key &&
    typeof key.workspaceId === 'string' &&
    key.workspaceId.length > 0 &&
    typeof key.agentId === 'string' &&
    key.agentId.length > 0,
  )
}

/** Two readings as a reader would see them, plus when the host was asked: what decides a write. */
function sameReading(a: BranchPullRequest, b: BranchPullRequest): boolean {
  return (
    a.title === b.title &&
    a.state === b.state &&
    a.isDraft === b.isDraft &&
    a.openedAt === b.openedAt &&
    a.endedAt === b.endedAt &&
    a.number === b.number &&
    a.headRefName === b.headRefName
  )
}

/** A stored row: the pull request, and the watch an agent asked for on it, if any. */
type StoredRow = { entry: BranchPullRequest; watch: PullRequestWatchState | null; untold: unknown }

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return null
  }
}

/** A row as stored; null when it is not a well-formed pull request. */
function parseStoredRow(row: unknown): StoredRow | null {
  const entry = parseEntry(row)
  if (!entry || !isRecord(row)) return null
  return { entry, watch: parsePullRequestWatchState(row.watch), untold: row.untold }
}

/** The pull requests that came in a chat's package from another machine; what is not in shape is left out. */
export function parseMovedPullRequests(value: unknown): MovedPullRequest[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((each): MovedPullRequest[] => {
    const read = isRecord(each) ? parseEntry(each.entry) : null
    if (!read || !isRecord(each)) return []
    const { openedByWorkspaceId: _workspace, openedByAgentId: _agent, ...entry } = read
    const news = Array.isArray(each.untold) ? each.untold : []
    return [
      {
        entry,
        watch: parsePullRequestWatchState(each.watch),
        untold: news.flatMap((wake) => parsePullRequestWake(wake, entry.url) ?? []),
      },
    ]
  })
}

/**
 * What `gh --repo` takes for a repository key: `owner/name` on github.com,
 * `host/owner/name` on a GitHub Enterprise Server.
 */
function ghRepoOf(repoKey: string): string {
  return repoKey.startsWith('github.com/') ? repoKey.slice('github.com/'.length) : repoKey
}

// The file survives restarts and a person can edit it, so it is read as
// untrusted: a row that is not a well-formed pull request is dropped rather
// than smuggled into a mark.
function parseEntry(raw: unknown): BranchPullRequest | null {
  if (!isRecord(raw)) return null
  const url = typeof raw.url === 'string' ? canonicalPullRequestUrlOf(raw.url.trim()) : null
  if (!url) return null
  const repository = pullRequestRepository(url)
  const classified = classifyPullRequestUrl(url)
  if (!repository || !classified) return null
  const state = raw.state
  if (state !== 'open' && state !== 'merged' && state !== 'closed') return null
  const number = typeof raw.number === 'number' && Number.isInteger(raw.number) && raw.number > 0 ? raw.number : 0
  const openedAt = typeof raw.openedAt === 'number' && Number.isFinite(raw.openedAt) ? raw.openedAt : 0
  const stateAt = typeof raw.stateAt === 'number' && Number.isFinite(raw.stateAt) ? raw.stateAt : 0
  const endedAt =
    state !== 'open' && typeof raw.endedAt === 'number' && Number.isFinite(raw.endedAt) ? raw.endedAt : null
  const text = (value: unknown, max: number) =>
    typeof value === 'string' && value.length > 0 && value.length <= max ? value : null
  const workspaceId = text(raw.openedByWorkspaceId, 200)
  const agentId = workspaceId ? text(raw.openedByAgentId, 200) : null
  const headRefName = text(raw.headRefName, 255)
  return {
    url,
    // Re-derived from the URL rather than trusted: the key is what files a pull
    // request, and a mangled one would file it under a repository it is not in.
    repoKey: repository.repoKey,
    repoName: repository.repoName,
    number: number || classified.number,
    title: typeof raw.title === 'string' ? raw.title : '',
    state: classified.forge === 'github' ? state : 'open',
    isDraft: raw.isDraft === true && state === 'open',
    openedAt,
    stateAt,
    ...(endedAt !== null && classified.forge === 'github' ? { endedAt } : {}),
    ...(classified.forge !== 'github' ? { forge: classified.forge } : {}),
    ...(workspaceId ? { openedByWorkspaceId: workspaceId } : {}),
    ...(agentId ? { openedByAgentId: agentId } : {}),
    ...(headRefName ? { headRefName } : {}),
  }
}

/** The host a pull request URL is on, as the rate-limit hold is kept: one quota per host. */
function hostOf(url: string): string {
  try {
    return new URL(url).hostname.toLowerCase()
  } catch {
    return ''
  }
}
