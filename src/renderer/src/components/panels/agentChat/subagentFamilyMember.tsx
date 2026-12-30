import type { JSX } from 'react'

import type { AgentCli } from '../../../../../shared/workspace'
import { SubagentStatusWords, type StudioSubagent } from './chatSubagents'
import type { TranscriptToolEntry } from './conversationProjection'
import { LaneStatus } from './subagentStatus'

// What a chat's family is made of, and how one member of it stands. The agent's
// card draws a family at launch, so this imports nothing of the chat view, which
// reads the family (subagentFamily.tsx) and arrives in a chunk of its own
// (scripts/lint-startup-graph.mjs).

export type SubagentFamilyState = 'working' | 'waiting' | 'done' | 'failed' | 'stopped' | 'unknown'

export type SubagentFamilyMember = {
  /** Stable among its siblings. */
  key: string
  kind: 'chat' | 'lane'
  name: string
  /** The harness whose logo it wears. */
  cli: AgentCli | null
  state: SubagentFamilyState
  /** How it stands, in words, without a running clock; `SubagentFamilyStatus` adds that. */
  words: string
  /** Go into it, as a full chat. */
  open(): void
  /** Stop it, where it is at work and can be stopped from here; answers whether the stop was taken. */
  stop?: () => Promise<boolean>
  /** What `SubagentFamilyStatus` draws from. */
  source: { kind: 'chat'; subagent: StudioSubagent } | { kind: 'lane'; lane: TranscriptToolEntry }
}

export type SubagentFamilyParent = {
  name: string
  /** Whether it is the chat that the tab holds, or an agent between that chat and the one in view. */
  kind: 'main' | 'agent'
  /** The words for `kind`: "Main chat" or "Parent agent". */
  relation: string
  cli: AgentCli | null
  open(): void
}

/**
 * What a lane says of itself, for the agent in view being one: all there is, as
 * it has no record or session of its own. What it does not say is its parent's
 * to say, and is not said of it.
 */
export type SubagentFamilyLane = {
  name: string
  cli: AgentCli | null
  /** The model and effort its spawn asked for, in words; null where it ran on the conversation's own. */
  runsOn: string | null
  /** What it has spent so far; null before it says. */
  tokens: number | null
}

export type SubagentFamily = {
  parent: SubagentFamilyParent | null
  /** The agent in view, when that is a lane that has been read. */
  lane: SubagentFamilyLane | null
  children: readonly SubagentFamilyMember[]
  /** Older turns are not read yet, and may hold older children. */
  hasMore: boolean
  loadingEarlier: boolean
  loadEarlier(): void
}

export const NO_FAMILY: SubagentFamily = {
  parent: null,
  lane: null,
  children: [],
  hasMore: false,
  loadingEarlier: false,
  loadEarlier: () => undefined,
}

/** How a member stands, with its clock while it works. */
export function SubagentFamilyStatus({ member }: { member: SubagentFamilyMember }): JSX.Element {
  return member.source.kind === 'chat' ? (
    <SubagentStatusWords subagent={member.source.subagent} />
  ) : (
    <LaneStatus lane={member.source.lane} />
  )
}
