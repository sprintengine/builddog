import React from 'react'
import { copy as appCopy } from '../../../../../shared/copy'
import type { TerminalSessionSnapshot } from '../../../../../shared/ipc/terminal'
import { useMachineName } from '../../../hooks/useMachineIdentity'
import { useRelativeNowFor } from '../../../hooks/useRelativeNow'
import { formatRelativeMs, relativeFromNow } from '../../../utils/relativeTime'
import { snoozeWakeLabel } from '../../../utils/workspaceSnooze'
import { cancelNextMiddleButtonRelease } from '../../../utils/middleButtonRelease'
import { shortMachineName } from '../../remote/machineRowModel'
import { TooltipsSuppressed, TruncatedText } from '../../ui'
import { ConversationPeekPopover } from '../ConversationPeekPopover'
import { remoteConversationPeekIdentities } from '../conversationPeekRow'
import { remoteLastKnownWords } from '../otherMachines/remoteListFreshness'
import type { RemoteConversation } from '../otherMachines/remoteSessionsModel'
import { lineOfRemoteRow, shellLinesThere } from '../terminalLines'
import type { ChatRowHandlers, ChatRowOptions } from './chatRowProps'
import { placeRowPieces, rowLinesOf, type ResolvedChatRowLayout } from './chatRowLayout'
import {
  AttentionPulse,
  ChatJumpHint,
  ProjectLine,
  RemoteLastKnownMark,
  RenameField,
  RowPieces,
  RowStar,
  ScheduledRunGlyph,
  WorkingSeatMark,
  type RowMachine,
} from './rowParts'
import { IdleTime, RowAction, WakeTime } from './rowSeat'
import {
  activityLabel,
  chatRowClass,
  chatRowSurface,
  ROW_ACTIONS_CLASS,
  ROW_SEAT_CLASS,
  SEAT_STEPS_ASIDE_CLASS,
} from './rowStyle'
import { TerminalLineView } from './TerminalLineView'

/**
 * A conversation on a paired machine, by its address there.
 *
 * The same row a local chat gets (owner, 2026-09-11): its own title, a line
 * per agent in it saying what a local chat's line says, and — in the flat
 * stream — the project line above it, with the same glyph in the same hue
 * the project wears everywhere else. What is different is said in one mark:
 * the machine glyph beside the project's folder icon, naming the device on
 * hover. Opening it attaches a pane here.
 *
 * No drag: the order is a workspace's, and this row has none. Settle and the
 * name are the chat's, and its machine keeps them, so the seat's tick, a
 * middle press and a double click do what they do on a local row wherever
 * that machine may be asked (`RemoteSessionRow.lifecycle`, `manage`).
 *
 * The seat and the surface are the local rows' own (owner ruling
 * 2026-09-05): the working mark with how long the turn has run, the gold
 * surface for a turn waiting on a person, the green one for a finish nobody
 * has seen, a quiet time since an idle row last worked. No status dot —
 * that vocabulary was already spoken for.
 *
 * Its star, colour and sleep are the chat's on its machine, drawn as a local
 * row draws its own: the star beside the title, the colour's tint, and, in
 * the Snoozed shelf, when it wakes where the idle time would be.
 *
 * Memoized, as a local row is: a store write that moved nothing here draws
 * nothing here, and its clock is its own.
 */
export const RemoteConversationRow = React.memo(function RemoteConversationRow({
  conversation,
  options,
  active,
  finishUnseen,
  shells,
  bulkSelected,
  renameValue,
  renameInputRef,
  pieceLayout,
  handlers,
}: {
  conversation: RemoteConversation
  options: ChatRowOptions
  active: boolean
  /** Its last turn finished and nobody has looked since. */
  finishUnseen: boolean
  /** The shells its machine runs, for this chat and the others there. */
  shells: readonly TerminalSessionSnapshot[]
  /** In a selection of several chats; undefined while there is none, so no row claims a selected state. */
  bulkSelected?: boolean
  /** What has been typed for the chat's new name; null while it is not being renamed. */
  renameValue: string | null
  renameInputRef: React.RefObject<HTMLInputElement | null>
  pieceLayout: ResolvedChatRowLayout
  handlers: ChatRowHandlers
}) {
  const rowKey = `${options.keyPrefix ?? ''}remote-session-${conversation.key}`
  const { lastKnown, scheduledAgentId } = conversation
  const machineName = useMachineName(conversation.machine, shortMachineName(conversation.machineName))
  const needsAttention = conversation.activity === 'needs-input'
  const unseenDone = !needsAttention && !active && finishUnseen
  const working = conversation.activity === 'working'
  const flatProject = options.flatProject ?? null
  const asleepUntil = options.snoozed ? conversation.snoozedUntil : null
  // Its agents, then the shells that its machine runs for it.
  const lines = [
    ...conversation.agents.map(lineOfRemoteRow),
    ...(lastKnown ? [] : shellLinesThere(shells, conversation.workspaceId)),
  ]
  // The clock, as a local row reads it: a tick that leaves every time this row
  // draws as it was leaves the row alone. A label added below that reads `now`
  // belongs here too, or it waits for some other change to advance.
  const now = useRelativeNowFor((at) => {
    const times = [conversation.lastTurnEndedAt, ...lines.map((line) => line.idleSince)].map((stamp) =>
      formatRelativeMs(stamp, at),
    )
    const wake = asleepUntil === null ? '' : `${snoozeWakeLabel(asleepUntil, at)}|${relativeFromNow(asleepUntil, at)}`
    const read = lastKnown ? remoteLastKnownWords(lastKnown, machineName, at).detail : ''
    return [...times, wake, read].join('|')
  })
  const machine: RowMachine = { ref: conversation.machine, name: conversation.machineName }
  // The lines the person's layout draws, as a local row works them out
  // (`WorkspaceRow`). This chat is always on another machine, so its mark
  // shows wherever no By connection fold already names the machine.
  const pieceLines = rowLinesOf(pieceLayout, { tree: !flatProject, machine: !options.inConnectionFold })
  const placed = placeRowPieces(pieceLines, flatProject !== null)
  // A last-known row has no live agent status to put on its agent lines,
  // so its seat stays on the row, where it says that the machine is offline.
  const seatOnAgentLines = placed.seatMayRideAgentLines && lines.length > 0 && !lastKnown
  // The seat's tick and a middle press on the row, as on a local one.
  const settle = () => {
    if (conversation.lifecycle && !lastKnown && !working) handlers.settleRemoteConversation(conversation)
  }
  // A last-known row has no action: its machine cannot take one, and its seat
  // holds the mark, whose "pair again" has to stay where the pointer can reach it.
  const actions = lastKnown ? null : (
    <span className={ROW_ACTIONS_CLASS}>
      {asleepUntil !== null && conversation.rowMenu ? (
        <RowAction
          action="wake"
          name={conversation.title}
          onPress={() => handlers.wakeRemoteConversation(conversation)}
        />
      ) : conversation.lifecycle ? (
        <RowAction action="settle" name={conversation.title} waiting={working} onPress={settle} />
      ) : null}
    </span>
  )
  const lastKnownMark = lastKnown ? (
    <RemoteLastKnownMark
      lastKnown={lastKnown}
      machineName={conversation.machineName}
      machine={conversation.machine}
      now={now}
    />
  ) : null
  // The status and the actions sit where a local row's do: the actions at
  // the end of the first line, the status at the end of the line that holds
  // it, and, in the tree, both on the first agent line's own seat.
  const idleSince = lines[0]?.idleSince ?? conversation.lastTurnEndedAt
  const statusContent = (overlaid: boolean) => (
    <span className={`inline-flex items-center gap-1 ${overlaid && actions ? SEAT_STEPS_ASIDE_CLASS : ''}`}>
      {/* Its machine's list is a last-known one: the row says so, and why,
          where its time would be, so the title keeps its full width. */}
      {lastKnownMark ??
        (asleepUntil !== null ? (
          <WakeTime until={asleepUntil} now={now} />
        ) : working ? (
          <WorkingSeatMark label={activityLabel('working')} since={lines[0]?.workingSince ?? null} />
        ) : idleSince !== null ? (
          <IdleTime since={idleSince} now={now} />
        ) : null)}
    </span>
  )
  const trailingOf = (index: number): React.ReactNode =>
    seatOnAgentLines ? null : index === 0 ? (
      <span className={ROW_SEAT_CLASS}>
        {placed.statusLine === 0 ? statusContent(true) : null}
        {actions}
      </span>
    ) : index === placed.statusLine ? (
      <span className={ROW_SEAT_CLASS}>{statusContent(false)}</span>
    ) : null
  const peekIdentities = remoteConversationPeekIdentities({
    name: conversation.title,
    machineName: conversation.machineName,
    agents: conversation.agents,
    openAgent: (row) => handlers.openRemoteConversation(conversation, row.remoteAgentId),
  })
  // As on a local row: where the card opens, nothing on the row opens a tooltip.
  return (
    <TooltipsSuppressed.Provider value={peekIdentities.length > 0}>
      <div
        data-row-key={rowKey}
        data-remote-session={conversation.agents[0]?.sessionId}
        data-chat-address={conversation.key}
        aria-current={active ? 'true' : undefined}
        aria-selected={bulkSelected}
        data-remote-conversation={conversation.key}
        data-marquee=""
        data-remote-activity={conversation.activity}
        // The tree puts one row in the tab order (`WorkspaceSidebar`).
        tabIndex={-1}
        onClick={(event) =>
          handlers.clickRow(event, conversation.key, () => handlers.openRemoteConversation(conversation))
        }
        onDoubleClick={() => handlers.startRename(conversation.key)}
        onMouseDown={(event) => {
          if (event.button !== 1) return
          event.preventDefault()
          // The release would paste the primary selection on Linux.
          cancelNextMiddleButtonRelease(event.currentTarget.ownerDocument.defaultView)
          settle()
        }}
        // The local rows' menu gesture: a right-click, or the context-menu
        // key and Shift+F10 on the focused row, which the tree turns into
        // this same event. On a selected row it is the selection's.
        onContextMenu={(event) => {
          event.preventDefault()
          handlers.openRowMenu(conversation.key, event.clientX, event.clientY)
        }}
        className={`${chatRowClass(flatProject !== null)} ${chatRowSurface(conversation, { needsAttention, unseenDone, active, bulkSelected })}`}
        role="treeitem"
      >
        {pieceLines.map((pieces, index) => {
          if (pieces[0] === 'agents') {
            // One line per agent, the way a local chat draws its chats.
            // `disambiguate` is what makes a row of three say WHICH of them
            // is the one waiting on a person.
            return (
              <React.Fragment key="agents">
                {lines.map((line, lineIndex) => (
                  <TerminalLineView
                    key={line.key}
                    line={line}
                    now={now}
                    seatOverlay={lineIndex === 0 && seatOnAgentLines ? actions : undefined}
                    disambiguate={lines.length > 1}
                    rowOwnsStatus={!seatOnAgentLines}
                  />
                ))}
              </React.Fragment>
            )
          }
          if (index !== placed.titleLine) {
            // A line of the project and the machine, which carries the seat
            // when it is the first line.
            return (
              <ProjectLine key={`line-${index}`} project={flatProject} pieces={pieces} machine={machine}>
                {trailingOf(index)}
              </ProjectLine>
            )
          }
          return (
            <React.Fragment key="title">
              <AttentionPulse active={needsAttention} resetKey={conversation.key} />
              <AttentionPulse active={unseenDone} resetKey={conversation.key} tone="good" />
              <div className="flex min-w-0 items-center gap-2">
                <ConversationPeekPopover identities={peekIdentities} now={now}>
                  {/* The pieces the layout puts before the title on its line. */}
                  {placed.beforeTitle.length > 0 ? (
                    <RowPieces pieces={placed.beforeTitle} project={flatProject} machine={machine} dim={false} />
                  ) : null}
                  {/* A schedule over there started this chat: the clock its own
                      machine's row wears beside the title, in both shapes of the list. */}
                  {scheduledAgentId ? <ScheduledRunGlyph scheduledAgentId={scheduledAgentId} /> : null}
                  {conversation.highlight?.starred ? <RowStar /> : null}
                  {/* Weight marks a running turn, or one that wants you, the way
                      `workspaceRowEmphasis` weights a local row. Renamed in place,
                      as a local row is, where its machine keeps the name. */}
                  {renameValue !== null ? (
                    <RenameField
                      name={conversation.title}
                      value={renameValue}
                      inputRef={renameInputRef}
                      handlers={handlers}
                    />
                  ) : (
                    <TruncatedText
                      as="span"
                      text={conversation.title}
                      marquee
                      // From its own width, as a local row's title: a
                      // project name beside it gives way first.
                      className={`min-w-0 flex-auto ${working || needsAttention || unseenDone ? 'font-semibold' : ''} ${
                        lastKnown ? 'text-[color:var(--text-muted)]' : ''
                      }`}
                    />
                  )}
                  {placed.afterTitle.length > 0 ? (
                    <RowPieces pieces={placed.afterTitle} project={flatProject} machine={machine} dim={false} />
                  ) : null}
                  {/* A layout without the status still says that the list is last-known. */}
                  {placed.statusLine < 0 && renameValue === null ? lastKnownMark : null}
                  <span className="sr-only">
                    {appCopy.workspace.workspaceSidebar.onMachine(machineName, conversation.layerId === null)}
                  </span>
                  {asleepUntil !== null ? (
                    <span className="sr-only">{appCopy.workspace.workspaceSidebar.snoozed}</span>
                  ) : null}
                  {needsAttention ? (
                    <span className="sr-only">{appCopy.workspace.workspaceSidebar.needsYourInput}</span>
                  ) : null}
                  {unseenDone ? (
                    <span className="sr-only">{appCopy.workspace.workspaceSidebar.finishedWhileYouWereAway}</span>
                  ) : null}
                </ConversationPeekPopover>
                {trailingOf(placed.titleLine)}
              </div>
            </React.Fragment>
          )
        })}
        {/* The number key that opens it, as on a local row. */}
        <ChatJumpHint rowKey={rowKey} />
      </div>
    </TooltipsSuppressed.Provider>
  )
})
