import React, { useEffect, useMemo, useState } from 'react'
import { ChatGlyph, resolveEnabledWorkspaceType } from '../../AppIcons'
import CliIcon from '../../CliIcon'
import { PromptCacheMark } from '../PromptCacheMark'
import { chatCompactsByItself } from '../chatAutoCompact'
import type { ConversationSessionSummary } from '../../../../../shared/conversation-runtime'
import type { BranchPullRequest } from '../../../../../shared/git/pull-request'
import { conversationSummaryPhase } from '../../../../../shared/conversation/phase'
import {
  conversationFinishedAt,
  conversationLineMark,
  conversationLineText,
  conversationsWithTabs,
  workspaceIsWorking,
} from './conversationLines'
import { useSidebarGitSummaries } from '../useSidebarGitSummaries'
import { terminalLinesOf } from '../terminalLines'
import { ConversationPeekPopover } from '../ConversationPeekPopover'
import { hostPlatform } from '../../../clientCapabilities'
import { PullRequestWatchWords, RowPullRequestMark, watchedPullRequest } from '../PullRequestMark'
import { LocalServersRowMark } from '../LocalServerMarks'
import type { WorkspaceLocalServers } from '../useLocalServers'
import { pullRequestsForRow, type ConversationPullRequests } from '../useConversationPullRequests'
import { activityAt, peekStatusOf, rowConversationPeekIdentities } from '../conversationPeekRow'
import type { ConversationPeekServer } from '../ConversationPeekCard'
import { revealAgentTerminalTab } from '../../../utils/agentTabReveal'
import { openUrlInPane } from '../pane/browser/openInPane'
import { cancelOpenIntent, intendToOpenWorkspace, openingWorkspace } from '../sidebarChatPrefetch'
import { changelistOwnerId } from '../../../../../shared/git/changelists'
import { FOCUS_RING_CLASS } from '../../ui/tokens'
import {
  IconButton,
  LifecycleGlyph,
  StarGlyph,
  StatusDot,
  Tooltip,
  TooltipsSuppressed,
  TruncatedText,
  WorkingMark,
} from '../../ui'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { selectChatViewOfWorkspace } from '../../../store/windowChatViews'
import type { Workspace } from '../../../../../shared/workspace'
import { usePendingEditorReveal } from '../../../utils/agentEditorReveal'
import { hasHighlightOverride, isStarred } from '../../../utils/highlight'
import { dataTransferHasTabDrag } from '../../../utils/tabDragPayload'
import { useRelativeNowFor } from '../../../hooks/useRelativeNow'
import { chatMachineName, useChatMachineRef } from '../../../hooks/useMachineIdentity'
import { formatRelativeMs, formatRelativeMsAgo, relativeFromNow } from '../../../utils/relativeTime'
import { deriveWorkspaceRunGlyph } from '../../../utils/workspaceRunGlyph'
import { isSettledWorkspace } from '../../../utils/workspaceSettle'
import { openDiffTab } from '../pane/popout/panePopOutHost'
import { snoozeWakeLabel } from '../../../utils/workspaceSnooze'
import { workspaceRowEmphasis } from '../../../utils/workspaceRowEmphasis'
import { BULK_SELECTED_ROW_CLASS } from './sidebarBulkSelection'
import { isScheduledRunChat } from '../../../utils/scheduledAgentRuns'
import { selectMeshPanesByWorkspaceId, type MeshPane } from './folderGroups'
import {
  activeRowClass,
  activityLabel,
  activityTone,
  attentionRowClass,
  doneRowClass,
  inactiveHighlightClass,
  ROW_SEAT_CLASS,
  ROW_STATUS_CLASS,
  SEAT_STEPS_ASIDE_CLASS,
  type Activity,
} from './rowStyle'
import {
  AttentionPulse,
  ChatJumpHint,
  ProjectLine,
  RenameField,
  RowPieces,
  ScheduledRunGlyph,
  SETTLE_TICK_GLYPH,
  WAKE_ALARM_GLYPH,
  WorkingSeatMark,
  type RowMachine,
} from './rowParts'
import { placeRowPieces, rowLinesOf, type ResolvedChatRowLayout } from './chatRowLayout'
import { TerminalLineView } from './TerminalLineView'
import { cancelNextMiddleButtonRelease } from '../../../utils/middleButtonRelease'
import { copy as appCopy } from '../../../../../shared/copy'
import type { ChatRowHandlers, ChatRowOptions, DropSide } from './chatRowProps'

const NO_MESH_PANES: readonly MeshPane[] = []
const EMPTY_PULL_REQUESTS: readonly BranchPullRequest[] = []
const NO_CONVERSATIONS: readonly ConversationSessionSummary[] = []

export type TerminalRecency = {
  hasRunning: boolean
  idleSince: number | null
  lastInputAt: number | null
  // When the current turn started, for the row's working counter. Null whenever
  // nothing in the workspace is working.
  workingSince: number | null
}

export type RowGitSummaries = ReturnType<typeof useSidebarGitSummaries>

// How long a row that was just settled holds its seat open: the flourish's
// ring and tick (`.settle-mark-flourish`, one pulse) plus a beat to read the
// state they land on.
const SETTLE_FLOURISH_MS = 1200

type WorkspaceRowProps = {
  workspace: Workspace
  fKey: string
  options: ChatRowOptions
  active: boolean
  activity: Activity
  recency: TerminalRecency | undefined
  wokeAt: number | null
  unseenDoneMark: boolean
  resident: boolean
  dropMark: DropSide | null
  isTabDropTarget: boolean
  liveSessions: TerminalSessionSnapshot[]
  peekSessions: TerminalSessionSnapshot[]
  conversationSessions: readonly ConversationSessionSummary[]
  /** Only this row's checkouts, so a sweep that moved another row's numbers leaves this one alone. */
  gitSummaries: RowGitSummaries
  rowConversationPullRequests: ConversationPullRequests[string] | undefined
  /** Agent → the pull requests its conversation opened: what each chat line wears. */
  chatLinePullRequestsByAgent: ConversationPullRequests | undefined
  rowLocalServers: WorkspaceLocalServers[string] | undefined
  moduleOverrides: ReturnType<typeof useWorkspaceStore.getState>['appSettings']['modules']
  /** In a selection of several chats; undefined while there is none, so no row claims a selected state. */
  bulkSelected?: boolean
  /** What has been typed for the chat's new name; null while it is not being renamed. */
  renameValue: string | null
  renameInputRef: React.RefObject<HTMLInputElement | null>
  /** The lines every row draws (`sidebar/chatRowLayout.ts`): one object, which changes only with the setting. */
  pieceLayout: ResolvedChatRowLayout
  handlers: ChatRowHandlers
}

/**
 * One chat's row. Memoized: it re-renders when something about THIS row
 * changes, not whenever the sidebar does. Its clock is its own
 * (`useRelativeNow`), so the idle and wake labels advance without the list
 * above them re-rendering.
 */
export const WorkspaceRow = React.memo(function WorkspaceRow({
  workspace,
  fKey,
  options,
  active,
  activity,
  recency,
  wokeAt,
  unseenDoneMark,
  resident,
  dropMark,
  isTabDropTarget,
  liveSessions,
  peekSessions,
  conversationSessions,
  gitSummaries,
  rowConversationPullRequests,
  chatLinePullRequestsByAgent,
  rowLocalServers,
  moduleOverrides,
  bulkSelected,
  renameValue,
  renameInputRef,
  pieceLayout,
  handlers,
}: WorkspaceRowProps) {
  const {
    setWorkspaceSnoozed,
    settleWorkspaceById,
    setWorkspaceSettled,
    handleRowDragStart,
    handleRowDragOver,
    handleRowDrop,
    handleDragEnd,
    offerTabDrop,
    leaveTabDrop,
    handleTabDropOnRow,
  } = handlers
  // Every time this row draws, read off the clock: a tick that leaves all of
  // them as they were leaves the row alone, which on a list of rows idle for
  // hours is nearly every tick. A label added below that reads `now` belongs
  // here too, or it waits for some other change to advance.
  const now = useRelativeNowFor((at) => {
    const stamps = [
      recency?.lastInputAt,
      recency?.idleSince,
      wokeAt,
      ...rowLines.lines.map((line) => line.idleSince),
      ...peekSessions.map(activityAt),
      ...conversationSessions.map(conversationFinishedAt),
    ]
    const wake = asleepUntil === null ? '' : `${snoozeWakeLabel(asleepUntil, at)}|${relativeFromNow(asleepUntil, at)}`
    return `${stamps.map((stamp) => formatRelativeMs(stamp, at)).join('|')}|${wake}`
  })
  // An agent's editor reveal waiting for this workspace to be shown.
  const revealPending = usePendingEditorReveal(workspace.id)
  // Whether a chat line's agent compacts by itself before its cache goes
  // cold, so its mark says so in blue rather than warning (chatAutoCompact.ts).
  const autoCompactByDefault = useWorkspaceStore((s) => s.appSettings.autoCompactChats)
  const compactsByItself = (session: ConversationSessionSummary) =>
    chatCompactsByItself(workspace, session.providerId, autoCompactByDefault)
  const flatProject = options.flatProject ?? null
  // The machine the row runs on, for its mark (owner ruling 2026-10-04). A
  // row here is this computer's chat (another environment's is its address
  // row), so the one it wears is the WSL distribution its terminals run in.
  // Null on this computer, which wears no mark.
  const workspaceMachineRef = useChatMachineRef(null, workspace.hostId) // chat-locality-allow: the row's mark of where its terminals run
  const rowMachineName = chatMachineName(null, workspace.hostId) // chat-locality-allow: the row's name for where its terminals run
  const rowMachine: RowMachine | null =
    rowMachineName && workspaceMachineRef ? { ref: workspaceMachineRef, name: rowMachineName } : null
  // The lines the person's layout draws (owner request 2026-12-13,
  // `sidebar/chatRowLayout.ts`), for where this row sits: the project only
  // where no folder header above says it, and the machine only for a chat
  // that runs somewhere else and is not under a By connection fold, which
  // already names it. A layout without the agents' lines leaves them to the
  // peek that opens on hover, which carries what they said.
  const pieceLines = rowLinesOf(pieceLayout, {
    tree: !flatProject,
    machine: rowMachine !== null && !options.inConnectionFold,
  })
  const placed = placeRowPieces(pieceLines, flatProject !== null)
  // A chat whose agent has Studio watching a pull request reads as working
  // between its turns, the way a chat with a monitor running does: it is
  // waiting to be woken, not done. Its seat wears the working mark, and Settle
  // stays open (`settleBlocked` reads the agents, not this): settling it is
  // how a person stops the watch along with the chat.
  const rowWatchedPullRequest = useMemo(
    () =>
      watchedPullRequest([
        ...Object.values(chatLinePullRequestsByAgent ?? {}).flat(),
        ...(rowConversationPullRequests ?? []),
      ]),
    [chatLinePullRequestsByAgent, rowConversationPullRequests],
  )
  const seatActivity: Activity = activity === 'idle' && rowWatchedPullRequest ? 'working' : activity
  const tone = activityTone(seatActivity)
  // A row whose module ships a run-glyph provider carries that lifecycle
  // glyph in the status slot instead of the dot + recency idiom: the run
  // state (spinner / needs input / paused / failed / done) is the signal such
  // a workspace wants. Recency still drives ordering and survives in the
  // glyph's tooltip.
  const runGlyph = deriveWorkspaceRunGlyph(workspace)
  const runGlyphRecencyAgo =
    runGlyph && typeof recency?.lastInputAt === 'number' ? formatRelativeMsAgo(recency.lastInputAt, now) : null
  const runGlyphLabel = runGlyph
    ? appCopy.workspace.workspaceSidebar.lastTyped(runGlyph.label, runGlyphRecencyAgo)
    : null
  const idleRecencyText = typeof recency?.idleSince === 'number' ? formatRelativeMs(recency.idleSince, now) : ''
  // The countdown a sleeping row wears in the shelf, and the mark a woken one
  // wears in the active list until it is opened. Mutually exclusive by
  // construction: `workspaceWokeAt` is null while the row is still asleep.
  const asleepUntil = options.snoozed ? (workspace.snoozedUntil ?? null) : null
  // A resting row only draws while it is the row you are in (`isShelved`), so
  // this is the settled chat you just settled or just opened. Settling it used
  // to look like nothing at all: the row stays put, and its seat went on
  // offering the same grey tick. The seat now says it rested — a green tick in
  // a ring, which un-settles on the next click — and the moment it happens
  // plays once (`.settle-mark-flourish`), with the seat pinned open for the
  // length of it so the cursor leaving, or the row shrinking as its terminals
  // die, cannot hide the one frame that answers the click. Derived in render
  // rather than an effect so the first paint after the click already has it.
  const settled = isSettledWorkspace(workspace)
  const [settleFlourish, setSettleFlourish] = useState(false)
  const [seenSettled, setSeenSettled] = useState(settled)
  if (seenSettled !== settled) {
    setSeenSettled(settled)
    setSettleFlourish(settled)
  }
  useEffect(() => {
    if (!settleFlourish) return
    const timer = window.setTimeout(() => setSettleFlourish(false), SETTLE_FLOURISH_MS)
    return () => window.clearTimeout(timer)
  }, [settleFlourish])
  const showRecencyText =
    !runGlyph &&
    seatActivity === 'idle' &&
    !!recency &&
    !recency.hasRunning &&
    !!idleRecencyText &&
    // The wake countdown and the Woke mark each take this seat when they
    // apply: two numbers in one 44px slot is a row saying nothing twice.
    !options.snoozed &&
    wokeAt === null
  // The row that wants you: it wears the gold treatment instead of a dot.
  const needsAttention = activity === 'needs-input'
  // The row that finished while you were away: the same treatment in green,
  // held until you open it. Gold outranks it when both apply.
  // A sleeping row never wears the green "finished while you were away" wash,
  // and never pulses. The mark is a request for attention, and this row's
  // person has just declined to give it; a chat whose terminals are suspended
  // is not finishing anything anyway. The wash is waiting for them when the
  // row wakes, which is when it is news again.
  const unseenDone = !needsAttention && !options.snoozed && unseenDoneMark && !rowWatchedPullRequest
  // A chat whose worktree the cleanup gave back (`worktree.reclaimedAt`) has
  // no folder on disk, and that is expected, not broken: opening it checks the
  // worktree out again (chatWorktreeRestore.ts). So it never wears the
  // strike-through and the warning triangle of a folder that went missing;
  // No new mark: the row reads like any other parked worktree chat. A restore
  // that fails drops the mark, and the row then reads as missing, which it is.
  const worktreeReclaimed = workspace.worktree?.reclaimedAt !== undefined
  const folderMissing = workspace.folderMissing === true && !worktreeReclaimed
  const starred = isStarred(workspace.highlight)
  // "Hot": at least one resident (live-PTY) agent — instant to switch into.
  // Said in words for a screen reader, and since 2026-09-09 it is also what
  // lights the row: an agent alive in a chat is what makes it a place you can
  // work, whatever its clock says (owner).
  // How loudly this row is drawn — weight for the rows with an agent in them,
  // the row you are in, and the rows asking for you; muted ink for the rest.
  // No clock: the row's idle label reports time, and weight reports use.
  const emphasis = workspaceRowEmphasis({
    resident,
    selected: active,
    working: seatActivity === 'working',
    wantsYou: needsAttention || unseenDone,
  })
  const highlighted = hasHighlightOverride(workspace.highlight)
  const rowKey = `${options.keyPrefix ?? ''}${workspace.id}`
  // The row's lines: one per open terminal —
  // the local live sessions AND the mesh panes the layout mounts from
  // other machines.
  // Owner ruling 2026-09-04 (the-diff-an-agent-made, decision 9): a row with
  // no open terminal is the one-liner it always was — title only, with idle
  // recency keeping its old seat in the line-1 status cluster. Its branch and
  // ±lines are not facts about a chat that is not running; they are the
  // checkout's current state, which a parked chat has no claim on. So the
  // lines, and everything on them, are gated on liveness: no terminal, no
  // line. (The poll above already asks about live rows only; the gate here
  // keeps the render honest even mid-transition.)
  const rowTitle = workspace.name
  // Live while a terminal, a chat agent or a pane from another machine stands
  // in it. A chat on another environment is never this row: its address row is.
  // The panes and the tabs are the chat's view's (`windowChatViews.ts`).
  const meshPanes = useWorkspaceStore((s) => selectMeshPanesByWorkspaceId(s).get(workspace.id)) ?? NO_MESH_PANES
  const rowLayout = useWorkspaceStore((s) => selectChatViewOfWorkspace(s, workspace.id)?.layoutModel)
  const rowIsLive = liveSessions.length > 0 || conversationSessions.length > 0 || meshPanes.length > 0
  // A sleeping row is the one-liner by construction: it is waiting on a
  // clock, and a checkout's branch and ±lines are not facts about that.
  const rowLines =
    rowIsLive && !options.snoozed
      ? terminalLinesOf({
          workspace,
          sessions: liveSessions,
          meshPanes,
          summaries: gitSummaries,
        })
      : { lines: [], overflow: 0 }
  // What this chat holds once nothing is running in it. A parked row no longer
  // shows its worktree's branch (owner request 2026-12-18): the app made the
  // name up, and the pull request says what a person wants to know about the
  // work. The branch is on the card. A row WITH lines
  // draws its marks on those lines, where they belong to the agent that
  // opened them; this is only ever the fallback for a row with none
  // (`pullRequestsForRow`), and it spans every agent the chat ever had —
  // "in the sidebar, we should just see all the pull requests that are
  // related to a particular conversation" (owner, 2026-09-10).
  //
  // Merged ones included, deliberately. The mark is this chat's record and it
  // keeps holding a merged pull request; the DIFF is the separate live
  // reading, and it empties itself once the branch lands.
  const parkedPullRequests = pullRequestsForRow({
    hasLiveLines: rowLines.lines.length > 0,
    conversation: rowConversationPullRequests,
  })
  // Settle waits while an agent in the chat works (`settleWorkspaceById`).
  const settleBlocked = workspaceIsWorking(activity, conversationSessions, liveSessions)
  // The seat's tick and a middle press on the row: the one way a row is put
  // away. A row already resting has nothing more to do.
  const settleRow = () => {
    if (settleBlocked || settled) return
    settleWorkspaceById(workspace.id)
  }
  const tabbedConversations = useMemo(
    () => conversationsWithTabs(conversationSessions, rowLayout),
    [conversationSessions, rowLayout],
  )
  const visibleConversations = rowIsLive && !options.snoozed ? tabbedConversations : NO_CONVERSATIONS
  // A chat's pull requests sit on its chat's line, just after the agent's
  // mark, as a terminal line's do: the ones THAT chat's agent opened, which
  // the record files under its conversation. What the row holds besides
  // (an agent that is gone, a terminal agent's) keeps a line of its own.
  const chatLinePullRequestsOf = (agentId: string): readonly BranchPullRequest[] =>
    chatLinePullRequestsByAgent?.[agentId] ?? EMPTY_PULL_REQUESTS
  const chatLineWatches = (session: ConversationSessionSummary): boolean => {
    const phase = conversationSummaryPhase(session)
    return (
      (phase === 'completed' || phase === 'idle') &&
      watchedPullRequest(chatLinePullRequestsOf(session.agentId)) !== null
    )
  }
  const onChatLines = new Set(
    visibleConversations.flatMap((session) => chatLinePullRequestsOf(session.agentId).map((pr) => pr.url)),
  )
  const rowOnlyPullRequests =
    onChatLines.size > 0 ? parkedPullRequests.filter((pr) => !onChatLines.has(pr.url)) : parkedPullRequests
  // The second line is for a pull request that no agent's line wears, and for
  // what it waits on when it is watched.
  const parkedLine = rowOnlyPullRequests.length > 0
  const metaHasSubstance = rowLines.lines.length > 0 || visibleConversations.length > 0 || parkedLine
  const seatOnAgentLines = placed.seatMayRideAgentLines && metaHasSubstance

  // The row's status seat: run glyph / working mark + elapsed / tone dot /
  // idle recency, with the hover-revealed row actions layered over it.
  //
  // Owner ruling 2026-09-04: this used to live on line 1, where its
  // permanently reserved 44px plus its gap cost every title a fifth of the
  // sidebar's content column. It now rides line 2's trailing edge whenever
  // there IS a line 2, so the title claims the full width the way list-row
  // says it should; a row with no meta to show keeps the seat exactly where
  // it was, and stays exactly the height it was.
  const rowActionsOverlay = (
    <>
      {/* Hover-and-focus-revealed row actions: keyboard focus surfaces them
          (group-focus-within) so they are reachable and never a focus trap
          on an invisible control. They take the place of the time
          (`ROW_SEAT_CLASS`). There is no "More actions" button (owner
          request 2026-12-13): a right-click opens the row's menu, and so do
          the keyboard's menu key and Shift+F10 on the focused row. */}
      <span className="pointer-events-none absolute inset-y-0 right-0 inline-flex items-center gap-0.5 opacity-0 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-data-[settle-flourish]:pointer-events-auto group-data-[settle-flourish]:opacity-100">
        {/* The one-click seat is rest, not removal (settled-chats,
            2026-09-07). It used to be the ✕, which terminates the row's
            terminals and removes the chat — the irreversible gesture in the
            cheapest place on the row, and against this epic's own thesis
            that a chat comes to rest instead of vanishing. Settle, the one
            you make fifty times a day and can undo with the next click,
            takes the seat, and since 2026-10-21 it is the only way a row is
            put away: Close is gone from the menu, the keyboard and the
            middle button alike, so a chat holding nothing but a shell goes
            the way every other chat goes.

            Neutral ink, deliberately: green already means "an agent
            finished while you were away — come look" on this exact surface
            (`doneRowClass` washes the whole row in --tone-good-faint), so a
            green tick would be the opposite instruction in the same hue six
            pixels away — the mistake the green ring was struck down for
            (owner ruling 2026-09-05). The tick's SHAPE says done; it does
            not need the tone to say it.

            */}
        {settled ? (
          /* The settled seat: the same tick, drawn smaller inside a ring and
             in the good tone. Green here does not collide with the ruling
             above: that was about the resting AFFORDANCE on every row, and
             this is a state that one row — the one you are in — is in. The
             ring is what says it without colour; the label says it in words. */
          <Tooltip content={appCopy.workspace.workspaceSidebar.unSettle}>
            <IconButton
              size="3xs"
              onClick={(event) => {
                event.stopPropagation()
                setWorkspaceSettled(workspace.id, false)
              }}
              tone="quiet"
              aria-label={appCopy.workspace.workspaceSidebar.unSettle2(workspace.name)}
            >
              <svg
                viewBox="0 0 16 16"
                fill="none"
                className={`icon-xs settle-mark${settleFlourish ? ' settle-mark-flourish' : ''}`}
                aria-hidden="true"
              >
                <circle
                  className="settle-mark-ring"
                  cx="8"
                  cy="8"
                  r="6.9"
                  stroke="currentColor"
                  strokeWidth="1.2"
                  pathLength={1}
                  transform="rotate(-90 8 8)"
                />
                <path
                  className="settle-mark-tick"
                  d="M5.1 8.25L7 10.15L10.9 6.1"
                  stroke="currentColor"
                  strokeWidth="1.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                />
              </svg>
            </IconButton>
          </Tooltip>
        ) : options.snoozed ? (
          /* The one-click seat on a sleeping row is Wake. Settle is wrong
             here — the row is not asking to be called finished, it is
             waiting on a clock — and an undo arrow would be saying "put
             this back" about a state the row is going to leave on its own
             anyway. The alarm-bell shape says the clock
             is what you are cancelling. */
          <Tooltip content={appCopy.workspace.workspaceSidebar.wakeNow}>
            <IconButton
              size="3xs"
              onClick={(event) => {
                event.stopPropagation()
                setWorkspaceSnoozed(workspace.id, null)
              }}
              tone="quiet"
              aria-label={appCopy.workspace.workspaceSidebar.wake2(workspace.name)}
            >
              {WAKE_ALARM_GLYPH}
            </IconButton>
          </Tooltip>
        ) : (
          <Tooltip
            content={
              settleBlocked
                ? appCopy.workspace.workspaceSidebar.settleOnceItsAgentsFinish
                : appCopy.workspace.workspaceSidebar.settle
            }
          >
            {/* `aria-disabled`, not `disabled`: a disabled button takes no
                hover and no focus, so the tooltip saying why it waits could
                never open. `settleWorkspaceById` refuses a working chat too. */}
            <IconButton
              size="3xs"
              onClick={(event) => {
                event.stopPropagation()
                settleRow()
              }}
              tone="quiet"
              aria-disabled={settleBlocked || undefined}
              aria-label={appCopy.workspace.workspaceSidebar.settle3(workspace.name)}
            >
              {SETTLE_TICK_GLYPH}
            </IconButton>
          </Tooltip>
        )}
      </span>
    </>
  )
  // The status, and whether the row's actions take its place on hover.
  const statusContent = (overlaid: boolean) => (
    <>
      {/* The status and the row actions swap in one frame: a cross-fade drew
          the clock and the actions over each other for its whole length. */}
      <span className={`inline-flex items-center gap-1 ${overlaid ? SEAT_STEPS_ASIDE_CLASS : ''}`}>
        {runGlyph && runGlyphLabel ? (
          <Tooltip content={runGlyphLabel}>
            <LifecycleGlyph state={runGlyph.state} live={runGlyph.live} label={runGlyphLabel} />
          </Tooltip>
        ) : null}
        {/* Active work earns the working mark; the other
            attention states keep the tone dot. */}
        {/* An attention row renders NO dot: the row's own gold surface is the
            mark, and status-dot's spec calls a dot beside something already
            saying the same thing a reject-on-sight. Working and failed keep
            their marks — neither tints the row. */}
        {!runGlyph && tone && !needsAttention ? (
          seatActivity === 'working' ? (
            // How long the turn has been running is in the mark's tooltip.
            // The workspace-level activity decides WHETHER work is in flight
            // (hooks are the authority on that); the terminal snapshot only
            // supplies the timestamp.
            <WorkingSeatMark
              label={
                activity === 'working' || !rowWatchedPullRequest
                  ? activityLabel(seatActivity)
                  : appCopy.workspace.workspaceSidebar.watchingPullRequest(rowWatchedPullRequest.number)
              }
              since={typeof recency?.workingSince === 'number' ? recency.workingSince : null}
            />
          ) : (
            <StatusDot tone={tone.tone} pulse={tone.pulse} label={activityLabel(seatActivity)} />
          )
        ) : null}
        {/* A sleeping row says when it comes back — the one thing it is for.
            Same seat, same type step and the same muted ink as the idle
            clock it stands in for, because it is the same kind of reading. */}
        {asleepUntil !== null ? (
          <Tooltip
            content={appCopy.workspace.workspaceSidebar.wakes(
              relativeFromNow(asleepUntil, now),
              new Date(asleepUntil).toLocaleString(),
            )}
          >
            <span className="text-meta tabular-nums text-[color:var(--text-subtle)]">
              <span aria-hidden="true">{snoozeWakeLabel(asleepUntil, now)}</span>
              <span className="sr-only">
                {appCopy.workspace.workspaceSidebar.wakesInWhen(snoozeWakeLabel(asleepUntil, now))}
              </span>
            </span>
          </Tooltip>
        ) : null}
        {/* A row that came back. The list's order is static, so nothing about
            its position says it returned; this is the whole of the signal,
            and opening the row spends it. Muted, not gold: gold on this
            surface means "the agent is waiting on you", which a woken row is
            not necessarily doing. */}
        {wokeAt !== null ? (
          <Tooltip
            content={appCopy.workspace.workspaceSidebar.woke(
              formatRelativeMsAgo(wokeAt, now) || appCopy.workspace.workspaceSidebar.justNow,
            )}
          >
            <span className="text-meta text-[color:var(--text-subtle)]">
              {appCopy.workspace.workspaceSidebar.woke2}
            </span>
          </Tooltip>
        ) : null}
        {showRecencyText ? (
          <Tooltip
            content={appCopy.workspace.workspaceSidebar.idle(
              formatRelativeMsAgo(recency!.idleSince!, now),
              new Date(recency!.idleSince!).toLocaleString(),
            )}
          >
            <span
              className={`text-meta tabular-nums ${
                emphasis === 'quiet' ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--text-muted)]'
              }`}
            >
              <span aria-hidden="true">{idleRecencyText}</span>
              <span className="sr-only">
                {appCopy.workspace.workspaceSidebar.idleAgo(formatRelativeMsAgo(recency!.idleSince!, now))}
              </span>
            </span>
          </Tooltip>
        ) : null}
      </span>
    </>
  )
  // The seat that carries the row's actions, and the status with them when
  // the layout puts it here; the status on a later line is drawn alone, and
  // a row without it keeps the actions where they always were.
  const statusSeat = (
    <span className={ROW_SEAT_CLASS}>
      {placed.statusLine === 0 || seatOnAgentLines ? statusContent(true) : null}
      {rowActionsOverlay}
    </span>
  )
  const trailingOf = (index: number): React.ReactNode =>
    seatOnAgentLines ? null : index === 0 ? (
      statusSeat
    ) : index === placed.statusLine ? (
      <span className={ROW_STATUS_CLASS}>{statusContent(false)}</span>
    ) : null

  // The row's conversation peek (2026-09-07). The row says what the chat is
  // CALLED; the card says what was actually asked — the message that started
  // it, everything sent since, and the model and session behind it. Null when
  // there is no session id worth asking about: nothing to read, and a card
  // that only restated the row's own title is the noise this replaced.
  //
  // Note the map: every session main knows about, running or not, and then
  // the row's own agent records. Whether the PROCESS is alive is not the
  // question — whether there is an id to ask about is.
  // One identity per agent (2026-09-09): the card opens from the agent line
  // the pointer is on, and a chat with a single agent opens from its row.
  // What the chat holds rides the card too (owner, 2026-11-15): each agent's
  // pull requests as the record files them, the servers its agents started,
  // and a way into each agent. A chat followed from a paired machine has no
  // session here, so its card is built from what that machine's list says.
  const localPeekIdentities = rowConversationPeekIdentities({
    workspace,
    sessions: peekSessions,
    conversations: conversationSessions,
    status: peekStatusOf(seatActivity, idleRecencyText, recency?.workingSince ?? null),
    now,
    platform: hostPlatform(),
    pullRequestsByAgent: chatLinePullRequestsByAgent,
    rowPullRequests: rowConversationPullRequests,
    servers: rowLocalServers,
    openAgent: (agentId, name) => {
      revealAgentTerminalTab({ workspaceId: workspace.id, agentId, name })
    },
    openServer: (server: ConversationPeekServer) => {
      if (!openUrlInPane(workspace.id, server.url)) void window.api?.openExternal?.(server.url)
    },
  })
  const peekIdentities = localPeekIdentities
  const hasPeek = peekIdentities.length > 0
  // The whole row is the peek's hover target (owner ruling 2026-09-07), which
  // costs the title its own tooltip. `TruncatedText` opens one the moment a
  // title is clipped, and with the card opening from the same row that would
  // be a second surface over the first — saying the same name the card's
  // header is already saying in full. So where there IS a peek the title
  // truncates plainly and the card carries the name.
  //
  // Only where there is one. A row with no agent session opens no card, and
  // dropping the tooltip there too would leave a long chat name with no way
  // to be read at all — so that row keeps `TruncatedText` exactly as it was.
  // `TruncatedText` itself is untouched; this is only how the row uses it.
  const titleClusterClass = `flex min-w-0 flex-1 items-center gap-1.5 ${folderMissing ? 'line-through decoration-[color:var(--text-subtle)]' : ''}`
  // `flex-auto`, not `flex-1`: the title starts from its own width, so a
  // project name beside it gives way first (`RowPieces`). From a zero width
  // it got only what the name left over.
  const titleClass = `min-w-0 flex-auto ${
    // Weight ONLY, and for every row anyone is using — the row you are in,
    // the ones working, the ones that want you, and anything touched inside
    // the hour. The ink lift stays selection's channel, not weight's: the
    // selected row is the one that also brightens (its row class carries
    // `--text-strong`), so a bold row never reads as the row you are in
    // (design-system/patterns/selection.html). It is also what keeps the
    // mark honest on an attention row, where a second ink would cancel the
    // warn colour the row is wearing.
    emphasis === 'active' ? 'font-semibold' : ''
  } ${
    // The background tier: a chat nobody is using sits at `text.muted` and
    // lifts to `text.default` on hover — reaching for one is never reading dim
    // text. It sat at `text.subtle` until 2026-11-04, which put a whole column
    // of titles a person scans for at the faintest step the rail has; a step
    // brighter still recedes behind the rows in use. Selection's own ink lift
    // never reaches here: a selected row is `active`.
    emphasis === 'quiet' ? 'text-[color:var(--text-muted)] group-hover:text-[color:var(--text-default)]' : ''
  }`
  const titleClusterContent = (
    <>
      {/* The pieces the layout puts before the title on its line: where the
          row runs when it is not here, and the project where no folder
          header above says it. */}
      {placed.beforeTitle.length > 0 ? (
        <RowPieces pieces={placed.beforeTitle} project={flatProject} machine={rowMachine} dim={emphasis === 'quiet'} />
      ) : null}
      {/* A schedule started this chat. Beside the title in both shapes of the
          list: the project line says where a chat is, not how it began. */}
      {isScheduledRunChat(workspace) ? <ScheduledRunGlyph scheduledAgentId={workspace.scheduledAgentId} /> : null}
      {starred ? (
        <StarGlyph
          filled
          className="icon-xs shrink-0 text-[color:var(--tone-warn)]"
          label={appCopy.workspace.workspaceSidebar.starred}
        />
      ) : null}
      {(() => {
        const RowMark = resolveEnabledWorkspaceType(workspace.mode, moduleOverrides)?.RowMark
        return RowMark ? <RowMark /> : null
      })()}
      {hasPeek ? (
        <span data-marquee-text="" className={`${titleClass} truncate`}>
          {rowTitle}
        </span>
      ) : (
        <TruncatedText as="span" text={rowTitle} className={titleClass} marquee />
      )}
      {placed.afterTitle.length > 0 ? (
        <RowPieces pieces={placed.afterTitle} project={flatProject} machine={rowMachine} dim={emphasis === 'quiet'} />
      ) : null}
      {resident ? <span className="sr-only">{appCopy.workspace.workspaceSidebar.agentsResident}</span> : null}
      {/* The gold surface is the visible mark; this is the same meaning
          in words, since no state may be carried by colour alone. */}
      {needsAttention ? <span className="sr-only">{appCopy.workspace.workspaceSidebar.needsYourInput}</span> : null}
      {unseenDone ? (
        <span className="sr-only">{appCopy.workspace.workspaceSidebar.finishedWhileYouWereAway}</span>
      ) : null}
      {revealPending ? (
        <span className="sr-only">{appCopy.workspace.workspaceSidebar.anAgentOpenedSomethingFor}</span>
      ) : null}
      {options.snoozed ? <span className="sr-only">{appCopy.workspace.workspaceSidebar.snoozed}</span> : null}
      {settled ? <span className="sr-only">{appCopy.workspace.workspaceSidebar.settled}</span> : null}
    </>
  )
  const titleCluster = hasPeek ? (
    <ConversationPeekPopover identities={peekIdentities} now={now} className={titleClusterClass}>
      {titleClusterContent}
    </ConversationPeekPopover>
  ) : (
    <span className={titleClusterClass}>{titleClusterContent}</span>
  )

  // The line that holds the title, with the row's pulses and drop marks
  // drawn just before it, which is where they have always sat in the row.
  const titleLineElement = (
    <>
      <AttentionPulse active={needsAttention} resetKey={workspace.id} />
      <AttentionPulse active={unseenDone} resetKey={workspace.id} tone="good" />
      {/* An agent opened a file or diff here while no window showed it: the
          row's own flash says something is waiting, and switching to the
          workspace opens it. Nothing else moves. */}
      <AttentionPulse active={revealPending} resetKey={workspace.id} />
      {dropMark === 'before' ? (
        <span
          aria-hidden="true"
          className="absolute inset-x-1 top-[-1px] h-[2px] rounded bg-[color:var(--accent-primary)]"
        />
      ) : null}
      {dropMark === 'after' ? (
        <span
          aria-hidden="true"
          className="absolute inset-x-1 bottom-[-1px] h-[2px] rounded bg-[color:var(--accent-primary)]"
        />
      ) : null}
      {isTabDropTarget ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 rounded-sm ring-2 ring-[color:var(--accent-primary)] ring-offset-0"
        />
      ) : null}

      <div className="flex min-w-0 items-center gap-2">
        {/* No identity slot on the row. Owner, 2026-09-02: the project's
          discovered logo belongs to the FOLDER header that names the project,
          not repeated once per chat beneath it, and the terminal glyph the
          logo-less rows fell back to said nothing a row of chats needs said.
          So the row opens on its title again, as it did before project logos'
          ruling C, and the whole slot — logo and glyph — moved up to the
          header (`FolderIdentityIcon`). Mode identity still reads from the
          row accent and the trailing run glyph. */}
        {renameValue !== null ? (
          <RenameField name={workspace.name} value={renameValue} inputRef={renameInputRef} handlers={handlers} />
        ) : (
          titleCluster
        )}

        {/* What this chat's agents have running: a dev server, a preview.
            On the title line rather than the meta line because it is about
            the chat as a whole and is live state, which a parked row with no
            second line still has. Drawn only while one is up. */}
        {rowLocalServers && renameValue === null ? (
          <LocalServersRowMark workspaceId={workspace.id} servers={rowLocalServers} dim={emphasis === 'quiet'} />
        ) : null}

        {folderMissing ? (
          <svg
            className="icon-xs shrink-0 text-[color:var(--tone-warn)]"
            viewBox="0 0 16 16"
            fill="none"
            aria-label={appCopy.workspace.workspaceSidebar.folderMissing}
          >
            <path d="M8 1L15 14H1L8 1Z" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
            <path d="M8 6V9M8 11.5V11.51" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
          </svg>
        ) : null}

        {/* A provider-derived run lifecycle is the ROW's state, not a terminal's, so
          when the LINES carry the seats it keeps line 1's trailing edge —
          a terminal's seat has no room for it. The parked worktree line
          below carries the row's own `statusSeat`, which already draws this
          glyph, so the condition is the lines and not `metaHasSubstance`:
          the two diverged the moment a lineless row could have a line 2,
          and asking the wrong one drew the glyph twice on any row whose
          module hands it one. */}
        {placed.agentsDrawn &&
        rowLines.lines.length > 0 &&
        (seatOnAgentLines || placed.statusLine !== placed.titleLine) &&
        runGlyph &&
        runGlyphLabel ? (
          <Tooltip content={runGlyphLabel}>
            <LifecycleGlyph state={runGlyph.state} live={runGlyph.live} label={runGlyphLabel} />
          </Tooltip>
        ) : null}
        {/* The seat, when this is the line that ends with it: a lineless
          row keeps it here, the one-liner it always was. */}
        {trailingOf(placed.titleLine)}
      </div>
    </>
  )
  // The agents' lines: the pull request of a chat with nothing running, a line
  // per terminal and per chat, and the count of the terminals past the limit.
  const agentLinesElement = (
    <>
      {parkedLine ? (
        // The same line container a terminal's line uses, so a parked row is
        // exactly as tall as a live one and its seat sits where every other
        // seat sits.
        <div
          className={`flex h-5 min-w-0 items-center gap-2 overflow-hidden text-meta ${
            emphasis === 'quiet' ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--text-muted)]'
          }`}
        >
          {/* The chat's pull request, where its branch used to be (owner
              request 2026-12-18), and what a watched one waits on. */}
          <RowPullRequestMark pullRequests={rowOnlyPullRequests} dim={emphasis === 'quiet'} />
          <PullRequestWatchWords pullRequests={rowOnlyPullRequests} dim={emphasis === 'quiet'} />
          {seatOnAgentLines ? statusSeat : null}
        </div>
      ) : null}
      {rowLines.lines.map((line, index) => {
        // An agent line's ±count is that agent's own work, so pressing it
        // opens that agent's changelist. The agent id comes from the row's
        // sessions rather than from the line, because a line is a drawing of
        // a terminal and the diff is a fact about the agent inside it.
        const lineSession =
          line.kind === 'agent' ? peekSessions.find((session) => session.sessionId === line.key) : undefined
        const lineAgentId = lineSession?.agentId ?? null
        // An agent's list is filed under the workspace its process was launched
        // in, which for one moved here from another chat is not this one.
        const lineListWorkspaceId = lineSession?.launchWorkspaceId ?? workspace.id
        return (
          <TerminalLineView
            key={line.key}
            line={line}
            now={now}
            seatOverlay={index === 0 && seatOnAgentLines ? rowActionsOverlay : undefined}
            disambiguate={rowLines.lines.length > 1}
            dim={emphasis === 'quiet'}
            rowOwnsStatus={!seatOnAgentLines}
            onOpenDiff={
              lineAgentId
                ? () =>
                    openDiffTab(workspace.id, {
                      diff: {
                        focusPath: null,
                        focusKind: null,
                        changelistId: changelistOwnerId({ workspaceId: lineListWorkspaceId, agentId: lineAgentId }),
                      },
                    })
                : undefined
            }
          />
        )
      })}
      {visibleConversations.map((session, index) => {
        const mark = conversationLineMark(session)
        return (
          <div
            key={session.sessionId}
            data-peek-session={session.sessionId}
            className={`flex h-5 min-w-0 items-center gap-2 overflow-hidden text-meta ${emphasis === 'quiet' ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--text-muted)]'}`}
          >
            <Tooltip content={mark.tooltip} placement="bottom" wrapperClassName="flex shrink-0 items-center">
              {/* The same ringed provider mark a terminal line wears
                  (TerminalLineView), so a chat and a terminal running the same
                  CLI say so in the same place; a provider that is not a CLI
                  keeps the chat glyph inside the same ring. */}
              <span
                role="img"
                aria-label={mark.runtimeLabel}
                className="flex size-icon-sm shrink-0 items-center justify-center rounded-full border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface-raised)]"
              >
                {mark.cli ? (
                  <CliIcon cli={mark.cli} className="icon-xs" />
                ) : (
                  <ChatGlyph className="icon-xs text-[color:var(--text-muted)]" />
                )}
              </span>
            </Tooltip>
            {/* The pull request that this chat's agent opened, after its
                mark, as a terminal line wears its own. */}
            <RowPullRequestMark pullRequests={chatLinePullRequestsOf(session.agentId)} dim={emphasis === 'quiet'} />
            {/* Between its turns, a chat babysitting its pull request says
                what the pull request waits on; while its agent works, the
                line says what the agent is doing, as any chat line does. */}
            {chatLineWatches(session) ? (
              <PullRequestWatchWords
                pullRequests={chatLinePullRequestsOf(session.agentId)}
                dim={emphasis === 'quiet'}
              />
            ) : (
              <span className="min-w-0 flex-1 truncate">{conversationLineText(session)}</span>
            )}
            {index === 0 && rowLines.lines.length === 0 && seatOnAgentLines ? (
              <>
                {/* A chat with no finished turn to rest on (running, waiting on
                    a person, brand new) has no idle cache to mark. */}
                <PromptCacheMark
                  reading={session.promptCache}
                  working={conversationFinishedAt(session) === null}
                  includeCold={false}
                  autoCompact={compactsByItself(session)}
                />
                {statusSeat}
              </>
            ) : seatOnAgentLines ? (
              <ConversationLineSeat
                session={session}
                now={now}
                autoCompact={compactsByItself(session)}
                watching={watchedPullRequest(chatLinePullRequestsOf(session.agentId))?.number ?? null}
              />
            ) : (
              // The flat list's row says when; the line says only the cache
              // about to go cold.
              <PromptCacheMark
                reading={session.promptCache}
                working={conversationFinishedAt(session) === null}
                includeCold={false}
                autoCompact={compactsByItself(session)}
              />
            )}
          </div>
        )
      })}
      {rowLines.overflow > 0 ? (
        <div
          className={`flex h-5 items-center text-micro ${
            emphasis === 'quiet' ? 'text-[color:var(--text-subtle)]' : 'text-[color:var(--text-muted)]'
          }`}
        >
          {appCopy.workspace.workspaceSidebar.moreTerminals(rowLines.overflow)}
        </div>
      ) : null}
    </>
  )
  // A layout's lines, top to bottom (`sidebar/chatRowLayout.ts`). A line of
  // the project and the machine is the flat stream's project line, which
  // takes the clock when it is the first line: the one line that is the same
  // shape on every row, which is what lets the eye find the clock without
  // reading the row. A folder glyph, not the project's logo: the logo belongs
  // to the one header that names the project (reversed 2026-09-02 for
  // exactly this), and this line is a row's filing, not a heading.
  const rowElement = (
    <div
      data-row-key={rowKey}
      data-workspace-id={workspace.id}
      // A pointer anywhere on the row slides a title too long to fit (utils/truncateMarquee).
      data-marquee=""
      // The tree puts one row in the tab order (`tabStopRef`).
      tabIndex={-1}
      onFocus={() => intendToOpenWorkspace(workspace.id)}
      // A pointer resting on the row reads its chat ahead of the click.
      onPointerEnter={() => intendToOpenWorkspace(workspace.id)}
      onPointerLeave={() => cancelOpenIntent(workspace.id)}
      // A press reads it without waiting for the pointer to rest: the click
      // that opens the chat follows when the button is let go.
      onPointerDown={(event) => {
        if (event.button === 0) openingWorkspace(workspace.id)
      }}
      // Drag-to-reorder is the tree's: it rewrites the stored order of a
      // folder's chats, and the flat stream is ordered by the clock, so a
      // drag there would move a row you cannot see moving. Dropping a
      // TERMINAL onto a chat is untouched — that is not about order.
      draggable={renameValue === null && !flatProject}
      onDragStart={(event) => {
        if (flatProject) return
        handleRowDragStart(event, workspace, fKey)
      }}
      onDragOver={(event) => {
        if (dataTransferHasTabDrag(event.dataTransfer)) {
          offerTabDrop(event, `workspace:${workspace.id}`)
          return
        }
        if (flatProject) return
        handleRowDragOver(event, workspace, fKey)
      }}
      onDragLeave={() => leaveTabDrop(`workspace:${workspace.id}`)}
      onDrop={(event) => {
        if (dataTransferHasTabDrag(event.dataTransfer)) {
          handleTabDropOnRow(event, workspace)
          return
        }
        if (flatProject) return
        handleRowDrop(event, workspace, fKey)
      }}
      onDragEnd={handleDragEnd}
      onClick={(event) => handlers.clickRow(event, workspace.id, () => handlers.onSelectWorkspace(workspace.id))}
      onDoubleClick={() => handlers.startRename(workspace.id)}
      onMouseDown={(event) => {
        if (event.button === 1) {
          event.preventDefault()
          // The release would paste the primary selection on Linux.
          cancelNextMiddleButtonRelease(event.currentTarget.ownerDocument.defaultView)
          settleRow()
        }
      }}
      onContextMenu={(event) => {
        event.preventDefault()
        handlers.openRowMenu(workspace.id, event.clientX, event.clientY)
      }}
      // design-tokens-allow: alignment — 26px inset after the 4px highlight rail puts the row title on the sidebar's 36px content column (see the layout note below); the flat stream has no folder header to sit under, so its rows give the indent back and start on the column's own 16px edge, where New chat starts
      // Two-line row: a column now — line 1 is the title
      // + status cluster, line 2 the meta (heads · provenance · branch ·
      // diff). min-h keeps a metaless row exactly the height it always was.
      className={`interactive group relative mx-1.5 my-0.5 flex min-h-control-sm cursor-pointer select-none flex-col justify-center gap-0.5 rounded-sm border-l-[4px] border-l-transparent py-1 pr-1.5 text-heading ${
        flatProject ? 'pl-1.5' : 'pl-[26px]'
      } ${FOCUS_RING_CLASS} ${
        needsAttention
          ? attentionRowClass(active)
          : unseenDone
            ? doneRowClass(active)
            : active
              ? activeRowClass(workspace)
              : bulkSelected
                ? BULK_SELECTED_ROW_CLASS
                : highlighted
                  ? `${inactiveHighlightClass(workspace)} text-[color:var(--text-default)] hover:bg-[color:var(--bg-surface-raised)] hover:text-[color:var(--text-strong)]`
                  : 'text-[color:var(--text-default)] hover:bg-[color:var(--bg-surface-raised)] hover:text-[color:var(--text-strong)]'
      } ${folderMissing ? 'opacity-70' : ''}`}
      role="treeitem"
      aria-current={active ? 'true' : undefined}
      aria-selected={bulkSelected}
      data-settle-flourish={settleFlourish ? '' : undefined}
    >
      {pieceLines.map((pieces, index) => {
        if (pieces[0] === 'agents') return <React.Fragment key="agents">{agentLinesElement}</React.Fragment>
        if (index === placed.titleLine) return <React.Fragment key="title">{titleLineElement}</React.Fragment>
        return (
          <ProjectLine
            key={`line-${index}`}
            project={flatProject}
            pieces={pieces}
            // A chat on another machine wears that machine's mark here too: in
            // the flat stream it IS an ordinary row of its project, so the mark
            // beside the project's folder is the only thing saying where it runs.
            machine={rowMachine}
            dim={emphasis === 'quiet'}
          >
            {trailingOf(index)}
          </ProjectLine>
        )
      })}
      {/* The number key that opens this row, while its modifier is held.
          Reads its own hint, so the hints coming and going re-render the
          rows that carry one and not this whole row's props. */}
      <ChatJumpHint rowKey={rowKey} />
    </div>
  )
  // The card is this row's hover surface where it has one, so nothing on the
  // row opens a tooltip of its own: not its readings, its marks, or its
  // actions (owner, 2026-12-10). The card says what they said.
  return <TooltipsSuppressed.Provider value={hasPeek}>{rowElement}</TooltipsSuppressed.Provider>
})

/**
 * A chat line's own seat, for a line that does not carry the row's: the
 * working mark while a turn or its background agents run, else how long since
 * its last turn finished — what a
 * terminal line's seat says (TerminalLineView), so a row with a terminal and a
 * chat can tell you when each one stopped. A chat waiting on a person says so
 * in its text; the row's gold surface is the mark.
 */
function ConversationLineSeat({
  session,
  now,
  watching = null,
  autoCompact = false,
}: {
  session: ConversationSessionSummary
  now: number
  /** The chat compacts by itself before its cache goes cold (`chatCompactsByItself`). */
  autoCompact?: boolean
  /** The number of the pull request Studio is watching for this chat, if any: it reads as working until woken. */
  watching?: number | null
}) {
  const phase = conversationSummaryPhase(session)
  const finishedAt = conversationFinishedAt(session)
  let content: React.ReactNode = null
  if (phase === 'running' || phase === 'starting')
    content = <WorkingMark label={appCopy.workspace.workspaceSidebar.agentWorking} />
  else if (watching !== null && (phase === 'completed' || phase === 'idle'))
    content = <WorkingMark label={appCopy.workspace.workspaceSidebar.watchingPullRequest2(watching)} />
  else if (finishedAt !== null && formatRelativeMs(finishedAt, now)) {
    content = (
      <>
        <PromptCacheMark reading={session.promptCache} working={false} includeCold={false} autoCompact={autoCompact} />
        <Tooltip content={`${formatRelativeMsAgo(finishedAt, now)} (${new Date(finishedAt).toLocaleString()})`}>
          <span className="text-meta tabular-nums text-[color:var(--text-subtle)]">
            <span aria-hidden="true">{formatRelativeMs(finishedAt, now)}</span>
            <span className="sr-only">{formatRelativeMsAgo(finishedAt, now)}</span>
          </span>
        </Tooltip>
      </>
    )
  }
  return content ? (
    <span className="ml-auto flex h-5 shrink-0 items-center justify-end gap-1 pl-2">{content}</span>
  ) : null
}
