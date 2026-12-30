import type { AgentState } from '../../shared/agent-state'
import type { ConversationSessionSummary } from '../../shared/conversation-runtime'
import type { ConversationWirePullRequest } from '../../../packages/conversation-protocol/src/public'
import { isRecord } from '../../shared/records'

// A project's thread on another machine, as the project's own record keeps it
// (`project.json`).
//
// The thread itself is an ordinary chat on that machine, with its own record
// there, and no chat record here names it. What is kept here is what the
// project's server needs to find it again and to say where it stands while
// that machine is away: its address, what it was asked, and the last that was
// heard of it.
//
// It is held in the shape of a sub-agent's record (`agent`) and of its session's
// summary (`summary`), so that whatever reads a project's threads at home (the
// tools, the queue, the notices, the panel's rows, the memory) reads these by
// the same rules, and none of it is written twice.

export type ElsewhereAgent = Pick<
  AgentState,
  | 'name'
  | 'conversation'
  | 'cliPermissionPreset'
  | 'conversationMode'
  | 'subagentReadOnly'
  | 'startedBy'
  | 'subagentOf'
  | 'subagentQueued'
  | 'subagentRound'
  | 'subagentEnd'
>

export type ElsewhereArtifact = { id: string; title: string }

export type ElsewhereThread = {
  /** Its agent there, which is also the id that its project's agent names it by. */
  agentId: string
  place: {
    /** Empty while its container is still to be made. */
    environmentId: string
    /** The chat's id there; empty while the chat is still to be made. */
    chatId: string
    /** What that machine was called when the thread was started. */
    machine: string
  }
  agent: ElsewhereAgent
  /** The id of the command that makes the chat: the same each time that it is asked for, so that it is made once. */
  launchId: string
  /** The request for the chat went out, and its answer has not come: it may be there already. */
  asked?: true
  /** How loose the agent that started it ran, which each message to it is held to. */
  limit?: ConversationSessionSummary['permissionPreset']
  /** Its session as it was last read. */
  summary?: ConversationSessionSummary
  branch?: string
  pullRequests?: ConversationWirePullRequest[]
  artifacts?: ElsewhereArtifact[]
  /** Its final reply to the task that it ended last. */
  report?: { round: number; text: string; truncated: boolean }
  /** How far its transcript was heard, by the numbers that its machine gives the events. */
  heard: {
    seq: number
    generation?: string
    /** The last event before the task that it is on. */
    from: number
    /** The event that ended that task. */
    to?: number
    /**
     * That event says that the turn was cut off, and nobody here asked for it:
     * the person stopped it there, or its server went down in the middle of it
     * and sends it on again once it is back.
     */
    cut?: true
    /** It asked the person for a secret, which its task goes on with after the turn's end. */
    awaits?: true
  }
  /**
   * A next task that its machine has not said it took. `marked` once `heard`
   * says where the transcript stood before it, so that nothing older than the
   * task is taken for its answer.
   */
  sending?: { message: string; commandId: string; marked?: true }
  /** The chat was deleted on its machine. The thread stays listed for how it ended. */
  gone?: true
}

const text = (value: unknown): value is string => typeof value === 'string' && value.length > 0
const whole = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0

/** One as a file holds it, or null for one that names no thread. */
export function readElsewhereThread(value: unknown): ElsewhereThread | null {
  if (!isRecord(value) || !text(value.agentId) || !text(value.launchId)) return null
  const { place, agent, heard } = value
  if (!isRecord(place) || !text(place.machine)) return null
  if (!isRecord(agent) || !text(agent.name) || !isRecord(agent.subagentOf)) return null
  if (!text(agent.subagentOf.agentId) || !whole(agent.subagentOf.startedAt)) return null
  const environmentId = text(place.environmentId) ? place.environmentId : ''
  const chatId = text(place.chatId) ? place.chatId : ''
  const queued = isRecord(agent.subagentQueued) ? agent.subagentQueued : undefined
  // A chat that was never made can only be made from what it was to be started with.
  if (!chatId && !agent.subagentEnd && !isRecord(queued?.start)) return null
  const at = isRecord(heard) ? heard : {}
  const { summary, pullRequests, artifacts, ...rest } = value as unknown as ElsewhereThread
  const { subagentQueued: _waits, ...known } = agent as unknown as ElsewhereAgent
  // One that waits for what cannot be read would be begun again and again.
  const waits = isRecord(queued?.start) || text(queued?.resume)
  return {
    // What it holds beyond this was written by this file's own code, and is read by the same.
    ...rest,
    agent: { ...known, ...(waits ? { subagentQueued: queued as ElsewhereAgent['subagentQueued'] } : {}) },
    ...(isRecord(summary) ? { summary } : {}),
    ...(Array.isArray(pullRequests) ? { pullRequests } : {}),
    ...(Array.isArray(artifacts) ? { artifacts } : {}),
    place: { environmentId, chatId, machine: place.machine },
    heard: {
      seq: whole(at.seq) ? at.seq : 0,
      ...(text(at.generation) ? { generation: at.generation } : {}),
      from: whole(at.from) ? at.from : 0,
      ...(whole(at.to) ? { to: at.to } : {}),
      ...(at.cut === true ? { cut: true as const } : {}),
      ...(at.awaits === true ? { awaits: true as const } : {}),
    },
  }
}

/** How long a thread that was cut off is followed for its own server to send it on again. */
const SENT_ON_WITHIN_MS = 60 * 60_000
/** How long one that ran out of its plan's usage is followed for the same: longer than the longest limit, a week's. */
const LIMIT_LIFTS_WITHIN_MS = 8 * 24 * 60 * 60_000
/** How long one that ended is followed for what a person writes to it there. */
const WRITTEN_TO_WITHIN_MS = 24 * 60 * 60_000

/** Whether it is on its task, as far as was heard: started there, and not ended. */
export const onItsTask = ({ agent, place, gone }: ElsewhereThread): boolean =>
  place.chatId !== '' && !agent.subagentEnd && !gone

/**
 * Whether there may be more to hear of its task without anyone here asking for
 * it: it is on it, or it stopped in a way that its machine sends it on from by
 * itself (a usage limit that resets, its own server starting again in the
 * middle of the turn).
 */
export function mayGoOn(thread: ElsewhereThread, now: number): boolean {
  const end = thread.agent.subagentEnd
  if (!thread.place.chatId || thread.gone) return false
  if (!end) return true
  if (end.failure?.kind === 'usage_limit') return now - end.at < LIMIT_LIFTS_WITHIN_MS
  return thread.heard.cut === true && now - end.at < SENT_ON_WITHIN_MS
}

/** Whether its chat is looked at at all: a person may write to one that ended a while ago. */
export function isFollowed(thread: ElsewhereThread, now: number): boolean {
  const endedAt = thread.agent.subagentEnd?.at ?? now
  return mayGoOn(thread, now) || (thread.place.chatId !== '' && !thread.gone && now - endedAt < WRITTEN_TO_WITHIN_MS)
}

/**
 * What is left of one without the parts of its summary that every step of a
 * turn moves, and that its machine says again as soon as it is asked.
 */
function lasting({ summary, ...thread }: ElsewhereThread): string {
  if (!summary) return JSON.stringify(thread)
  const { updatedAt: _at, currentToolTitle: _step, lastAssistantTail: _tail, ...kept } = summary
  return JSON.stringify([thread, kept])
}

/**
 * Whether a change is only the next step of a turn that goes on, which can wait
 * to be written until something else changes. One that ended is written as it
 * is: the last words of its summary may be all that is known of its result.
 */
export const isPassing = (before: ElsewhereThread, next: ElsewhereThread): boolean =>
  !next.agent.subagentEnd && lasting(before) === lasting(next)
