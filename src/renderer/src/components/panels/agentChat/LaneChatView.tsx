import { useChatAddress } from './chatMemory'
import { chatMemoryKey } from './chatMemoryKeys'
import React, { useCallback, useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'

import { GhostButton, InlineNotice, SendButton, SendGlyph, LoadingLine } from '../../ui'
import { COMPOSER_SURFACE_CLASS, FOCUS_RING_INSET_CLASS, FOCUS_RING_WITHIN_EDITOR_CLASS } from '../../ui/tokens'
import { useConversationSessions } from '../../../hooks/conversationSessionsStore'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import type { ConversationCliRuntimeOverrides } from '../../../../../shared/conversation-runtime'
import type { AgentCli } from '../../../../../shared/workspace'
import { cliForConversationProvider } from '../../../../../shared/conversation-harness'
import { ConversationLinkProvider, useConversationLinkContext } from './conversationLinks'
import { useConversationSearchJump } from './conversationSearchJump'
import { setConversationDisclosures } from './conversationViewState'
import { laneJumpAgent, usePendingConversationJump } from '../../../utils/conversationHistoryNavigation'
import { ConversationRowFrame } from './conversationRowFrame'
import {
  askedInTranscript,
  ConversationPendingDock,
  orderedPendingRequests,
  shownPendingRequest,
  TranscriptQuestions,
} from './pendingDock'
import { TranscriptJumpToLatest } from './TranscriptJumpToLatest'
import { ComposerField } from './ComposerField'
import { ComposerTray, ComposerTrayRow } from './composerTray'
import { latestSessionOf, useAnswerSubagentRequest } from './chatSubagents'
import { useChatSource, type ChatSource } from './chatSource'
import { projectConversation, type TranscriptEntry, type TranscriptToolEntry } from './conversationProjection'
import {
  collectAgentLanes,
  deriveConversationTimelineRows,
  flattenToolEntries,
  laneTranscript,
  type ConversationTimelineRow,
} from './conversationTimeline'
import { ConversationTransportProvider, useConversationTransport } from './conversationTransport'
import { useChatViewActive } from './chatViewActivity'
import { mountedChatViewFor } from './mountedChatViews'
import { subagentRunsOn } from './subagentResult'
import { harnessName } from './subagentIcon'
import { LaneStatus, laneName, SubagentStopProvider, SubagentTypesProvider } from './subagentStatus'
import { laneDelivery, laneSentOutcomes, type LaneSentOutcome, type SubagentDelivery } from './subagentDelivery'
import { SubagentBlockedBar, SubagentGone, SubagentViewHeader, type SubagentChatCrumb } from './SubagentChatHost'
import { StopAgentButton } from './stopAgentButton'
import { TimelineRow, type TimelineChrome } from './timelineRows'
import { useConversationSession } from './useConversationSession'
import { useThrottledValue } from './useThrottledValue'
import { isWorkflowAgentLane, WorkflowAgentComposer } from './workflowBoard'
import type { SubagentView } from './subagentViewStack'
import { copy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'
import { isImeKey } from '../../../utils/imeKey'

// An agent a chat's CLI spawned, read as a chat of its own: what it was asked,
// its steps and words, and what it reported, drawn by the chat's own timeline
// over `laneTranscript`. It is not a conversation, only a part of its owner's,
// so it is read through the owner's session and transport, on whichever machine
// that runs, and a hidden owner goes on streaming into it. What it asks the
// person is answered here in the normal dock, since its owner is out of sight.

const LANE_REFRESH_MS = 400
const isEmpty = (events: readonly unknown[]): boolean => events.length === 0
const always = (): boolean => true
function noop(): void {}

// A draft is kept while the person looks elsewhere, as a chat's is. Session only.
const laneDrafts = new Map<string, string>()

type LaneView = Extract<SubagentView, { kind: 'lane' }>

type LaneViewProps = {
  workspaceId: string
  view: LaneView
  parentName: string
  crumbs: readonly SubagentChatCrumb[]
  onCrumb: (depth: number) => void
  onBack: () => void
  /** To the chat that runs it (`SubagentChatLayer`). */
  onGoToParent?: () => void
}

export function LaneChatView(props: LaneViewProps): React.JSX.Element {
  const source = useChatSource(props.workspaceId, props.view.ownerAgentId)
  if (!source) return <SubagentGone words={copy.panels.agentChat.laneChatView.subagentChatGone} onBack={props.onBack} />
  const body = <LaneBody {...props} source={source} />
  return source.transport ? (
    <ConversationTransportProvider value={source.transport}>{body}</ConversationTransportProvider>
  ) : (
    body
  )
}

// What the chat's provider can do where no session of the chat says so: after
// a restart a chat has none until it is sent something, and its finished agents
// can still be reached then.
function useProviderRelays(providerId: string, needed: boolean): boolean | undefined {
  const transport = useConversationTransport()
  const cliRuntimes = useWorkspaceStore((state) => state.appSettings.cliRuntimes)
  const [relays, setRelays] = useState<boolean | undefined>(undefined)
  useEffect(() => {
    if (!needed) return undefined
    let cancelled = false
    void transport.services.providers
      .list({ cliRuntimes: cliRuntimes as ConversationCliRuntimeOverrides })
      .then((list) => {
        if (cancelled || !list.ok) return
        setRelays(list.providers.find((entry) => entry.id === providerId)?.capabilities?.messageSubagent === true)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [needed, providerId, cliRuntimes, transport])
  return relays
}

function LaneBody({
  workspaceId,
  view,
  parentName,
  crumbs,
  onCrumb,
  onBack,
  onGoToParent = onBack,
  source,
}: LaneViewProps & { source: ChatSource }): React.JSX.Element {
  const owner = view.ownerAgentId
  const { binding, root } = source
  const rootRef = useRef<HTMLDivElement | null>(null)
  const seen = useChatViewActive(rootRef)
  const session = useConversationSession(root, workspaceId, owner, { active: seen })
  // A jump to one of its steps cannot wait for the next refresh: the step may be newer than what is drawn.
  const jumping = usePendingConversationJump(workspaceId, laneJumpAgent(owner, view.laneId)) !== null
  const events = useDeferredValue(
    useThrottledValue(session.events, LANE_REFRESH_MS, seen || jumping, jumping ? always : isEmpty),
  )
  const projection = useMemo(() => projectConversation(events), [events])
  const lanes = useMemo(() => collectAgentLanes(projection.entries), [projection.entries])
  const lane = lanes.find((candidate) => candidate.id === view.laneId)
  // One of a workflow's agents: the runtime gives no way to reach it or stop
  // it by itself, so its box says so and it has no Stop of its own.
  const workflowAgent = isWorkflowAgentLane(projection.workflows, view.laneId)
  const name = lane ? laneName(lane) : (view.label ?? copy.panels.agentChat.laneChatView.subagent)
  const providerId = binding.agent.conversation.providerId
  const cli = cliForConversationProvider(providerId) as AgentCli | null
  const transport = useConversationTransport()
  const facts = [cli ? harnessName(cli) : null, lane ? subagentRunsOn(lane) : null].filter(Boolean).join(' · ')
  const stopEnabled = transport.capabilities.operate && typeof transport.stopSubagent === 'function'

  const ownerSummary = latestSessionOf(useConversationSessions(), workspaceId, owner)
  const ownerSession = binding.session ?? ownerSummary
  const sessionId = ownerSession?.sessionId
  const stop = useMemo(
    () =>
      stopEnabled && sessionId && ownerSession?.capabilities?.stopSubagent === true
        ? async (toolUseId: string) => (await transport.stopSubagent!({ sessionId, toolUseId })).ok
        : null,
    [stopEnabled, sessionId, ownerSession?.capabilities?.stopSubagent, transport],
  )
  // A session that says what it can do leaves out what it cannot (Codex and the
  // ACP agents pass no messages on): that is a no, not a chat at rest.
  const can = ownerSession?.capabilities
  const listedRelays = useProviderRelays(providerId, !can)
  const delivery = lane
    ? laneDelivery(lane, {
        operate: transport.capabilities.operate,
        providerRelays: can ? can.messageSubagent === true : listedRelays,
        transportRelays: transport.capabilities.agentMessages && typeof transport.messageSubagent === 'function',
        harnessName: cli ? harnessName(cli) : copy.panels.agentChat.laneChatView.thisHarness,
        ...(transport.environment.label ? { machineName: transport.environment.label } : {}),
      })
    : null
  // The requests waiting on the person from this agent or one inside it.
  const pending = useMemo(() => {
    const taskIds = new Set(collectAgentLanes(lane ? [lane] : []).map((inside) => inside.agent?.taskId))
    return projection.entries.filter(
      (entry): entry is Extract<TranscriptEntry, { kind: 'approval' }> =>
        entry.kind === 'approval' &&
        entry.status === 'pending' &&
        entry.originAgentId !== undefined &&
        taskIds.has(entry.originAgentId),
    )
  }, [projection.entries, lane])
  // A running agent's Stop sits in its box beside Send, where a chat's own
  // Stop sits. Only where there is no box to hold it does the band carry it.
  const stopShown = lane?.status === 'running' && stop !== null && !workflowAgent
  const boxShown = delivery?.kind === 'box'
  const fileRoot = binding.workspaceRoot ?? ''
  // Its rows' disclosures are its owner chat's (`chatMemoryKey`), by that chat's address.
  const address = useChatAddress(transport.environment, source.remote?.key.workspaceId ?? workspaceId)
  const viewKey = address ? chatMemoryKey(address, owner) : ''

  return (
    <ConversationLinkProvider
      workspaceId={workspaceId}
      agentId={owner}
      viewKey={viewKey}
      cwd={binding.workspaceRoot ?? binding.listed?.folder ?? ''}
      workspaceRoot={fileRoot}
      providerId={providerId}
    >
      <SubagentTypesProvider value={projection.agentTypes}>
        <SubagentStopProvider value={stop}>
          {/* A chat's ground, as `ChatShell` lays it: what the transcript and the box
              inherit their type and their contrast from. */}
          <div
            ref={rootRef}
            data-chat-pane=""
            className="flex h-full min-h-0 flex-col bg-[color:var(--agent-surface)] text-meta text-[color:var(--text-default)]"
          >
            <SubagentViewHeader
              crumbs={crumbs}
              name={name}
              facts={facts}
              status={lane ? <LaneStatus lane={lane} saysNow /> : undefined}
              action={stopShown && lane && !boxShown ? <StopAgentButton laneId={lane.id} stop={stop} /> : null}
              onCrumb={onCrumb}
            />
            {lane && delivery ? (
              <LaneConversation
                lane={lane}
                entries={projection.entries}
                caughtUp={events === session.events}
                catchUp={session.catchUp}
                name={name}
                cli={cli}
                workspaceId={workspaceId}
                owner={owner}
                parentName={parentName}
                sessionId={sessionId}
                delivery={delivery}
                pending={pending}
                stop={stopShown ? stop : null}
                workflowAgent={workflowAgent}
                onGoToParent={onGoToParent}
              />
            ) : (
              <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-meta text-[color:var(--text-muted)]">
                {!session.hydrated && !session.error ? (
                  <LoadingLine place="bare" label={copy.panels.agentChat.laneChatView.readingTheChat} />
                ) : session.error ? (
                  <InlineNotice
                    tone="error"
                    title={copy.panels.agentChat.laneChatView.couldnTReadThisChat}
                    hint={copy.ui.retryButton.triesItself}
                    detail={session.error}
                    noAction="retries-itself"
                  />
                ) : session.hasMore ? (
                  <GhostButton
                    size="inline"
                    tone="subtle"
                    disabled={session.loadingEarlier}
                    onClick={() => void session.loadEarlier().catch(() => undefined)}
                  >
                    {session.loadingEarlier
                      ? copy.panels.agentChat.laneChatView.loadingEarlierTurns
                      : copy.panels.agentChat.laneChatView.loadEarlierTurnsToFind}
                  </GhostButton>
                ) : (
                  <SubagentGone words={copy.panels.agentChat.laneChatView.subagentNotInChat} onBack={onBack} />
                )}
              </div>
            )}
          </div>
        </SubagentStopProvider>
      </SubagentTypesProvider>
    </ConversationLinkProvider>
  )
}

function LaneConversation({
  lane,
  entries,
  caughtUp,
  catchUp,
  name,
  cli,
  workspaceId,
  owner,
  parentName,
  sessionId,
  delivery,
  pending,
  stop,
  workflowAgent,
  onGoToParent,
}: {
  lane: TranscriptToolEntry
  entries: readonly TranscriptEntry[]
  /** Whether what is drawn is all that the chat's session has given, and the way to ask it for what it holds back. */
  caughtUp: boolean
  catchUp: () => void
  name: string
  cli: AgentCli | null
  workspaceId: string
  owner: string
  parentName: string
  sessionId: string | undefined
  /** Whether a message reaches it from its box, or why not. */
  delivery: SubagentDelivery
  /** The requests waiting on the person from this agent or one inside it. */
  pending: Extract<TranscriptEntry, { kind: 'approval' }>[]
  /** Stops this agent, while it runs and the chat can stop one agent alone. */
  stop: ((laneId: string) => Promise<boolean>) | null
  /** One of a workflow's agents, which no message can reach. */
  workflowAgent: boolean
  onGoToParent: () => void
}): React.JSX.Element {
  const transport = useConversationTransport()
  const running = lane.status === 'running'
  const rows = useMemo(() => deriveConversationTimelineRows(laneTranscript(lane), running), [lane, running])
  const chrome = useMemo<TimelineChrome>(
    () => ({ assistantName: name, onRetry: noop, retryDisabled: true, cli, conversationRunning: running }),
    [name, cli, running],
  )
  const outcomes = useMemo(() => {
    const parentTools = flattenToolEntries(
      entries.filter((entry): entry is TranscriptToolEntry => entry.kind === 'tool'),
    )
    return laneSentOutcomes(lane, parentTools)
  }, [lane, entries])
  const { responding, refusal, respond } = useAnswerSubagentRequest(sessionId)
  // Its questions, at the end of its conversation as in any chat.
  const questions = pending.filter(askedInTranscript)
  const questionAsked = questions.length > 0
  // The one that the agent stands still for, which a message skips.
  const [selectedQuestion, setSelectedQuestion] = useState<string | null>(null)
  const skips =
    shownPendingRequest(orderedPendingRequests(questions.filter((entry) => entry.blocking !== false)), selectedQuestion)
      ?.requestId ?? null
  // What the box below said back when a message did not go: lifted here so it
  // and an answer that did not go share the tray's one warning area.
  const [sendRefusal, setSendRefusal] = useState<string | null>(null)
  const scroller = useFollowEnd(rows, questionAsked)
  const viewKey = useConversationLinkContext()?.viewKey ?? ''
  // A jump to one of this agent's steps (`openChat`'s `item`), which its chat handed over.
  const { flashRowId, clearFlash } = useConversationSearchJump({
    workspaceId,
    agentId: laneJumpAgent(owner, lane.id),
    rows,
    hydrated: true,
    hasMore: false,
    loadingEarlier: false,
    loadEarlier: nothingEarlier,
    pauseFollowing: () => scroller.follow(false),
    scrollToRow: (index) => scroller.ref.current?.children[index]?.scrollIntoView({ block: 'start' }),
    reportError: noop,
    items: {
      caughtUp,
      catchUp,
      following: scroller.isFollowing,
      resumeFollowing: () => scroller.follow(true),
      uncover: noop,
      openFolds: (ids) => setConversationDisclosures(viewKey, ids, true),
      openLane: null,
      scroller: () => {
        const root = scroller.ref.current
        return root ? { root, scrollTo: (offset) => (root.scrollTop = offset) } : null
      },
    },
  })
  const seen = useRef(new Set<string>())
  return (
    <>
      <div
        ref={scroller.ref}
        onScroll={scroller.onScroll}
        tabIndex={-1}
        role="log"
        aria-label={copy.panels.agentChat.laneChatView.conversation(name)}
        className={`chat-column-gutter min-h-0 flex-1 overflow-y-auto pb-6 pt-[calc(var(--band-clearance,0px)+1rem)] [--code-block-top:-1rem]! focus:outline-none ${FOCUS_RING_INSET_CLASS}`}
      >
        {rows.map((row) => (
          <div key={row.id}>
            <ConversationRowFrame
              id={row.id}
              live={false}
              seen={seen.current}
              flash={flashRowId === row.id}
              onFlashEnd={clearFlash}
            >
              <TimelineRow row={row} chrome={chrome} />
            </ConversationRowFrame>
            <SentNote row={row} outcomes={outcomes} />
          </div>
        ))}
        {/* A CLI that reports none of its agent's steps leaves nothing here but
            "Thinking" until the end, so this says when there will be more. */}
        {running && !lane.children?.length && !lane.messages?.length ? (
          <p className="pl-0.5 text-meta text-[color:var(--text-subtle)]">
            {copy.panels.agentChat.laneChatView.nothingToShowYet}
          </p>
        ) : null}
        <div data-transcript-foot="">
          {questionAsked ? (
            <TranscriptQuestions
              chat={`${workspaceId}:${owner}`}
              pendingApprovals={questions}
              onApprove={(...answer) => void respond(...answer)}
              busy={responding || !transport.capabilities.operate}
              inSight={scroller.isFollowing}
              selectedId={selectedQuestion}
              onSelect={setSelectedQuestion}
            />
          ) : null}
        </div>
      </div>
      <div className="chat-column-gutter relative pb-4 pt-1">
        {questionAsked ? (
          <TranscriptJumpToLatest
            transcriptRef={scroller.ref}
            dogShown={false}
            questionWaiting
            newReplies={noReplies}
            onSeen={noop}
            onJump={scroller.toEnd}
          />
        ) : null}
        <ConversationPendingDock
          placement="tray"
          pendingApprovals={pending}
          onApprove={respond}
          busy={responding || !transport.capabilities.operate}
        />
        {refusal || (sendRefusal && delivery.kind === 'box') ? (
          <ComposerTray>
            {refusal ? (
              <ComposerTrayRow tone="error">
                {withReason(copy.panels.agentChat.laneChatView.theAnswerDidNotGo, refusal)}
              </ComposerTrayRow>
            ) : null}
            {sendRefusal && delivery.kind === 'box' ? (
              <ComposerTrayRow tone="error" onDismiss={() => setSendRefusal(null)}>
                {withReason(copy.panels.agentChat.laneChatView.theMessageDidNotGo, sendRefusal)}
              </ComposerTrayRow>
            ) : null}
          </ComposerTray>
        ) : null}
        {workflowAgent ? (
          // Laid out as any chat's, with the box saying why it is shut
          // (owner, 2026-12-03).
          <WorkflowAgentComposer />
        ) : delivery.kind === 'box' ? (
          <LaneComposer
            lane={lane}
            name={name}
            workspaceId={workspaceId}
            owner={owner}
            sessionId={sessionId}
            stop={stop}
            skipQuestion={skips === null ? null : () => respond(skips, false)}
            onRefusal={setSendRefusal}
          />
        ) : (
          <SubagentBlockedBar
            why={delivery.why}
            readOnly={delivery.readOnly}
            parentName={parentName}
            onGoToParent={onGoToParent}
          />
        )}
      </div>
    </>
  )
}

// A refusal's sentence and its reason, without saying the same sentence twice.
function withReason(sentence: string, reason: string): string {
  return reason.trim() === sentence ? sentence : `${sentence} ${reason}`
}

// Under what the person wrote to the agent: that it went through the main chat,
// and what became of it where the main chat's call said.
function SentNote({
  row,
  outcomes,
}: {
  row: ConversationTimelineRow
  outcomes: ReadonlyMap<number, LaneSentOutcome>
}): React.JSX.Element | null {
  if (row.kind !== 'user' || !row.entry.id.includes(':sent:')) return null
  const outcome = row.entry.createdAt === undefined ? undefined : outcomes.get(row.entry.createdAt)
  if (outcome?.state === 'refused')
    return (
      <InlineNotice
        noAction="control-beside"
        tone="error"
        title={copy.panels.agentChat.laneChatView.itDidNotReachThe}
        detail={outcome.why}
        className="mb-4"
      />
    )
  return (
    <p data-lane-sent-note="" className="-mt-4 mb-4 text-right text-micro text-[color:var(--text-subtle)]">
      {copy.panels.agentChat.laneChatView.sentViaTheMainChat}
    </p>
  )
}

// Keep the end of a working agent's thread in view, until the person scrolls up.
function useFollowEnd(rows: readonly ConversationTimelineRow[], questionAsked: boolean) {
  const ref = useRef<HTMLDivElement | null>(null)
  const following = useRef(true)
  useLayoutEffect(() => {
    const element = ref.current
    if (element && following.current) element.scrollTop = element.scrollHeight
  }, [rows, questionAsked])
  const onScroll = useCallback(() => {
    const element = ref.current
    if (element) following.current = element.scrollHeight - element.scrollTop - element.clientHeight < 48
  }, [])
  const follow = useCallback((next: boolean) => {
    following.current = next
  }, [])
  const isFollowing = useCallback(() => following.current, [])
  const toEnd = useCallback(() => {
    following.current = true
    if (ref.current) ref.current.scrollTop = ref.current.scrollHeight
  }, [])
  return { ref, onScroll, follow, isFollowing, toEnd }
}

const noReplies = () => 0
const nothingEarlier = () => Promise.resolve()

// The chat's box, without what a relayed message cannot carry: it goes through
// the parent's model as words, so no pictures, files or skills. Sent only where
// `laneDelivery` said a message arrives.
function LaneComposer({
  lane,
  name,
  workspaceId,
  owner,
  sessionId,
  stop,
  skipQuestion,
  onRefusal: setRefusal,
}: {
  lane: TranscriptToolEntry
  name: string
  workspaceId: string
  owner: string
  sessionId: string | undefined
  stop: ((laneId: string) => Promise<boolean>) | null
  /** Skips the question that the agent waits on, so that a message can reach it; null while it waits on none. */
  skipQuestion: (() => Promise<boolean>) | null
  /** Why a message did not go, or null when one is on its way: said in the tray above the box. */
  onRefusal: (why: string | null) => void
}): React.JSX.Element {
  const transport = useConversationTransport()
  const key = `${workspaceId}\0${owner}\0${lane.id}`
  const [draft, setDraft] = useState(() => laneDrafts.get(key) ?? '')
  const [sending, setSending] = useState(false)
  const skips = skipQuestion !== null && draft.trim().length > 0
  // Kept with each change, and not by an effect: a message can land once this view is gone.
  const write = (text: string) => {
    laneDrafts.set(key, text)
    setDraft(text)
  }
  const send = async () => {
    const message = draft.trim()
    if (!message || sending) return
    setSending(true)
    setRefusal(null)
    try {
      // After a restart the chat holds no session until it is sent something,
      // and its hidden view is what starts one. A paired machine wakes its own.
      const session = (await mountedChatViewFor(workspaceId, owner)?.ensureSession?.()) ?? sessionId
      if (!session) {
        setRefusal(copy.panels.agentChat.laneChatView.mainChatCouldNotStart)
        return
      }
      // No message goes into a turn that waits on an answer. A skip that was
      // refused says so itself, and the words stay in the box.
      if (skipQuestion && !(await skipQuestion())) return
      const result = await transport.messageSubagent!({ sessionId: session, toolUseId: lane.id, message })
      if (!result.ok) return setRefusal(result.message)
      // Only what went leaves the box: the person may have typed on meanwhile.
      const now = laneDrafts.get(key) ?? ''
      if (now.startsWith(draft)) write(now.slice(draft.length).trimStart())
    } catch (error) {
      setRefusal(errorMessage(error, copy.panels.agentChat.laneChatView.theMessageDidNotGo))
    } finally {
      setSending(false)
    }
  }
  return (
    <div
      data-chat-composer=""
      data-lane-composer=""
      className={`relative transition-colors ${COMPOSER_SURFACE_CLASS} ${FOCUS_RING_WITHIN_EDITOR_CLASS} border-[color:var(--border-default)]`}
    >
      <div className="px-5 pb-1 pt-4">
        <ComposerField
          contentAttributes={{ 'aria-label': copy.panels.agentChat.laneChatView.message(name) }}
          value={draft}
          historyScope={key}
          onChange={write}
          onKeyDown={(event) => {
            if (isImeKey(event) || event.key !== 'Enter' || event.shiftKey) return
            event.preventDefault()
            void send()
          }}
          placeholder={
            skipQuestion
              ? copy.panels.agentChatView.sendAMessageToSkipThe
              : copy.panels.agentChat.laneChatView.sendAMessageTo(name)
          }
          className="max-h-[280px] min-h-[40px] w-full text-body"
        />
      </div>
      <div className="flex items-center justify-end gap-2 px-3 pb-3">
        {stop ? <StopAgentButton laneId={lane.id} stop={stop} size="md" /> : null}
        <SendButton
          size="sm"
          aria-label={skips ? undefined : copy.panels.agentChat.laneChatView.send}
          disabled={!draft.trim() || sending}
          onClick={() => void send()}
          className={skips ? 'shrink-0 px-3' : 'w-control-sm shrink-0'}
        >
          {skips ? copy.panels.agentChatView.skipAndSend : <SendGlyph className="icon-sm shrink-0" />}
        </SendButton>
      </div>
    </div>
  )
}
