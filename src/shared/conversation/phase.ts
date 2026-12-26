import type { ConversationSessionSummary } from '../conversation-runtime'
import { backgroundTasksWakeAgent } from './backgroundTasks'

import type { ConversationPhase } from '../../../packages/conversation-protocol/src/public'

export type { ConversationPhase }

/**
 * A turn's phase, counting what the chat still has working once the turn is
 * over. Background agents keep working after the turn that launched them
 * ends, and a monitor will wake the agent again: the chat is not done with
 * either. The one rule both a chat's summary here and a paired machine's
 * listed chat (its `phase` beside its `backgroundWork`) are read by.
 */
export function phaseWithBackgroundWork(phase: ConversationPhase, backgroundWork: boolean): ConversationPhase {
  return backgroundWork && (phase === 'completed' || phase === 'idle') ? 'running' : phase
}

/** Whether a chat has background agents, or a monitor that will wake it, at work: not a server its agent left running. */
export function conversationBackgroundWork(
  summary: Pick<ConversationSessionSummary, 'backgroundAgents' | 'backgroundTasks'>,
): boolean {
  return Boolean(summary.backgroundAgents) || backgroundTasksWakeAgent(summary.backgroundTasks)
}

export function conversationSummaryPhase(summary: ConversationSessionSummary): ConversationPhase {
  return phaseWithBackgroundWork(summary.phase ?? statusPhase(summary), conversationBackgroundWork(summary))
}

/** Whether a phase is the agent at work: what a sidebar row's working mark and its count are drawn for. */
export function conversationPhaseWorking(phase: ConversationPhase): boolean {
  return phase === 'running' || phase === 'starting'
}

function statusPhase({ status }: ConversationSessionSummary): ConversationPhase {
  if (status === 'awaiting_approval') return 'waiting_for_approval'
  if (status === 'active') return 'running'
  if (status === 'stopped') return 'completed'
  return status === 'ready' ? 'idle' : status
}

/** A turn starting, running, or stopped on the person. */
function phaseHoldsTurn(phase: ConversationPhase): boolean {
  return conversationPhaseWorking(phase) || phase === 'waiting_for_approval' || phase === 'waiting_for_input'
}

/**
 * Whether stopping the chat now would cut a turn short: one starting, running
 * (background agents included), or stopped on a question or an approval. What
 * a quit asks about; a finished, failed or resting chat loses nothing.
 */
export function conversationTurnInProgress(summary: ConversationSessionSummary): boolean {
  return phaseHoldsTurn(conversationSummaryPhase(summary))
}

/**
 * Whether the chat has a turn of its own open: starting, running, or stopped
 * on a question or an approval. Unlike `conversationTurnInProgress` it does
 * not count the background agents and monitors a finished turn left running:
 * the runtime takes a new message while only those work, so a message waiting
 * for the turn to end (a queued or scheduled one) goes then, rather than
 * waiting out a monitor that may watch CI for an hour. Nor does it count a
 * question that the agent did not wait for. That one keeps the chat's phase at
 * `waiting_for_input` after its turn, until the person answers or dismisses it.
 */
export function conversationTurnOpen(summary: ConversationSessionSummary): boolean {
  const phase = summary.phase ?? statusPhase(summary)
  // A question that holds a turn up has the status `awaiting_approval`.
  if (phase === 'waiting_for_input' && summary.status === 'ready') return false
  return phaseHoldsTurn(phase)
}

/**
 * Whether ending a chat session's processes now would lose work: a turn
 * starting, running or stopped on a person's answer, or an agent or monitor
 * it launched still working in the background, whatever its parent's phase
 * says (it goes on while the parent waits on the person, or after the
 * parent's turn failed). A stopped session has no processes left to end. What a Settle
 * asked for from another device or an agent waits on (`conversation.settle`):
 * the window that carries out a settle made elsewhere ends the chat's
 * processes, and the work with them.
 */
export function conversationSessionWorking(summary: ConversationSessionSummary): boolean {
  if (summary.status === 'stopped') return false
  return conversationBackgroundWork(summary) || conversationTurnInProgress(summary)
}

/**
 * Whether an agent terminal is mid-turn, in a process still there to run it:
 * a stamp of `working` outlives a pty that was suspended or killed mid-turn,
 * so it counts only while the process is alive.
 *
 * One launched with a message that it has not started on yet counts too, since
 * ending it would lose the message. One that has been asked nothing sits idle at
 * an empty prompt and does not. The window's Settle and Snooze and the server's
 * both ask this, so a button is never offered that the server then refuses.
 */
export function terminalAgentWorking(session: {
  processAlive: boolean
  activity?: { kind: string }
  firstMessagePending?: boolean
}): boolean {
  return session.processAlive && (session.activity?.kind === 'working' || session.firstMessagePending === true)
}
