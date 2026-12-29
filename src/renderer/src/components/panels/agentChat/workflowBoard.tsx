// A workflow the chat's agent started, as a board in place of the chat
// (owner, 2026-12-03): a header with its name, its phases,
// its counts, its time and tokens, and Stop; then three columns, the agents
// waiting for a slot (and the phases not reached yet), the ones running with
// their latest step, and the ones that ended with what they said. A card is
// its title, one line from its agent, and the agents that worked on it;
// clicking one opens a pop-out beside it, and clicking an agent there opens
// it as a chat.
//
// Everything shown is what the runtime reported (`workflow_updated`, folded
// by the timeline package's `workflows.ts`), read through the owner chat's
// own session and transport, so a chat on a paired machine draws the same
// board. The board is a stop on the window's history: Back, Esc and the link
// above its title all return to the chat.

import React, { useDeferredValue, useEffect, useMemo, useRef, useState, useSyncExternalStore, type JSX } from 'react'

import {
  childAgentLanes,
  collectAgentLanes,
  formatStepDuration,
  workflowAgentElapsedMs,
  workflowAgentLine,
  workflowBoard,
  workflowPhaseMarks,
  workflowSegments,
} from '../../../../../../packages/conversation-timeline/src/public'
import type {
  ConversationWorkflow,
  ConversationWorkflowAgent,
  ConversationWorkflowPhase,
} from '../../../../../shared/conversation-runtime'
import type { AgentCli } from '../../../../../shared/workspace'
import type { ConversationSessionSummary } from '../../../../../shared/conversation-runtime'
import { cliForConversationProvider } from '../../../../../shared/conversation-harness'
import { errorMessage } from '../../../../../shared/errors'
import { copy } from '../../../../../shared/copy'
import { useConversationSessions } from '../../../hooks/conversationSessionsStore'
import {
  BoardLane,
  CloseIconButton,
  InlineNotice,
  LinkButton,
  OutlineButton,
  RowButton,
  Spinner,
  StackedProgress,
  TaskCard,
  WorkflowGlyph,
  chatPillInk,
} from '../../ui'
import { latestSessionOf } from './chatSubagents'
import { useChatSource, type ChatSource } from './chatSource'
import { useChatViewActive } from './chatViewActivity'
import { useConversationLinkContext } from './conversationLinks'
import { ChevronRightGlyph } from './toolRows/ToolKindGlyph'
import { projectConversation, type TranscriptEntry, type TranscriptToolEntry } from './conversationProjection'
import { ConversationTransportProvider, useConversationTransport } from './conversationTransport'
import { LiveElapsed } from './liveElapsed'
import {
  SubagentGone,
  useCloseSubagentBeside,
  useInWorkTab,
  WorkBackButton,
  type SubagentChatCrumb,
} from './SubagentChatHost'
import { harnessName, SubagentIcon } from './subagentIcon'
import { formatTokens, laneName, LaneStatus } from './subagentStatus'
import { openSubagentView, useSubagentDepth, useSubagentStackScope, type SubagentView } from './subagentViewStack'
import { useConversationSession } from './useConversationSession'
import { useThrottledValue } from './useThrottledValue'

const words = copy.panels.agentChat.workflows
const BOARD_REFRESH_MS = 400
const isEmpty = (events: readonly unknown[]): boolean => events.length === 0

/** What the conversation's Workflow row reads: the chat's workflows, and the way to the board. */
export type ChatWorkflows = {
  workflows: readonly ConversationWorkflow[]
  open: (workflow: ConversationWorkflow) => void
}

// Each chat view's workflows, by its view key (`ConversationLinkProvider`'s
// `viewKey`), which its rows read without a provider around the transcript.
const publishedWorkflows = new Map<string, ChatWorkflows>()
const workflowListeners = new Set<() => void>()

function subscribeWorkflows(listener: () => void): () => void {
  workflowListeners.add(listener)
  return () => workflowListeners.delete(listener)
}

/** The chat view's side: what its Workflow rows read, kept while it is mounted. */
export function usePublishChatWorkflows(viewKey: string, value: ChatWorkflows | null): void {
  useEffect(() => {
    if (!viewKey || !value) return undefined
    publishedWorkflows.set(viewKey, value)
    for (const listener of workflowListeners) listener()
    return () => {
      if (publishedWorkflows.get(viewKey) !== value) return
      publishedWorkflows.delete(viewKey)
      for (const listener of workflowListeners) listener()
    }
  }, [viewKey, value])
}

function useChatWorkflows(): ChatWorkflows | null {
  const viewKey = useConversationLinkContext()?.viewKey ?? ''
  const read = () => publishedWorkflows.get(viewKey) ?? null
  const published = useSyncExternalStore(subscribeWorkflows, read, read)
  return published
}

/**
 * Opens the board of a workflow of the chat `ownerAgentId` holds, on the stack
 * of the tab it is drawn in. Null outside a chat's tab.
 */
export function useOpenWorkflowBoard(ownerAgentId: string): ((workflow: ConversationWorkflow) => void) | null {
  const scope = useSubagentStackScope()
  const depth = useSubagentDepth()
  const workspaceId = scope?.workspaceId
  const rootAgentId = scope?.rootAgentId
  return useMemo(() => {
    if (!workspaceId || !rootAgentId) return null
    return (workflow: ConversationWorkflow) =>
      openSubagentView(
        workspaceId,
        rootAgentId,
        {
          kind: 'workflow',
          ownerAgentId,
          taskId: workflow.taskId,
          label: workflow.name ?? words.workflow,
        },
        depth,
      )
  }, [workspaceId, rootAgentId, ownerAgentId, depth])
}

/**
 * The bar under the board's header: a cell per agent, in the workflow's sand,
 * the running ones breathing. The shared stacked progress bar, in cells and
 * one ink (design-system/components/stacked-progress).
 */
export function WorkflowBar({ workflow, className = '' }: { workflow: ConversationWorkflow; className?: string }) {
  const segments = workflowSegments(workflow)
  const count = (kind: (typeof segments)[number]) => segments.filter((segment) => segment === kind).length
  return (
    <StackedProgress
      counts={{ done: count('done'), progress: count('running'), remaining: count('waiting') }}
      cells
      ink={chatPillInk('workflow')}
      live
      decorative
      className={className}
      data={{ 'data-workflow-bar': '' }}
    />
  )
}

/**
 * The Workflow call in the conversation: one row with the workflow's glyph,
 * its name and how far along it is, which opens the board. Before the
 * runtime has said anything of the workflow, the call is its plain tool row.
 */
export function WorkflowRow({ tool, fallback }: { tool: TranscriptToolEntry; fallback: React.ReactNode }): JSX.Element {
  const chat = useChatWorkflows()
  const workflow = chat?.workflows.find((candidate) => candidate.toolUseId === tool.id)
  if (!chat || !workflow) return <>{fallback}</>
  const board = workflowBoard(workflow)
  const name = workflow.name ?? words.workflow
  const progress =
    workflow.status === 'running'
      ? words.rowProgress(board.counts.done, workflow.agentsReported ? board.counts.total : 0, board.counts.running)
      : words.ended[workflow.status]
  return (
    <RowButton
      density="row"
      data-workflow-row=""
      className="group/tool-row text-meta"
      onClick={() => chat.open(workflow)}
    >
      <span className="flex shrink-0" style={{ color: chatPillInk('workflow') }}>
        <WorkflowGlyph className="icon-sm" />
      </span>
      <span className="min-w-0 truncate font-mono text-[color:var(--text-muted)]">{words.row(name)}</span>
      <span className="shrink-0 text-[color:var(--text-subtle)]">· {progress}</span>
      <ChevronRightGlyph className="icon-xs shrink-0 text-[color:var(--text-disabled)] group-hover/tool-row:text-[color:var(--text-subtle)]" />
    </RowButton>
  )
}

type BoardView = Extract<SubagentView, { kind: 'workflow' }>

type BoardProps = {
  workspaceId: string
  view: BoardView
  crumbs: readonly SubagentChatCrumb[]
  onCrumb: (depth: number) => void
  onBack: () => void
}

/** The board, read through the chat that started the workflow, on whichever machine that runs. */
export function WorkflowBoardView(props: BoardProps): JSX.Element {
  const source = useChatSource(props.workspaceId, props.view.ownerAgentId)
  if (!source) return <SubagentGone words={words.notInChat} onBack={props.onBack} />
  const body = <BoardBody {...props} source={source} />
  return source.transport ? (
    <ConversationTransportProvider value={source.transport}>{body}</ConversationTransportProvider>
  ) : (
    body
  )
}

function BoardBody({ workspaceId, view, crumbs, onCrumb, onBack, source }: BoardProps & { source: ChatSource }) {
  const owner = view.ownerAgentId
  const rootRef = useRef<HTMLDivElement | null>(null)
  const seen = useChatViewActive(rootRef)
  const session = useConversationSession(source.root, workspaceId, owner, { active: seen })
  const events = useDeferredValue(useThrottledValue(session.events, BOARD_REFRESH_MS, seen, isEmpty))
  const projection = useMemo(() => projectConversation(events), [events])
  const workflow = projection.workflows.find((candidate) => candidate.taskId === view.taskId)
  const back = crumbs.at(-1)
  const close = useCloseSubagentBeside()
  const inWork = useInWorkTab()
  const scope = useSubagentStackScope()
  const openAgent = (laneId: string, label: string) => {
    if (!scope) return
    openSubagentView(scope.workspaceId, scope.rootAgentId, { kind: 'lane', ownerAgentId: owner, laneId, label })
  }
  const cli = cliForConversationProvider(source.binding.agent.conversation.providerId) as AgentCli | null
  return (
    <div
      ref={rootRef}
      data-workflow-board=""
      className="relative flex h-full min-h-0 flex-col bg-[color:var(--agent-surface)] text-meta text-[color:var(--text-muted)]"
    >
      <div className="flex items-center px-6 pt-3">
        {inWork ? (
          <WorkBackButton crumbs={crumbs} onCrumb={onCrumb} />
        ) : back && (back.depth > 0 || !close) ? (
          <LinkButton
            ink="quiet"
            data-workflow-back=""
            onClick={() => onCrumb(back.depth)}
            className="inline-flex items-center gap-1"
          >
            <ChevronRightGlyph className="icon-xs rotate-180" />
            {back.name}
          </LinkButton>
        ) : null}
        {close ? (
          <CloseIconButton
            className="ml-auto"
            aria-label={copy.panels.agentChat.subagentChatHost.close(view.label ?? words.workflow)}
            onClick={close}
          />
        ) : null}
      </div>
      {workflow ? (
        <WorkflowBoardContent
          workflow={workflow}
          entries={projection.entries}
          cli={cli}
          workspaceId={workspaceId}
          owner={owner}
          ownerSession={source.binding.session}
          onBack={onBack}
          onOpenAgent={openAgent}
        />
      ) : !session.hydrated && !session.error ? (
        <div className="flex flex-1 items-center justify-center gap-2" role="status">
          <Spinner />
        </div>
      ) : (
        <SubagentGone words={words.notInChat} onBack={onBack} />
      )}
    </div>
  )
}

/** Stop, by the call that started the workflow, as an agent is stopped by the call that spawned it. */
function useStopWorkflow(
  workspaceId: string,
  owner: string,
  workflow: ConversationWorkflow,
  boundSession: ConversationSessionSummary | null | undefined,
) {
  const transport = useConversationTransport()
  const sessions = useConversationSessions()
  // The chat's own session where its binding holds one (a chat on a paired
  // machine is listed nowhere here), else the latest this window knows of.
  const ownerSession = boundSession ?? latestSessionOf(sessions, workspaceId, owner)
  const sessionId = ownerSession?.sessionId
  const able =
    workflow.status === 'running' &&
    workflow.toolUseId !== undefined &&
    transport.capabilities.operate &&
    typeof transport.stopSubagent === 'function' &&
    ownerSession?.capabilities?.stopSubagent === true &&
    sessionId !== undefined
  const [stopping, setStopping] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)
  const stop = able
    ? async () => {
        setStopping(true)
        setRefusal(null)
        try {
          const result = await transport.stopSubagent!({ sessionId: sessionId!, toolUseId: workflow.toolUseId! })
          if (!result.ok) setRefusal(result.message)
        } catch (error) {
          setRefusal(errorMessage(error))
        } finally {
          setStopping(false)
        }
      }
    : null
  return { stop, stopping, refusal }
}

export function WorkflowBoardContent({
  workflow,
  entries,
  cli,
  workspaceId,
  owner,
  ownerSession,
  onBack,
  onOpenAgent,
}: {
  workflow: ConversationWorkflow
  entries: readonly TranscriptEntry[]
  cli: AgentCli | null
  workspaceId: string
  owner: string
  /** The owner chat's session, where its binding holds one. */
  ownerSession?: ConversationSessionSummary | null
  onBack: () => void
  onOpenAgent: (laneId: string, label: string) => void
}): JSX.Element {
  const board = workflowBoard(workflow)
  const marks = workflowPhaseMarks(workflow)
  const lanes = useMemo(() => collectAgentLanes(entries), [entries])
  const laneOf = (agent: ConversationWorkflowAgent) => lanes.find((lane) => lane.id === agent.laneId)
  // The agent whose pop-out is open, and where that stands: worked out from
  // its card as it is pressed, since an agent that moves on is drawn as a new
  // card in another column and the pressed one is gone.
  const [selected, setSelected] = useState<{ index: number; position: React.CSSProperties } | null>(null)
  const wrapRef = useRef<HTMLDivElement | null>(null)
  const { stop, stopping, refusal } = useStopWorkflow(workspaceId, owner, workflow, ownerSession)
  const name = workflow.name ?? words.workflow
  const selectedAgent = workflow.agents.find((agent) => agent.index === selected?.index)

  // Esc closes the pop-out, and with none open goes back to the chat.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return
      if (!wrapRef.current?.isConnected || wrapRef.current.closest('.hidden')) return
      // Only while the board is where the person is: an Esc in another pane
      // (a composer beside it) is that pane's.
      const board = wrapRef.current.closest('[data-workflow-board]') ?? wrapRef.current
      const active = document.activeElement
      if (active && active !== document.body && !board.contains(active)) return
      event.preventDefault()
      if (selected !== null) setSelected(null)
      else onBack()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [selected, onBack])

  const select = (agent: ConversationWorkflowAgent, element: HTMLElement) =>
    setSelected(
      selected?.index === agent.index
        ? null
        : { index: agent.index, position: popoutPosition(element, wrapRef.current) },
    )

  const card = (agent: ConversationWorkflowAgent) => (
    <WorkflowCard
      key={agent.index}
      agent={agent}
      lane={laneOf(agent)}
      cli={cli}
      selected={selected?.index === agent.index}
      onSelect={select}
    />
  )
  const time =
    workflow.status === 'running' && workflow.startedAt !== undefined ? (
      <LiveElapsed startedAt={workflow.startedAt} />
    ) : workflow.usage ? (
      formatStepDuration(workflow.usage.durationMs)
    ) : null
  return (
    <>
      <div className="flex items-start gap-3 px-6 pb-3 pt-0.5">
        <span
          className="flex size-[var(--sem-size-control-md)] shrink-0 items-center justify-center rounded-[var(--radius-md)]"
          style={{
            color: chatPillInk('workflow'),
            // not-copy: A CSS value, which the browser reads and no person does.
            background: `color-mix(in srgb, ${chatPillInk('workflow')} 16%, transparent)`,
          }}
        >
          <WorkflowGlyph className="icon-md" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-mono text-title font-semibold text-[color:var(--text-strong)]">{name}</h2>
          {workflow.description ? <p className="mt-0.5">{workflow.description}</p> : null}
          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[color:var(--text-subtle)]">
            {marks.length ? (
              <span className="inline-flex items-center gap-1.5">
                {marks.map(({ phase, mark }, index) => (
                  <React.Fragment key={phase.index}>
                    {index > 0 ? <ChevronRightGlyph className="icon-xs text-[color:var(--text-disabled)]" /> : null}
                    <PhaseChip phase={phase} mark={mark} />
                  </React.Fragment>
                ))}
              </span>
            ) : null}
            {workflow.agentsReported ? (
              <span>
                {words.counts(board.counts.done, board.counts.total, board.counts.running, board.counts.queued)}
              </span>
            ) : null}
            {workflow.status !== 'running' ? <span>{words.ended[workflow.status]}</span> : null}
            {time ? <span className="tabular-nums">{time}</span> : null}
            {workflow.usage ? <span>{formatTokens(workflow.usage.totalTokens)}</span> : null}
          </div>
        </div>
        {stop ? (
          <OutlineButton size="sm" onClick={() => void stop()} disabled={stopping} className="shrink-0">
            {stopping ? words.stopping : words.stop}
          </OutlineButton>
        ) : null}
      </div>
      <WorkflowBar workflow={workflow} className="mx-6 mt-2" />
      {refusal ? (
        <InlineNotice noAction="control-beside" tone="error" className="mx-6 mt-2">
          {words.stopFailed(refusal)}
        </InlineNotice>
      ) : null}
      {!workflow.agentsReported ? (
        <p className="mx-6 mt-3 max-w-prose text-[color:var(--text-subtle)]">{words.noAgentList}</p>
      ) : workflow.transcriptsReadable === false ? (
        <p className="mx-6 mt-3 max-w-prose text-[color:var(--text-subtle)]">{words.transcriptsUnreadable}</p>
      ) : null}
      <div ref={wrapRef} className="relative flex min-h-0 flex-1 flex-col">
        <div
          className="grid min-h-0 flex-1 grid-cols-3 gap-3 px-6 pb-4 pt-3"
          onMouseDown={(event) => {
            if (!(event.target as HTMLElement).closest('[data-workflow-card],[data-workflow-popout]')) setSelected(null)
          }}
        >
          <Column title={words.queued} agents={board.queued}>
            {board.queued.map(card)}
            {board.phasesAhead.map((phase) => (
              <li
                key={`phase:${phase.index}`}
                data-workflow-phase-ahead=""
                className="rounded-[var(--radius-md)] border border-dashed border-[color:var(--border-default)] px-3 py-2 text-[color:var(--text-subtle)]"
              >
                {phase.title}
              </li>
            ))}
          </Column>
          <Column title={words.runningColumn} agents={board.running}>
            {board.running.map(card)}
          </Column>
          <Column title={words.done} agents={board.ended}>
            {board.ended.map(card)}
          </Column>
        </div>
        {selected && selectedAgent ? (
          <WorkflowPopout
            agent={selectedAgent}
            lane={laneOf(selectedAgent)}
            cli={cli}
            position={selected.position}
            onOpenAgent={onOpenAgent}
          />
        ) : null}
      </div>
    </>
  )
}

function PhaseChip({ phase, mark }: { phase: ConversationWorkflowPhase; mark: 'done' | 'current' | 'ahead' }) {
  const ink = chatPillInk('workflow')
  return (
    <span
      data-phase-mark={mark}
      className={`rounded-[var(--radius-sm)] border px-2 ${
        mark === 'current'
          ? 'text-[color:var(--text-strong)]'
          : mark === 'done'
            ? 'border-[color:var(--border-default)] text-[color:var(--text-muted)]'
            : 'border-[color:var(--border-default)] text-[color:var(--text-subtle)]'
      }`}
      style={
        mark === 'current'
          ? {
              // not-copy: A CSS value, which the browser reads and no person does.
              borderColor: `color-mix(in srgb, ${ink} 60%, transparent)`,
              // not-copy: A CSS value, which the browser reads and no person does.
              background: `color-mix(in srgb, ${ink} 12%, transparent)`,
            }
          : undefined
      }
    >
      {phase.title}
    </span>
  )
}

/**
 * A column of the board: the shared board lane as a panel. The workflow's
 * agents move on their own, so the lane takes no drag, and its floor is the
 * grid's third of the board rather than a card width.
 */
function Column({
  title,
  agents,
  children,
}: {
  title: string
  agents: readonly ConversationWorkflowAgent[]
  children: React.ReactNode
}) {
  return (
    <BoardLane
      label={title}
      ariaLabel={title}
      count={agents.length}
      flipKey={agents.map((agent) => agent.index).join(',')}
      surface
      minWidth={0}
    >
      {children}
    </BoardLane>
  )
}

/** The agents that worked on a card: its own, and those it started that the chat can see. */
function cardAgents(lane: TranscriptToolEntry | undefined): TranscriptToolEntry[] {
  return lane ? childAgentLanes(lane) : []
}

/** How long an agent ran, or has run so far, in the transcript's own clock. */
function AgentTime({ agent }: { agent: ConversationWorkflowAgent }) {
  if (agent.state === 'running' && agent.startedAt !== undefined) return <LiveElapsed startedAt={agent.startedAt} />
  const ms = workflowAgentElapsedMs(agent, Date.now())
  return ms === null ? null : <>{formatStepDuration(ms)}</>
}

function WorkflowCard({
  agent,
  lane,
  cli,
  selected,
  onSelect,
}: {
  agent: ConversationWorkflowAgent
  lane: TranscriptToolEntry | undefined
  cli: AgentCli | null
  selected: boolean
  onSelect: (agent: ConversationWorkflowAgent, element: HTMLElement) => void
}) {
  const answer = typeof lane?.output === 'string' ? lane.output : null
  const line = workflowAgentLine(agent, answer)
  const kids = cardAgents(lane)
  const queued = agent.state === 'queued'
  const ground: Record<string, string> = {}
  // A queued card sits on the lane's own ground; the chosen card's edge is
  // the workflow's sand, as the board's own.
  if (queued) ground['--task-card-bg'] = 'var(--bg-surface)'
  if (selected)
    // not-copy: A CSS value, which the browser reads and no person does.
    ground['--task-card-shadow'] = `inset 0 0 0 1px color-mix(in srgb, ${chatPillInk('workflow')} 60%, transparent)`
  return (
    <TaskCard
      variant="card"
      leading={null}
      data={{ 'data-workflow-card': '', 'data-state': agent.state }}
      selected={selected}
      ariaLabel={words.card(agent.label, words.state[agent.state])}
      onSelect={(element) => onSelect(agent, element)}
      style={ground as React.CSSProperties}
      title={
        <span
          className={`font-mono font-normal ${queued ? 'text-[color:var(--text-default)]' : 'text-[color:var(--text-strong)]'}`}
        >
          {agent.label}
        </span>
      }
      supporting={
        line ? (
          <span
            className={agent.state === 'failed' ? 'text-[color:var(--tone-error)]' : 'text-[color:var(--text-default)]'}
          >
            {line}
          </span>
        ) : undefined
      }
      footer={
        queued ? undefined : (
          <>
            <span className="flex shrink-0 items-center">
              <SubagentIcon cli={cli} className="icon-xs shrink-0" />
              {kids.slice(0, 2).map((kid) => (
                <span key={kid.id} className="-ml-1 flex rounded-full bg-[color:var(--task-card-bg,var(--bg-surface))]">
                  <SubagentIcon cli={cli} className="icon-xs shrink-0" />
                </span>
              ))}
            </span>
            <span className="min-w-0 truncate">
              {kids.length ? words.agents(kids.length + 1) : (agent.model ?? '')}
            </span>
            {agent.state !== 'done' && agent.state !== 'running' ? (
              <span className="shrink-0">{words.state[agent.state]}</span>
            ) : null}
            <span className="ml-auto shrink-0 tabular-nums">
              <AgentTime agent={agent} />
            </span>
          </>
        )
      }
    />
  )
}

/**
 * The pop-out beside a card: its title, its line in full, then one row per
 * agent that worked on it, each opening that agent as a chat. A queued
 * agent has nothing to open yet. No labels (owner, 2026-12-03).
 */
function WorkflowPopout({
  agent,
  lane,
  cli,
  position,
  onOpenAgent,
}: {
  agent: ConversationWorkflowAgent
  lane: TranscriptToolEntry | undefined
  cli: AgentCli | null
  position: React.CSSProperties
  onOpenAgent: (laneId: string, label: string) => void
}) {
  const answer = typeof lane?.output === 'string' ? lane.output : null
  const line = workflowAgentLine(agent, answer)
  const kids = cardAgents(lane)
  const harness = cli ? harnessName(cli) : words.workflow
  const facts = [agent.model, words.state[agent.state]].filter(Boolean).join(' · ')
  return (
    // primitive-duplication-allow: the pop-out stands beside its card, on the side with room (owner, 2026-12-03), a placement ui/Popover does not offer; the board owns its Esc and outside click.
    <div
      data-workflow-popout=""
      role="dialog"
      aria-label={agent.label}
      className="absolute z-[var(--z-float)] w-[300px] rounded-[var(--radius-lg)] border border-[color:var(--border-default)] bg-[color:var(--bg-surface-raised)] px-3 pb-2 pt-3 shadow-[var(--shadow-popover)]"
      style={position}
    >
      <h4 className="mx-0.5 mb-1 truncate font-mono text-[color:var(--text-strong)]">{agent.label}</h4>
      {line ? (
        <p className="mx-0.5 mb-2 max-h-48 overflow-y-auto whitespace-pre-wrap break-words text-[color:var(--text-default)]">
          {line}
        </p>
      ) : null}
      <AgentRow
        cli={cli}
        name={harness}
        facts={
          <>
            {facts}
            {agent.state !== 'queued' ? (
              <>
                {' · '}
                <AgentTime agent={agent} />
              </>
            ) : null}
          </>
        }
        onOpen={lane ? () => onOpenAgent(agent.laneId, agent.label) : null}
      />
      {kids.map((kid) => (
        <AgentRow
          key={kid.id}
          cli={cli}
          name={laneName(kid)}
          facts={<LaneStatus lane={kid} />}
          onOpen={() => onOpenAgent(kid.id, laneName(kid))}
        />
      ))}
    </div>
  )
}

function AgentRow({
  cli,
  name,
  facts,
  onOpen,
}: {
  cli: AgentCli | null
  name: string
  facts: React.ReactNode
  onOpen: (() => void) | null
}) {
  const body = (
    <>
      <SubagentIcon cli={cli} className="icon-md shrink-0" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium text-[color:var(--text-strong)]">{name}</span>
        <span className="truncate text-micro text-[color:var(--text-subtle)]">{facts}</span>
      </span>
      {onOpen ? <ChevronRightGlyph className="icon-xs shrink-0 text-[color:var(--text-subtle)]" /> : null}
    </>
  )
  if (!onOpen) return <div className="flex items-center gap-2 px-1.5 py-1.5">{body}</div>
  return (
    <RowButton density="row" data-workflow-agent="" onClick={onOpen} className="gap-2">
      {body}
    </RowButton>
  )
}

// Beside the card, on the side with room: right of it where the board has
// space, else left; level with its top, kept inside the board.
function popoutPosition(anchor: HTMLElement, container: HTMLElement | null): React.CSSProperties {
  if (!container) return {}
  const box = container.getBoundingClientRect()
  const card = anchor.getBoundingClientRect()
  const width = 300
  const gap = 8
  const right = card.right + gap + width <= box.right
  const left = right ? card.right - box.left + gap : Math.max(0, card.left - box.left - gap - width)
  const top = Math.max(0, Math.min(card.top - box.top, box.height - 120))
  return { left, top }
}

/** Whether a lane is one of a workflow's agents: its box says it cannot take messages. */
export function isWorkflowAgentLane(workflows: readonly ConversationWorkflow[], laneId: string): boolean {
  return workflows.some((workflow) => workflow.agents.some((agent) => agent.laneId === laneId))
}

/** A workflow agent's box: laid out as a chat's, and disabled, since the runtime gives no way to reach it. */
export function WorkflowAgentComposer(): JSX.Element {
  return (
    <div
      data-chat-composer=""
      data-workflow-agent-composer=""
      aria-disabled="true"
      className="flex items-center gap-2.5 rounded-[var(--radius-xl)] border border-[color:var(--border-default)] bg-[color:var(--bg-surface)] px-4 py-3 text-[color:var(--text-subtle)]"
    >
      <span className="min-w-0 flex-1">{words.cantTakeMessages}</span>
    </div>
  )
}
