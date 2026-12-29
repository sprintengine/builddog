import type {
  ConversationSubagent,
  ConversationWirePullRequest,
} from '../../../packages/conversation-protocol/src/public'
import { copy } from '../copy'

// How a project's threads are listed, wherever they are: the project's card on
// a computer and its page on the phone. A thread is in one of four groups, by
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
  if (thread.status === 'needs_input' || signedOut(thread)) return 'waiting'
  if (thread.status === 'queued' || thread.status === 'starting' || thread.status === 'working') return 'working'
  if (openPullRequest(thread)) return 'review'
  // What it made is to be looked at until the person has said something since.
  if (thread.status === 'completed' && shown.artifactAt !== undefined && shown.artifactAt > (shown.personAt ?? 0))
    return 'review'
  return 'done'
}

function pullRequestLine(pullRequest: ConversationWirePullRequest): string {
  const { watch } = pullRequest
  if (!watch) return words.pullRequestOpen
  if (watch.waitingOn === 'checks-failed') return words.checksFailed(watch.failedChecks ?? 1)
  return words.pullRequest[watch.waitingOn]
}

/** Where a thread is, in one line. */
export function projectThreadLine(thread: ConversationSubagent, shown: ProjectThreadShown = {}): string {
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
  const open = openPullRequest(thread)
  if (open) return pullRequestLine(open)
  if (thread.status === 'failed') return words.failed
  if (thread.status === 'stopped') return words.stopped
  if (thread.pullRequests?.some((each) => each.state === 'merged')) return words.merged
  return projectThreadGroup(thread, shown) === 'review' ? words.lookAtIt : words.done
}

/** The threads by group, those that moved last first within one. */
export function groupProjectThreads(
  threads: readonly ConversationSubagent[],
  shownOf: (thread: ConversationSubagent) => ProjectThreadShown = () => ({}),
): Record<ProjectThreadGroup, ConversationSubagent[]> {
  const groups: Record<ProjectThreadGroup, ConversationSubagent[]> = { waiting: [], working: [], review: [], done: [] }
  const movedAt = (thread: ConversationSubagent) => thread.endedAt ?? thread.roundStartedAt ?? thread.startedAt
  for (const thread of [...threads].sort((a, b) => movedAt(b) - movedAt(a)))
    groups[projectThreadGroup(thread, shownOf(thread))].push(thread)
  return groups
}
