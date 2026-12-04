// What a chat's pills say, read off what the chat already knows: the row of
// pills above the composer that says what the chat has going on (its live
// sub-agents, the agent's task list, its pull request, what it left running,
// the messages scheduled into it). Pure and wordless, so the desktop and the
// phone decide alike which pill shows and what it counts, and each says it in
// its own words.
//
// Each pill shows only while it has something to say, and every fact here
// crosses the wire already: a chat on a paired machine and on the phone draw
// the same row.

import type { ConversationBackgroundTask, ConversationGoal } from './protocol.js'
import type { TranscriptEntry } from './conversationProjection.js'
import { readTodoSteps, type TodoProgress } from './todoProgress.js'

/** The pills of this row, in the order they stand. */
export const CHAT_STATUS_PILLS = ['agents', 'workflow', 'tasks', 'pr', 'running', 'scheduled'] as const
export type ChatStatusPillId = (typeof CHAT_STATUS_PILLS)[number]

/**
 * The agent's own task list, for the Tasks pill: the latest list it wrote,
 * anywhere in the chat. Unlike the checklist that rode the composer tray
 * (`deriveTodoProgress`), it is kept after the agent stops working and after
 * the next message, done or not, until the agent writes a new one: the pill
 * is where the list is read back, not a progress bar for the running turn.
 * `live` is whether the turn that wrote it is still running.
 */
export function deriveTaskList(entries: readonly TranscriptEntry[], activeTurn: boolean): TodoProgress | null {
  let latest: Extract<TranscriptEntry, { kind: 'tool' }> | undefined
  let index = entries.length - 1
  for (; index >= 0; index--) {
    const entry = entries[index]
    if (entry.kind !== 'tool' || (entry.toolKind !== 'todo' && entry.name !== 'TodoWrite')) continue
    // The latest write is the list, even an empty one: a list the agent
    // cleared, or whose steps it cancelled, has nothing left to show, and an
    // older list must not come back in its place.
    if (readTodoSteps(entry.input).length === 0) return null
    latest = entry
    break
  }
  if (!latest) return null
  // Live while the turn that wrote it is the one streaming: nothing a person
  // sent since, and the chat's latest turn is that one, still open.
  let live = false
  if (activeTurn) {
    for (let at = entries.length - 1; at >= 0; at--) {
      const entry = entries[at]
      if (entry.kind === 'user' && at > index) break
      if (entry.kind === 'assistant') {
        live = entry.turnId === latest.turnId && entry.status === 'streaming'
        break
      }
    }
  }
  const read = readTodoSteps(latest.input)
  const completed = read.filter((step) => step.status === 'completed').length
  const focus =
    read.find((step) => step.status === 'in_progress') ?? read.find((step) => step.status === 'pending') ?? read.at(-1)!
  return {
    steps: read.map(({ label, status }) => ({ label, status })),
    completed,
    total: read.length,
    current: focus.status === 'in_progress' && live ? (focus.activeLabel ?? focus.label) : focus.label,
    live,
  }
}

/** Whether the Tasks pill shows: a list, or a goal the agent keeps working toward (the top of its card). */
export function tasksPillShows(list: TodoProgress | null, goal: ConversationGoal | null): boolean {
  return list !== null || goal !== null
}

/** A server as the Running pill reads it: either side's shape will do. */
export type ChatPillServer = { id: string; port: number; state: 'running' | 'stopped' | 'starting' }

export type RunningPill<Server extends ChatPillServer> = {
  /** The servers still up or coming up, first linked first. */
  servers: Server[]
  /** What the agent's process still runs between turns: shells and monitors. */
  tasks: readonly ConversationBackgroundTask[]
  /** The port the pill names (the first server's), or null when only background work runs. */
  port: number | null
  /** How many more there are beside the one it names. */
  more: number
}

/**
 * The Running pill: the servers the chat's agents linked that are up or
 * starting, and the shells and monitors its process left running. A stopped
 * server is not running, and is left to the panel, which lists it with Run
 * again. Null when nothing runs.
 */
export function runningPillOf<Server extends ChatPillServer>(
  servers: readonly Server[] | null | undefined,
  tasks: readonly ConversationBackgroundTask[] | null | undefined,
): RunningPill<Server> | null {
  const up = (servers ?? []).filter((server) => server.state !== 'stopped')
  const work = tasks ?? []
  if (up.length === 0 && work.length === 0) return null
  const port = up[0]?.port ?? null
  const total = up.length + work.length
  return { servers: up, tasks: work, port, more: port === null ? total : total - 1 }
}

/** A pull request as the PR pill reads it: either side's shape will do. */
export type ChatPillPullRequest = {
  url: string
  number: number
  state: 'open' | 'merged' | 'closed'
  /** Absent where the list does not say (a chat listed to the phone): the list's own order stands. */
  openedAt?: number
}

/**
 * The pull requests in the order the PR card lists them: open ones first,
 * each group newest first. The pill names the first.
 */
export function pullRequestsForPill<PullRequest extends ChatPillPullRequest>(
  pullRequests: readonly PullRequest[] | null | undefined,
): PullRequest[] {
  const rank = (pr: ChatPillPullRequest) => (pr.state === 'open' ? 0 : 1)
  return [...(pullRequests ?? [])].sort(
    (a, b) => rank(a) - rank(b) || (b.openedAt ?? 0) - (a.openedAt ?? 0) || b.number - a.number,
  )
}

/** A sub-agent as the Agents pill reads it: live ones only. */
export type ChatPillAgent = { key: string; live: boolean }

/** The sub-agents still working, which are all the Agents pill shows (owner ruling 2026-12-03: live only). */
export function liveAgentsForPill<Agent extends ChatPillAgent>(agents: readonly Agent[]): Agent[] {
  return agents.filter((agent) => agent.live)
}

/** How many pills have something to say: what the small pill beside the "+" counts while the row is hidden. */
export function chatPillsSaying(shown: Readonly<Partial<Record<ChatStatusPillId, boolean>>>): number {
  return CHAT_STATUS_PILLS.filter((id) => shown[id] === true).length
}
