import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { StudioClient } from '../../../../../packages/client-runtime/src/public'
import {
  STUDIO_PULL_REQUEST_WATCH_CAPABILITY,
  STUDIO_PULL_REQUESTS_CAPABILITY,
  STUDIO_PULL_REQUESTS_MAX_IDS,
  type StudioPullRequest,
} from '../../../../../packages/studio-protocol/src/public'
import type { BranchPullRequest } from '../../../../shared/git/pull-request'
import { watchWindowStudio, windowStudioClient, windowStudioState } from '../../studio/windowStudioClient'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'

// The pull requests a CONVERSATION holds, for the sidebar rows that have
// nothing running in them (owner, 2026-09-10).
//
// The problem it solves, in the owner's words: "there is an agent who has an
// open pull request… he is no longer active, but it doesn't show on his card
// that he has an open pull request. If I'm scanning through the old chats I
// don't know is there a pull request open that I'm missing."
//
// A live session's marks already arrive on the terminal snapshot and this hook
// deliberately does not touch them — a row with a live agent reads that, and
// this fills in only where there is no session left to read. Two sources, one
// per row, chosen by whether the row has a line of its own: see
// `pullRequestsForRow`.
//
// The record is the Studio server's (owner ruling 2026-10-03), so this reads
// it the way any client does: `pullRequests.list` by workspace over the
// window's Studio connection, in process and out of process alike, asked
// again when `pullRequests.changed` names what moved and when the connection
// comes back. A window coming to the front asks the server to look again.

export type ConversationPullRequests = Readonly<Record<string, readonly BranchPullRequest[]>>

const NONE: ConversationPullRequests = {}
const EMPTY: readonly BranchPullRequest[] = []
const NO_CONVERSATION = { key: '', list: EMPTY }

/**
 * One ask per changed set, coalesced across a burst. Several pull requests can
 * move at once (a window's return re-reads every stale one), and each one
 * pushes; the sidebar must not send a request per push.
 */
const COALESCE_MS = 250

/** The window's Studio client, when it serves pull requests; null otherwise (or in a test with no window). */
async function pullRequestClient(): Promise<StudioClient | null> {
  const api = typeof window === 'undefined' ? null : window.api
  if (typeof api?.studioWindowTicket !== 'function') return null
  try {
    const client = await windowStudioClient(api)
    return client.supports(STUDIO_PULL_REQUESTS_CAPABILITY) ? client : null
  } catch {
    return null
  }
}

/**
 * One read of the record: asked on mount, when `key` changes, and whenever the
 * server says something moved or the connection comes back from a restart. An
 * empty `key` asks nothing and draws `empty`.
 *
 * The answer REPLACES what is drawn, less what `reuse` keeps from before.
 * Merging would keep a conversation's marks alive after its row left the list,
 * which is how a stale count survives a filter.
 */
function usePullRequestRead<T>(
  key: string,
  empty: T,
  read: (client: StudioClient) => Promise<T>,
  reuse: (current: T, answer: T) => T,
): T {
  const [value, setValue] = useState(empty)
  const readRef = useRef({ key, read })
  readRef.current = { key, read }
  // Asks overlap (a push during a set change), and only the latest may answer:
  // an earlier one for an older set landing last would drop the marks of every
  // row added since. Unmounting counts as a newer ask.
  const latestRef = useRef(0)

  // `empty` and `reuse` are module constants, so this keeps one identity for the
  // component's life and the subscription below stays put while the set of rows
  // on screen changes.
  const ask = useCallback(async (): Promise<void> => {
    const asked = ++latestRef.current
    if (!readRef.current.key) {
      setValue(empty)
      return
    }
    // A window whose Studio does not serve pull requests has nothing to ask.
    const client = await pullRequestClient()
    if (!client) return
    try {
      const answer = await readRef.current.read(client)
      if (asked === latestRef.current) setValue((current) => reuse(current, answer))
    } catch {
      // A read that reached nobody leaves what is on screen alone. A mark must
      // never blink out because one request failed (the record's own rule).
    }
  }, [empty, reuse])

  useEffect(() => {
    void ask()
    return () => {
      latestRef.current += 1
    }
  }, [ask, key])
  useAskWhenPullRequestsMove(ask)
  return value
}

/** The list in the pages that one request may name. */
function pagesOf<T>(list: readonly T[]): T[][] {
  const pages: T[][] = []
  for (let start = 0; start < list.length; start += STUDIO_PULL_REQUESTS_MAX_IDS)
    pages.push(list.slice(start, start + STUDIO_PULL_REQUESTS_MAX_IDS))
  return pages
}

/**
 * @param workspaceIds The conversations on screen. A caller rebuilding the
 *   array every render is fine; the ids themselves changing re-asks.
 */
export function useConversationPullRequests(workspaceIds: readonly string[]): ConversationPullRequests {
  const key = useMemo(() => [...workspaceIds].sort().join('\0'), [workspaceIds])
  return usePullRequestRead(
    key,
    NONE,
    async (client) => {
      const answer: Record<string, BranchPullRequest[]> = {}
      for (const ids of pagesOf(workspaceIds)) {
        const page = await client.request('pullRequests.list', { workspaceIds: ids })
        for (const [workspaceId, list] of Object.entries(page.workspaces)) answer[workspaceId] = list.map(fromWire)
      }
      return answer
    },
    reuseUnchangedLists,
  )
}

/** Workspace → agent → the pull requests that agent's conversation opened. */
export type PullRequestsByConversation = Readonly<Record<string, ConversationPullRequests>>

const NO_CONVERSATIONS: PullRequestsByConversation = {}

/**
 * The pull requests each of these CONVERSATIONS opened (a workspace and one
 * agent in it), for the sidebar's chat lines: a chat line wears its own
 * conversation's pull requests, not every one its workspace holds. The record
 * files a pull request under the conversation whose agent opened it (owner
 * ruling 2026-10-04), so this asks by conversation, as the open chat's strip
 * does. Filed by workspace, and a workspace's map keeps its identity while
 * its lists draw the same, so a memoized row re-renders only for its own.
 */
export function usePullRequestsByConversation(
  conversations: readonly { workspaceId: string; agentId: string }[],
): PullRequestsByConversation {
  const key = useMemo(
    () =>
      conversations
        .map((entry) => `${entry.workspaceId}\0${entry.agentId}`)
        .sort()
        .join('\n'),
    [conversations],
  )
  return usePullRequestRead(
    key,
    NO_CONVERSATIONS,
    async (client) => {
      const answer: Record<string, Record<string, BranchPullRequest[]>> = {}
      for (const page of pagesOf(conversations)) {
        const { conversations: found } = await client.request('pullRequests.list', {
          conversations: page.map(({ workspaceId, agentId }) => ({ workspaceId, agentId })),
        })
        for (const entry of found) (answer[entry.workspaceId] ??= {})[entry.agentId] = entry.pullRequests.map(fromWire)
      }
      return answer
    },
    reuseUnchangedWorkspaces,
  )
}

/**
 * The pull requests ONE conversation opened, newest first: what the open
 * chat's composer strip shows (owner ruling 2026-10-04). The same record and
 * the same protocol as the sidebar's rows, asked by conversation rather than
 * by workspace. Null asks nothing (a chat on a paired machine, whose record
 * is that machine's).
 */
export function usePullRequestsOfConversation(
  conversation: { workspaceId: string; agentId: string } | null,
): readonly BranchPullRequest[] {
  const workspaceId = conversation?.workspaceId ?? null
  const agentId = conversation?.agentId ?? null
  const key = workspaceId && agentId ? `${workspaceId}\0${agentId}` : ''
  const read = usePullRequestRead(
    key,
    NO_CONVERSATION,
    async (client) => {
      if (!workspaceId || !agentId) return NO_CONVERSATION
      const page = await client.request('pullRequests.list', { conversations: [{ workspaceId, agentId }] })
      const found = page.conversations.find((entry) => entry.workspaceId === workspaceId && entry.agentId === agentId)
      return { key, list: found ? found.pullRequests.map(fromWire) : EMPTY }
    },
    reuseUnchangedConversation,
  )
  // Another conversation's list is not this one's while the ask is out.
  return read.key === key ? read.list : EMPTY
}

/**
 * Stop Studio watching a pull request for the conversation: the person's
 * "Stop watching". The list moves through `pullRequests.changed`, as for any
 * other change; `watched` says whether this conversation was the one watching
 * it. Never throws.
 */
export async function unwatchPullRequest(
  conversation: { workspaceId: string; agentId: string },
  url: string,
): Promise<{ ok: true; watched: boolean } | { ok: false; message: string }> {
  const client = await pullRequestClient()
  if (!client?.supports(STUDIO_PULL_REQUEST_WATCH_CAPABILITY)) {
    return { ok: false, message: copy.workspace.useConversationPullRequests.thisStudioCannotStopThe }
  }
  try {
    const answer = await client.request('pullRequests.unwatch', { conversation, url })
    return { ok: true, watched: answer.watched }
  } catch (error) {
    return { ok: false, message: errorMessage(error) }
  }
}

/**
 * Ask again whenever the server says pull requests moved, when the window's
 * Studio connection comes back, and ask the server to re-read stale states
 * when the window comes to the front (decision 9).
 */
function useAskWhenPullRequestsMove(ask: () => Promise<void>): void {
  useEffect(() => {
    const api = typeof window === 'undefined' ? null : window.api
    if (typeof api?.studioWindowTicket !== 'function') return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    let stop: (() => void) | null = null
    const schedule = () => {
      if (timer || !alive) return
      timer = setTimeout(() => {
        timer = null
        void ask()
      }, COALESCE_MS)
    }
    // A client that reconnects keeps its subscription; one that closed for
    // good is replaced by a new client, which needs one of its own.
    let subscribed: StudioClient | null = null
    const subscribe = () => {
      void pullRequestClient().then((client) => {
        if (!client || !alive || client === subscribed) return
        stop?.()
        subscribed = client
        stop = client.subscribe('pullRequests.changed', {}, { onPayload: schedule })
      })
    }
    subscribe()
    const unwatch = watchWindowStudio(api, () => {
      if (windowStudioState(api) !== 'open') return
      subscribe()
      schedule()
    })
    // Coming back to the app is the cheapest moment to notice a pull request
    // that merged while it was in the background (decision 9).
    const onFocus = () => {
      void pullRequestClient().then((client) => client?.request('pullRequests.refresh', {}).catch(() => undefined))
    }
    window.addEventListener('focus', onFocus)
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      stop?.()
      unwatch()
      window.removeEventListener('focus', onFocus)
    }
  }, [ask])
}

/** A wire entry as the marks read it. A workspace's list says nothing about any one branch. */
function fromWire(entry: StudioPullRequest): BranchPullRequest {
  const { onConversationBranch: _onBranch, ...rest } = entry
  return rest
}

/** Whether two lists read the same in the open chat's strip, which shows a title and a forge as well as the marks. */
function sameList(a: readonly BranchPullRequest[], b: readonly BranchPullRequest[]): boolean {
  return sameMarks(a, b) && a.every((entry, i) => entry.title === b[i].title && entry.forge === b[i].forge)
}

/** Whether two readings of a pull request's watch say the same words. */
function sameWatch(a: BranchPullRequest, b: BranchPullRequest): boolean {
  const left = a.watch
  const right = b.watch
  if (!left || !right) return left === right
  return (
    left.waitingOn === right.waitingOn &&
    left.approved === right.approved &&
    left.autoMerge === right.autoMerge &&
    left.base === right.base &&
    left.failedChecks === right.failedChecks &&
    left.waiting === right.waiting
  )
}

/** Whether two readings of one conversation's pull requests draw the same marks. */
function sameMarks(left: readonly BranchPullRequest[], right: readonly BranchPullRequest[]): boolean {
  if (left.length !== right.length) return false
  for (let i = 0; i < left.length; i += 1) {
    // URL and state are the whole of what a mark draws from; a title moving
    // changes a tooltip, which is not worth a sidebar repaint.
    if (left[i].url !== right[i].url || left[i].state !== right[i].state) return false
    if (left[i].isDraft !== right[i].isDraft) return false
    // When it ended is what Settle on merge reads.
    if (left[i].endedAt !== right[i].endedAt) return false
    // A watch's words are on the row, and whether there is one decides its seat.
    if (!sameWatch(left[i], right[i])) return false
  }
  return true
}

/**
 * The answer, with each entry that `reuse` finds unchanged keeping its previous
 * object, and the previous map itself when nothing moved at all: one pull
 * request moving re-renders its own row and not every memoized row.
 */
function reuseEntries<T>(
  current: Readonly<Record<string, T>>,
  answer: Readonly<Record<string, T>>,
  reuse: (previous: T, next: T) => T,
): Readonly<Record<string, T>> {
  let changed = Object.keys(current).length !== Object.keys(answer).length
  const next: Record<string, T> = {}
  for (const [id, entry] of Object.entries(answer)) {
    const previous = current[id]
    next[id] = previous ? reuse(previous, entry) : entry
    if (next[id] !== previous) changed = true
  }
  return changed ? next : current
}

export function reuseUnchangedLists(
  current: ConversationPullRequests,
  answer: ConversationPullRequests,
): ConversationPullRequests {
  return reuseEntries(current, answer, (previous, list) => (sameMarks(previous, list) ? previous : list))
}

function reuseUnchangedWorkspaces(
  current: PullRequestsByConversation,
  answer: PullRequestsByConversation,
): PullRequestsByConversation {
  return reuseEntries(current, answer, reuseUnchangedLists)
}

function reuseUnchangedConversation(current: typeof NO_CONVERSATION, answer: typeof NO_CONVERSATION) {
  return current.key === answer.key && sameList(current.list, answer.list) ? current : answer
}

/**
 * Which list a row should draw: its live session's, or the conversation's.
 *
 * A row with a live agent line already has marks from the terminal snapshot and
 * they are the more precise answer — they carry `onSessionBranch`, which is what
 * decides the "landed" diff reading. The conversation's list is the fallback for
 * a row with no line left, and it is deliberately NOT merged into a live one: a
 * conversation's list spans every agent it ever had, and folding that into a
 * running agent's row would put another agent's pull request on this agent's
 * line.
 */
export function pullRequestsForRow(input: {
  /** Whether the row has agent lines of its own, each drawing its own marks. */
  hasLiveLines: boolean
  /** What the conversation holds, from this hook. */
  conversation: readonly BranchPullRequest[] | undefined
}): readonly BranchPullRequest[] {
  // A row with lines has already said everything it has to say, on the lines
  // themselves, where each mark sits beside the agent that opened it. Adding
  // the conversation's list underneath would draw the same pull request twice
  // and put one agent's work on another agent's row.
  if (input.hasLiveLines) return EMPTY
  return input.conversation ?? EMPTY
}
