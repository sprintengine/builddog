import type { StudioArtifact, StudioProject } from '../../../packages/studio-protocol/src/public'
import type {
  ConversationSubagent,
  ConversationWirePullRequest,
} from '../../../packages/conversation-protocol/src/public'
import type { TranscriptEntry } from '../../../packages/conversation-timeline/src/public'
import { isAgentsMessage } from '../agent-message-heading'
import { copy } from '../copy'

// How a project's threads are listed, wherever they are: the project's Work tab
// on a computer and its sheet on the phone. A thread is in one of four groups, by
// what the person has to do about it, and says where it is in one line of its
// own agent's words: what it asks, the step it is on, or its pull request.
// Nothing here asks a model.

export const PROJECT_THREAD_GROUPS = ['waiting', 'working', 'review', 'done'] as const
export type ProjectThreadGroup = (typeof PROJECT_THREAD_GROUPS)[number]

/** What the list knows of a thread beside its row. */
export type ProjectThreadShown = {
  /** When it last saved an artifact. */
  artifactAt?: number
  /** When the person last wrote in the project's chat. */
  personAt?: number | null
}

const words = copy.projects.threads

const openPullRequest = (thread: Pick<ConversationSubagent, 'pullRequests'>): ConversationWirePullRequest | undefined =>
  thread.pullRequests?.find((each) => each.state === 'open')

/** One that needs the person before it can go on, though it is not asking a question. */
const signedOut = (thread: ConversationSubagent): boolean =>
  thread.status === 'failed' && thread.failure?.kind === 'auth_expired'

export function projectThreadGroup(thread: ConversationSubagent, shown: ProjectThreadShown = {}): ProjectThreadGroup {
  // One that an error stopped goes no further until the person says what to do.
  if (thread.status === 'needs_input' || thread.status === 'failed') return 'waiting'
  if (thread.status === 'queued' || thread.status === 'starting' || thread.status === 'working') return 'working'
  if (openPullRequest(thread)) return 'review'
  // What it made is to be looked at until the person has said something since.
  if (thread.status === 'completed' && shown.artifactAt !== undefined && shown.artifactAt > (shown.personAt ?? 0))
    return 'review'
  return 'done'
}

/** Where a pull request is, in words. */
export function pullRequestWords({ state, watch }: ConversationWirePullRequest): string {
  if (state === 'merged') return words.merged
  if (state === 'closed') return words.pullRequestClosed
  if (!watch) return words.pullRequestOpen
  if (watch.waitingOn === 'checks-failed') return words.checksFailed(watch.failedChecks ?? 1)
  return words.pullRequest[watch.waitingOn]
}

/** What a thread is at, whichever machine it is on. */
export function projectThreadState(thread: ConversationSubagent, shown: ProjectThreadShown = {}): string {
  if (signedOut(thread)) return words.signIn
  switch (thread.status) {
    case 'needs_input':
      return thread.waitingFor ?? words.needsYou
    case 'queued':
      return words.queued
    case 'starting':
      return words.starting
    case 'working': {
      const { tasks } = thread
      if (!tasks) return words.working
      return tasks.current
        ? words.step(tasks.current, tasks.done, tasks.total)
        : words.tasksDone(tasks.done, tasks.total)
    }
  }
  if (thread.status === 'failed') return words.failed
  const open = openPullRequest(thread)
  if (open) return pullRequestWords(open)
  if (thread.status === 'stopped') return words.stopped
  if (thread.pullRequests?.some((each) => each.state === 'merged')) return words.merged
  return projectThreadGroup(thread, shown) === 'review' ? words.lookAtIt : words.done
}

/**
 * Where a thread is, in one line. One on another machine says which, and when
 * the project's server can't reach that machine, that this is what it last heard.
 */
export function projectThreadLine(thread: ConversationSubagent, shown: ProjectThreadShown = {}): string {
  return onItsMachine(thread, projectThreadState(thread, shown))
}

/**
 * What a list says under a thread's name: what it is doing, asks or was stopped
 * by. Null for one that is done, which has no more to say than its name.
 */
export function projectThreadRowLine(thread: ConversationSubagent): string | null {
  if (thread.status === 'completed') return null
  return onItsMachine(thread, thread.status === 'stopped' ? words.stopped : projectThreadState(thread))
}

function onItsMachine({ elsewhere }: ConversationSubagent, state: string): string {
  if (!elsewhere) return state
  return (elsewhere.away ? words.machineAway : words.onMachine)(elsewhere.machine, state)
}

/** The threads by group, those that moved last first within one. Those that wait their turn come after, in turn. */
export function groupProjectThreads(
  threads: readonly ConversationSubagent[],
  shownOf: (thread: ConversationSubagent) => ProjectThreadShown = () => ({}),
): Record<ProjectThreadGroup, ConversationSubagent[]> {
  const groups: Record<ProjectThreadGroup, ConversationSubagent[]> = { waiting: [], working: [], review: [], done: [] }
  const movedAt = (thread: ConversationSubagent) => thread.endedAt ?? thread.roundStartedAt ?? thread.startedAt
  const queued = (thread: ConversationSubagent) => (thread.status === 'queued' ? 1 : 0)
  for (const thread of [...threads].sort(
    (a, b) => queued(a) - queued(b) || (queued(a) ? movedAt(a) - movedAt(b) : movedAt(b) - movedAt(a)),
  ))
    groups[projectThreadGroup(thread, shownOf(thread))].push(thread)
  return groups
}

/** An artifact of the project, and the chat that made it. */
export type MadeInProject = {
  artifact: StudioArtifact
  /** The project's own agent, or the thread that made it. */
  agentId: string
  /** The thread's name; null for the project's own agent. */
  thread: string | null
}

export type ProjectNow = {
  threads: readonly ConversationSubagent[]
  groups: Record<ProjectThreadGroup, ConversationSubagent[]>
  shownOf: (thread: Pick<ConversationSubagent, 'agentId'>) => ProjectThreadShown
  /** Newest change first. */
  artifacts: readonly MadeInProject[]
}

const madeAt = (artifact: StudioArtifact): number => artifact.versions[0]?.at ?? 0

/**
 * When the person last wrote, by the messages of a chat that they sent
 * themselves. One that another agent sent and that waited for a turn to end
 * says so only in its words. Where none of the messages read is theirs and there are `earlier`
 * ones, it was before the first of these, so that is the time given: threads
 * report back for days without a word from the person, and what they had seen
 * long ago must not ask to be looked at again.
 */
export function lastPersonAt(entries: readonly TranscriptEntry[], earlier = false): number | null {
  const last = entries.findLast(
    (entry) => entry.kind === 'user' && entry.origin?.kind !== 'studio' && !isAgentsMessage(entry.text),
  )
  if (last?.kind === 'user') return last.createdAt ?? null
  if (!earlier) return null
  const first = entries.find((entry) => 'createdAt' in entry && entry.createdAt !== undefined)
  return first && 'createdAt' in first ? (first.createdAt ?? null) : null
}

/** What a project has going on, from its threads and what each of its chats has saved. */
export function projectNow(input: {
  /** The project's own agent. */
  agentId: string
  threads: readonly ConversationSubagent[]
  /** A chat's artifacts, by its agent; null or absent until they are known. */
  savedBy: (agentId: string) => readonly StudioArtifact[] | null | undefined
  /** When the person last wrote in the project's chat. */
  personAt: number | null
}): ProjectNow {
  const { agentId, threads, savedBy, personAt } = input
  const artifacts = [{ agentId, title: null }, ...threads]
    .flatMap((chat) =>
      (savedBy(chat.agentId) ?? []).map((artifact) => ({ artifact, agentId: chat.agentId, thread: chat.title })),
    )
    .sort((a, b) => madeAt(b.artifact) - madeAt(a.artifact))
  const shownOf = (thread: Pick<ConversationSubagent, 'agentId'>): ProjectThreadShown => {
    const newest = artifacts.find((each) => each.agentId === thread.agentId)
    return { personAt, ...(newest ? { artifactAt: madeAt(newest.artifact) } : {}) }
  }
  return { threads, groups: groupProjectThreads(threads, shownOf), shownOf, artifacts }
}

/** One of the few counts that stand for the whole list where there is no room for it. */
export type ProjectCount = {
  id: 'waiting' | 'working' | 'review' | 'artifacts' | 'routines'
  label: string
  /** What the first of them runs on, for its logo. */
  providerId?: string
}

/** Routines are counted only when nothing else is, so that a project with routines alone still has a way to its details. */
export function projectCountsOf(
  { groups, artifacts }: Pick<ProjectNow, 'groups' | 'artifacts'>,
  routines = 0,
): ProjectCount[] {
  const of = (id: Exclude<ProjectThreadGroup, 'done'>, label: (count: number) => string): ProjectCount[] => {
    const [first] = groups[id]
    return first ? [{ id, label: label(groups[id].length), providerId: first.providerId }] : []
  }
  const counts: ProjectCount[] = [
    ...of(
      'waiting',
      groups.waiting.some((each) => each.status === 'failed') ? words.counts.needYou : words.counts.questions,
    ),
    ...of('working', words.counts.working),
    ...of('review', words.counts.review),
    ...(artifacts.length ? [{ id: 'artifacts' as const, label: words.counts.artifacts(artifacts.length) }] : []),
  ]
  return counts.length || !routines ? counts : [{ id: 'routines', label: words.counts.routines(routines) }]
}

/** A project as a client lists it, with the way that the client reaches its server. */
type ProjectWithThreads = Pick<StudioProject, 'chatId' | 'agentId' | 'threadsElsewhere'>

const threadAddress = (environmentId: string, id: string): string => `${environmentId}:${id}`

/** Whether a chat of a machine is one of these threads, by its id or by one of its agents'. */
export const isThreadElsewhere = (
  threads: ReadonlySet<string>,
  environmentId: string | null,
  chatId: string,
  agentIds: readonly string[],
): boolean =>
  environmentId !== null &&
  threads.size > 0 &&
  [chatId, ...agentIds].some((id) => threads.has(threadAddress(environmentId, id)))

/**
 * The threads of these projects on another machine, for `isThreadElsewhere`.
 * Each is an ordinary chat where it runs, so whatever joins the machines'
 * chats into one list leaves these out: their project lists them. A thread is
 * held by its agent as well as by its chat, whose id the project hears a
 * moment after the machine lists the chat.
 */
export function threadsElsewhereOf(
  projects: readonly Pick<StudioProject, 'threadsElsewhere'>[] | undefined,
): ReadonlySet<string> {
  const addresses = new Set<string>()
  for (const project of projects ?? [])
    for (const { environmentId, chatId, agentId } of project.threadsElsewhere ?? []) {
      if (chatId) addresses.add(threadAddress(environmentId, chatId))
      addresses.add(threadAddress(environmentId, agentId))
    }
  return addresses
}

/**
 * The project that has a chat of another machine among its threads, and the
 * thread's agent. A thread whose chat the project has not heard of yet is known
 * by its agent. Null for any other chat, and for a project that has no chat to
 * open the thread beside.
 */
export function projectOfThreadElsewhere<P extends ProjectWithThreads>(
  projects: readonly P[],
  chat: { environmentId: string | null; chatId: string; agentId?: string | null },
): { project: P & { chatId: string; agentId: string }; agentId: string } | null {
  for (const project of projects) {
    const thread = project.threadsElsewhere?.find(
      (each) =>
        (each.chatId ? each.chatId === chat.chatId : each.agentId === chat.agentId) &&
        (chat.environmentId === null || each.environmentId === chat.environmentId),
    )
    if (thread && project.chatId && project.agentId)
      return { project: { ...project, chatId: project.chatId, agentId: project.agentId }, agentId: thread.agentId }
  }
  return null
}
