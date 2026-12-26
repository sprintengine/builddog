import type { TranscriptToolEntry } from './conversationProjection'
import { laneAgentState } from './subagentStatus'
import { asRecord } from '../../../../../shared/records'
import { copy } from '../../../../../shared/copy'

// Whether a person can write to an agent a chat's CLI spawned. The box is drawn
// only where a message really arrives, and everywhere else there is no box at
// all, only a bar sending the person to the parent (owner ruling 2026-11-07): a
// box that fails, sits disabled or quietly does nothing is the thing ruled out.
//
// What was proven, with the real Claude Code SDK, asking the parent to use
// SendMessage to the agent's task id: a running background agent, named or not,
// a foreground agent moved to the background first, a nested agent, an Explore
// agent, a finished agent (it is resumed), a finished agent after the CLI
// process restarted, and a finished nested agent, in the same run and after a
// restart, all received the message. An agent the person stopped did
// not: the CLI refuses it as cancelled. Nothing proved a failed agent, or one
// whose end was never recorded, so those get the bar too.

/** `readOnly`: nothing here can be messaged, so the parent is not the way round it either. */
export type SubagentDelivery = { kind: 'box' } | { kind: 'bar'; why: string; readOnly?: true }

export type LaneDeliveryFacts = {
  /** This view may drive the chat: false for a pairing that may only follow it. */
  operate: boolean
  /**
   * The chat's provider relays a message to an agent
   * (`capabilities.messageSubagent`). Undefined where nothing has said: a chat
   * at rest on a paired machine is listed without what it can do.
   */
  providerRelays: boolean | undefined
  /** The transport can ask: false for a machine older than `conversation-agent-message`. */
  transportRelays: boolean
  /** The harness, in words, for saying it cannot. */
  harnessName: string
  /** The paired machine the chat runs on, where it does. */
  machineName?: string
}

export function laneDelivery(lane: TranscriptToolEntry, facts: LaneDeliveryFacts): SubagentDelivery {
  if (!facts.operate)
    return { kind: 'bar', why: copy.panels.agentChat.subagentDelivery.thisPairingLetsYouRead, readOnly: true }
  if (!facts.transportRelays)
    return {
      kind: 'bar',
      why: facts.machineName
        ? copy.panels.agentChat.subagentDelivery.needsUpdatingBeforeAMessage(facts.machineName)
        : copy.panels.agentChat.subagentDelivery.thisWindowCannotPassA,
    }
  if (facts.providerRelays === undefined)
    return { kind: 'bar', why: copy.panels.agentChat.subagentDelivery.theMainChatIsAt }
  if (!facts.providerRelays)
    return { kind: 'bar', why: copy.panels.agentChat.subagentDelivery.hasNoWayToPass(facts.harnessName) }
  if (lane.agent?.canContinue === false)
    return { kind: 'bar', why: copy.panels.agentChat.subagentDelivery.saysItCannotBeContinued(facts.harnessName) }
  // Reported only once it starts, and a call waiting on the person has not.
  if (!lane.agent?.taskId)
    return {
      kind: 'bar',
      why:
        lane.status === 'running'
          ? copy.panels.agentChat.subagentDelivery.itHasNotStartedYet
          : copy.panels.agentChat.subagentDelivery.gaveNoWayToReach(facts.harnessName),
    }
  if (lane.outputStatus === 'declined')
    return { kind: 'bar', why: copy.panels.agentChat.subagentDelivery.itWasDeclinedBeforeIt }
  switch (laneAgentState(lane)) {
    case 'working':
    case 'done':
      return { kind: 'box' }
    case 'stopped':
      return { kind: 'bar', why: copy.panels.agentChat.subagentDelivery.itWasStoppedAndA }
    case 'failed':
      return { kind: 'bar', why: copy.panels.agentChat.subagentDelivery.itFailedAndNothingSays }
    case 'unknown':
      return { kind: 'bar', why: copy.panels.agentChat.subagentDelivery.howItEndedWasNever }
  }
}

/** What became of the message `sent` at `at`, read off the call the parent made to pass it on. */
export type LaneSentOutcome = { state: 'passed' } | { state: 'refused'; why: string }

function refusalOf(output: string | undefined): string | null {
  if (!output) return null
  try {
    const answer = JSON.parse(output) as { success?: unknown; message?: unknown }
    if (answer.success !== false) return null
    return typeof answer.message === 'string'
      ? answer.message
      : copy.panels.agentChat.subagentDelivery.theAgentCouldNotBe
  } catch {
    return null
  }
}

/**
 * Each message written to `lane`, by when it was sent, with what the parent's
 * call to pass it on answered. The parent is a model, so nothing guarantees the
 * call: a message with no refusal reads as passed on, which is all that can be
 * said of it.
 */
export function laneSentOutcomes(
  lane: TranscriptToolEntry,
  parentTools: readonly TranscriptToolEntry[],
): Map<number, LaneSentOutcome> {
  const outcomes = new Map<number, LaneSentOutcome>()
  const taskId = lane.agent?.taskId
  const calls = parentTools.filter((tool) => tool.name === 'SendMessage' && asRecord(tool.input)?.to === taskId)
  for (const message of lane.sent ?? []) {
    const call = calls.find((tool) => (tool.startedAt ?? 0) >= message.at)
    const why = refusalOf(typeof call?.output === 'string' ? call.output : undefined)
    outcomes.set(message.at, why === null ? { state: 'passed' } : { state: 'refused', why })
  }
  return outcomes
}
