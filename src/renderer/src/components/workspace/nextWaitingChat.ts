import type { ConversationSessionSummary } from '../../../../shared/conversation-runtime'
import { conversationSummaryPhase } from '../../../../shared/conversation/phase'
import type { TerminalSessionSnapshot } from '../../../../shared/ipc/terminal'
import { remoteRowActivity } from './otherMachines/remoteSessionsModel'
import type { RailChat } from './sidebar/railChats'
import type { WorkspaceActivity } from './workspaceManagerHelpers'

// "Go to next chat that needs you" (`chat.nextWaiting`): which chats wait on
// the person, in the order one press after another visits them.
//
// The chats are the ones the Home badge counts as waiting: blocked on a
// question or an approval, then a turn that failed. Blocked chats come first
// because their agents can do nothing until answered; a failed one has
// stopped either way. Within each, the longest-waiting comes first: it has
// cost the most idle agent time, and the order holds still while the person
// works through it. The sidebar's own order would not — answering a chat
// moves it to the top of its project.

/** When a chat started waiting on the person; the earliest of its agents'. */
function waitingSince(
  workspaceId: string,
  activity: WorkspaceActivity,
  terminalSessions: readonly TerminalSessionSnapshot[],
  conversationSessions: readonly ConversationSessionSummary[],
): number {
  let since = Number.POSITIVE_INFINITY
  for (const session of terminalSessions) {
    if (session.workspaceId !== workspaceId || session.kind !== 'agent') continue
    if (activity === 'needs-input' && session.processAlive && session.agentState?.phase === 'awaiting_input') {
      since = Math.min(since, session.agentState.since)
    }
    if (activity === 'failed' && session.activity.kind === 'failed') since = Math.min(since, session.activity.at)
  }
  for (const summary of conversationSessions) {
    if (summary.workspaceId !== workspaceId) continue
    const phase = conversationSummaryPhase(summary)
    // When the request that stopped it was made. `updatedAt` is only for a
    // server too old to say: it also moves on a model or permission change.
    if (activity === 'needs-input' && (phase === 'waiting_for_approval' || phase === 'waiting_for_input')) {
      since = Math.min(since, summary.waitingSince ?? summary.updatedAt)
    }
    if (activity === 'failed' && phase === 'failed') {
      since = Math.min(since, summary.lastTurnEndedAt ?? summary.updatedAt)
    }
  }
  return since
}

/**
 * What another machine's chat waits on, as its row says it, and since when:
 * its machine lists each agent's state, and no session here stands for one.
 * Null for one that does not wait, that is settled or asleep, or whose machine
 * cannot be reached (`RailChat.passedOver`). A project's thread waits only
 * while it is blocked, as the Home badge counts it (`chatsWantingYou`).
 */
function waitingThere(chat: RailChat): { activity: 'needs-input' | 'failed'; since: number } | null {
  const { conversation } = chat
  if (!conversation || chat.passedOver) return null
  const activity = remoteRowActivity(conversation)
  if (activity !== 'needs-input' && activity !== 'failed') return null
  if (activity === 'failed' && conversation.threadElsewhere) return null
  const times = conversation.agents
    .filter((agent) => (activity === 'failed' ? agent.phase === 'failed' : agent.activity === 'needs-input'))
    .map((agent) => (activity === 'failed' ? agent.lastTurnEndedAt : null) ?? agent.since ?? Number.POSITIVE_INFINITY)
  return { activity, since: Math.min(...times) }
}

/**
 * The chats waiting on the person, in visiting order: blocked ones, then
 * failed ones, each longest-waiting first, whichever machine each is on.
 * `chats` is this window's chats in the sidebar's order, which breaks ties (a
 * chat whose wait has no timestamp sorts after those that do).
 */
export function chatsWaitingOnYou(input: {
  chats: readonly RailChat[]
  activityByWorkspaceId: Readonly<Record<string, WorkspaceActivity>>
  /** The chats here that are another machine's project's threads, which wait only while they are blocked. */
  threadsHere: ReadonlySet<string>
  terminalSessions: readonly TerminalSessionSnapshot[]
  conversationSessions: readonly ConversationSessionSummary[]
}): RailChat[] {
  const rank = { 'needs-input': 0, failed: 1 } as const
  const waitingHere = (workspaceId: string) => {
    const activity = input.activityByWorkspaceId[workspaceId]
    if (activity !== 'needs-input' && activity !== 'failed') return null
    if (activity === 'failed' && input.threadsHere.has(workspaceId)) return null
    return { activity, since: waitingSince(workspaceId, activity, input.terminalSessions, input.conversationSessions) }
  }
  return input.chats
    .flatMap((chat, index) => {
      const waiting = chat.conversation ? waitingThere(chat) : waitingHere(chat.key)
      return waiting ? [{ chat, group: rank[waiting.activity], since: waiting.since, index }] : []
    })
    .sort((a, b) => a.group - b.group || compareTimes(a.since, b.since) || a.index - b.index)
    .map((entry) => entry.chat)
}

/** Earlier first; two waits with no time on them are equal (`Infinity - Infinity` is not a number). */
const compareTimes = (a: number, b: number): number => (a === b ? 0 : a - b)

/**
 * The chat one press goes to: the one after the chat on screen (by its layer)
 * in the waiting order, wrapping round, or the first when the chat on screen
 * is not waiting. Null when no chat but the one on screen is waiting.
 */
export function nextWaitingChat(waiting: readonly RailChat[], onScreenLayerId: string | null): RailChat | null {
  const at = onScreenLayerId ? waiting.findIndex((chat) => chat.layerId === onScreenLayerId) : -1
  if (at === -1) return waiting[0] ?? null
  if (waiting.length === 1) return null
  return waiting[(at + 1) % waiting.length] ?? null
}
