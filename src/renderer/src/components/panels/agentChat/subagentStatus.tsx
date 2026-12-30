// Where a spawned agent stands, as its lane and the agent's card show it: the
// model's mark beside it and the words that say working, done, failed or
// stopped. The mark says who, so the words have to say how it is doing.

import { createContext, useContext, type JSX } from 'react'
import { isProjectsAgent, useProjectAround } from '../../projects/projectsModel'
import { TruncatedText, type AgentGlyphState } from '../../ui'
import { useConversationLinkContext } from './conversationLinks'
import type { TranscriptToolEntry } from './conversationProjection'
import { flattenToolEntries, subagentLaneLabel, toolObject } from './conversationTimeline'
import { LiveElapsed } from './liveElapsed'
import { formatStepDuration } from './stepDuration'
import { SubagentIcon, useLaneParentCli } from './subagentIcon'
import { subagentResultPreview, subagentRunsOn } from './subagentResult'
import { openSubagentList, useOpenSubagent, useSubagentDepth } from './subagentViewStack'
import { ToolKindGlyph } from './toolRows/ToolKindGlyph'
import { formatTokenCount } from '../../../utils/tokenFormat'
import { useSizeAttributes, type SizeAttributes } from '../../../hooks/useSizeAttributes'
import { asRecord } from '../../../../../shared/records'
import { copy } from '../../../../../shared/copy'

/** The glyph state of the agent a lane spawned. */
export function laneAgentState(tool: TranscriptToolEntry): AgentGlyphState {
  if (tool.status === 'running') return 'working'
  if (tool.agent?.state === 'failed' || tool.outputStatus === 'error') return 'failed'
  if (tool.agent?.state === 'stopped' || tool.outputStatus === 'stopped' || tool.outputStatus === 'declined')
    return 'stopped'
  if (tool.agent?.state === 'unknown') return 'unknown'
  return 'done'
}

/**
 * What the agent was sent to do: the spawning call's summary, else the short
 * description the call gave it (the model writes one for every agent), else
 * the one the agent reported when it started.
 */
export function laneTask(tool: TranscriptToolEntry): string {
  const summary = toolObject(tool)
  if (summary) return summary
  const described = asRecord(tool.input)?.description
  return (typeof described === 'string' && described.trim()) || tool.agent?.description || ''
}

/** What to call an agent where it stands alone: what it was sent to do, else its kind. */
export function laneName(tool: TranscriptToolEntry): string {
  return laneTask(tool) || subagentLaneLabel(tool)
}

/** What a running agent is doing now: its own summary, else the tool it used last. */
function laneNow({ agent }: TranscriptToolEntry): string | undefined {
  return (
    agent?.progressSummary ??
    (agent?.lastToolName ? copy.panels.agentChat.subagentStatus.using(agent.lastToolName) : undefined)
  )
}

/** How long the agent ran: from its spawn to its end, or what it reported. */
export function laneDurationMs(tool: TranscriptToolEntry): number | undefined {
  if (tool.startedAt !== undefined && tool.completedAt !== undefined)
    return Math.max(0, tool.completedAt - tool.startedAt)
  return tool.agent?.usage?.durationMs || undefined
}

/**
 * How a settled agent ended, in words: "Done in 1m 29s", "Failed after 9s",
 * "Stopped", or "Ran in the background" for one whose end was never recorded.
 * Undefined while it runs, when the caller shows the live elapsed time.
 */
export function laneOutcomeWords(tool: TranscriptToolEntry): string | undefined {
  const state = laneAgentState(tool)
  if (state === 'working') return undefined
  const words = copy.panels.agentChat.subagentStatus
  if (state === 'unknown') return words.ranInTheBackground
  const duration = laneDurationMs(tool)
  const took = duration !== undefined ? formatStepDuration(duration) : undefined
  if (tool.outputStatus === 'declined') return words.declined
  if (state === 'failed') return words.failed(took)
  if (state === 'stopped') return words.stopped(took)
  return words.done(took)
}

/**
 * The mark beside an agent: the harness doing the work, here the chat's own,
 * since a lane in its transcript was spawned by that CLI. A chat whose CLI is
 * not known yet (one on a paired machine, until its machine lists it) has the
 * agent kind glyph.
 */
export function LaneGlyph({ tool, className }: { tool: TranscriptToolEntry; className?: string }): JSX.Element {
  const cli = useLaneParentCli()
  const failed = laneAgentState(tool) === 'failed'
  if (cli) return <SubagentIcon cli={cli} className={`icon-sm shrink-0 ${className ?? ''}`} />
  return (
    <span
      className={`flex shrink-0 ${failed ? 'text-[color:var(--tone-error)]' : 'text-[color:var(--text-subtle)]'} ${className ?? ''}`}
    >
      <ToolKindGlyph kind="subagent" />
    </span>
  )
}

// What each kind of agent is for, as the session's provider described them
// ('Explore' → "Fast agent specialized for exploring codebases…"). Provided
// by the chat around its timeline.
const SubagentTypesContext = createContext<Record<string, string>>({})
export const SubagentTypesProvider = SubagentTypesContext.Provider

// Stops one running agent of this chat by its lane, answering whether the chat
// took the stop (the lane itself ends when the agent reports it stopped). Null
// where a lane offers no Stop: a read-only view, a machine from before it took
// a sub-agent's stop, or a provider that can only stop the whole turn.
const SubagentStopContext = createContext<((laneId: string) => Promise<boolean>) | null>(null)
export const SubagentStopProvider = SubagentStopContext.Provider

export function useStopSubagent(): ((laneId: string) => Promise<boolean>) | null {
  return useContext(SubagentStopContext)
}

// Said for the agents every Claude session has, when the session has not (yet)
// described them itself.
const BUILT_IN_AGENT_TYPES: Record<string, string> = {
  Explore: copy.panels.agentChat.subagentStatus.aReadOnlyHelperThat,
  Plan: copy.panels.agentChat.subagentStatus.aReadOnlyHelperThat2,
  'general-purpose': copy.panels.agentChat.subagentStatus.aHelperThatTakesOn,
}

/** What an agent of this type is for, in a sentence, when anything says. */
function useSubagentTypeDescription(type: string | undefined): string | undefined {
  const described = useContext(SubagentTypesContext)
  if (!type) return undefined
  const text = described[type] ?? BUILT_IN_AGENT_TYPES[type]
  if (!text) return undefined
  // A provider's description is written for the model choosing an agent and
  // runs long; its first sentence says what the agent is.
  const sentence = /^[\s\S]*?[.!?](?=\s|$)/u.exec(text.trim())?.[0] ?? text.trim()
  return sentence.length > 180 ? `${sentence.slice(0, 179).trimEnd()}…` : sentence
}

export function formatTokens(count: number): string {
  return copy.panels.agentChat.subagentStatus.tokens(formatTokenCount(count))
}

/**
 * The card an agent's glyph and name open on hover: which agent, how it is
 * doing, what it was sent to do, what kind of helper it is, and what it is
 * doing right now or why it ended.
 */
export function AgentCardContent({ tool, running }: { tool: TranscriptToolEntry; running: boolean }): JSX.Element {
  const description = useSubagentTypeDescription(tool.subagentType)
  const task = laneTask(tool)
  const outcome = laneOutcomeWords(tool)
  const now = laneNow(tool)
  const steps = tool.agent?.usage?.toolUses ?? flattenToolEntries(tool.children ?? []).length
  const tokens = tool.agent?.usage?.totalTokens
  // What it was asked to run on leads, when the call set it: the lane's own
  // line says it only once the agent has finished.
  const footer = [
    subagentRunsOn(tool),
    steps ? copy.panels.agentChat.subagentStatus.steps(steps) : null,
    tokens ? formatTokens(tokens) : null,
  ]
    .filter(Boolean)
    .join(' · ')
  return (
    <>
      <span className="block font-medium text-[color:var(--text-strong)]">
        {subagentLaneLabel(tool)} · {running ? copy.panels.agentChat.subagentStatus.working : outcome}
      </span>
      {task ? <span className="block text-[color:var(--text-default)]">{task}</span> : null}
      {description ? <span className="block">{description}</span> : null}
      {running && now ? (
        <span className="block">
          {copy.panels.agentChat.subagentStatus.now}
          {now}
        </span>
      ) : null}
      {!running && tool.agent?.error ? (
        <span className="block text-[color:var(--tone-error)]">{tool.agent.error}</span>
      ) : null}
      {footer ? <span className="block text-[color:var(--text-subtle)]">{footer}</span> : null}
    </>
  )
}

// An agent's first line, in a summary that marks itself narrow by its own
// width (`data-narrow`). A pane is usually narrow, so below 320px the words
// that would squeeze the name drop to their own line, rather than the name
// running out of the row or a badge shrinking under its text.
const AGENT_LINE_CLASS =
  'flex min-w-0 items-center gap-2 group-data-narrow/lane:flex-wrap group-data-narrow/lane:gap-y-0.5'
const AGENT_NAME_CLASS = 'min-w-0 truncate group-data-narrow/lane:flex-1'
const LANE_SIZES: SizeAttributes = { 'data-narrow': ({ width }) => width < 320 }

/**
 * How an agent is doing: working and for how long, or how it ended. With
 * `saysNow`, what it is doing now too, for a place with no line of its own for it.
 */
export function LaneStatus({ lane, saysNow = false }: { lane: TranscriptToolEntry; saysNow?: boolean }): JSX.Element {
  const now = saysNow ? laneNow(lane) : undefined
  if (lane.status === 'running')
    return (
      <span className="text-[color:var(--accent-primary)]">
        {copy.panels.agentChat.subagentStatus.working}
        {lane.startedAt !== undefined ? ' · ' : ''}
        {lane.startedAt !== undefined ? <LiveElapsed startedAt={lane.startedAt} /> : null}
        {now ? (
          <span className="text-[color:var(--text-muted)] group-data-narrow/band:hidden">
            {' · '}
            {now}
          </span>
        ) : null}
      </span>
    )
  return (
    <span className={lane.outputStatus === 'error' ? 'text-[color:var(--tone-error)]' : undefined}>
      {laneOutcomeWords(lane)}
    </span>
  )
}

/**
 * One agent at a glance, as the chat's agent cards draw it: who it is and what it was sent to do, how it is doing, and under
 * that what it is doing now or the first line of what it found. The caller
 * supplies the pressable box around it.
 */
export function AgentLaneSummary({ lane }: { lane: TranscriptToolEntry }): JSX.Element {
  const running = lane.status === 'running'
  const task = laneTask(lane)
  const detail = running ? laneNow(lane) : lane.agent?.error || subagentResultPreview(lane.output)
  // What the agent has spent so far, live while it works, under its status so
  // agents can be compared down the list, after the model and effort the call
  // set it to run on, which explain most of the difference.
  const tokens = lane.agent?.usage?.totalTokens
  const spend = [subagentRunsOn(lane), tokens ? formatTokens(tokens) : null].filter(Boolean).join(' · ')
  const sized = useSizeAttributes<HTMLSpanElement>(LANE_SIZES)
  return (
    <span ref={sized} className="group/lane flex min-w-0 flex-1 flex-col gap-0.5 contain-inline-size">
      <span className={`${AGENT_LINE_CLASS} text-meta`}>
        <LaneGlyph tool={lane} />
        <span
          className={`max-w-1/2 shrink-0 group-data-narrow/lane:max-w-none group-data-narrow/lane:shrink ${AGENT_NAME_CLASS} ${running ? 'font-medium text-[color:var(--text-default)]' : ''}`}
        >
          {subagentLaneLabel(lane)}
        </span>
        {task ? (
          <span className="flex min-w-0 text-[color:var(--text-muted)] group-data-narrow/lane:order-last group-data-narrow/lane:basis-full group-data-narrow/lane:pl-6">
            <TruncatedText as="span" text={task} className="min-w-0" />
          </span>
        ) : null}
        <span className="ml-auto shrink-0 pl-2 text-micro tabular-nums text-[color:var(--text-subtle)]">
          <LaneStatus lane={lane} />
        </span>
      </span>
      {detail || spend ? (
        <span className="flex min-w-0 items-center gap-2 pl-6 text-micro group-data-narrow/lane:flex-wrap group-data-narrow/lane:gap-y-0.5">
          {detail ? (
            <span className="flex min-w-0 group-data-narrow/lane:basis-full">
              <TruncatedText
                as="span"
                text={detail}
                className={`min-w-0 ${lane.agent?.error && !running ? 'text-[color:var(--tone-error)]' : 'text-[color:var(--text-subtle)]'}`}
              />
            </span>
          ) : null}
          {spend ? (
            <span className="ml-auto max-w-full shrink-0 truncate pl-2 tabular-nums text-[color:var(--text-subtle)] group-data-narrow/lane:ml-0 group-data-narrow/lane:pl-0">
              {spend}
            </span>
          ) : null}
        </span>
      ) : null}
    </span>
  )
}

/** Whether what is drawn here is in the chat of a project's own agent, whose sub-agents are the project's threads. */
export function useInProjectsOwnChat(): boolean {
  const context = useConversationLinkContext()
  const project = useProjectAround()
  const inSubagent = (useSubagentDepth() ?? 0) > 0
  return !inSubagent && isProjectsAgent(project, context?.agentId ?? '')
}

/**
 * Opens the list of this chat's subagents: the agent's card, or a project's
 * home page. Null where that page does not list them: it has a project's
 * threads and what its own agent runs, and nothing that a thread, or a second
 * agent in its chat, runs. Going there would close the thread for nothing.
 */
export function useOpenSubagentsPanel(): (() => void) | null {
  const context = useConversationLinkContext()
  const project = useProjectAround()
  const ofProject = useInProjectsOwnChat()
  if (!context?.workspaceId) return null
  if (project && !ofProject) return null
  const { workspaceId } = context
  return () => openSubagentList(workspaceId)
}

/**
 * Opens one of this chat's agents as a chat of its own in the main pane, by its
 * lane; with none, the list of them. A chat on another machine opens the same
 * way: its links carry its agent id on that machine, by which its pane found it
 * (`publishRemoteChat`), and the lane is read through the pane's transport.
 */
export function useOpenAgentsPane(): ((laneId: string | null, label?: string) => void) | null {
  const context = useConversationLinkContext()
  const open = useOpenSubagent()
  if (!context?.workspaceId || !open) return null
  const { workspaceId } = context
  return (laneId, label) => {
    if (laneId) open({ kind: 'lane', laneId, ...(label ? { label } : {}) })
    else openSubagentList(workspaceId)
  }
}
