// The messages a person committed while the agent was working, each a row in
// the composer tray: a clock, then the message on one line. Each waits for a
// turn of its own, in order. "Send now" hands one to the running turn instead
// (a steer), a click on the message takes it back into the composer, its × lets
// it go, and a drag moves it. The rows of a queue that the chat's server holds
// are drawn here too, from what it says it holds.

import React, { useState } from 'react'
import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
import { attachmentCountLabel, AttachmentThumbnail } from '../ComposerAttachmentStrip'
import { CloseIconButton, GhostButton, LinkButton, Tooltip, TruncatedText } from '../../ui'
import { ComposerTrayRow } from './composerTray'
import { quotesToInlineText } from '../../../../../shared/chat-quotes'
import { copy } from '../../../../../shared/copy'

export type QueuedTurnSendNow = {
  // `steer` delivers into the running turn; `interrupt` stops it, and the queue
  // sends the message the moment the session is free, as it always does.
  kind: 'steer' | 'interrupt'
  label: string
  disabled: boolean
  // Why the action is unavailable, for its tooltip; absent while it is.
  reason?: string
}

// What "send it now" can do for the queued message at this moment. A provider
// that takes a message mid-turn gets a steer; any other has only Stop, so the
// action says so rather than promising a delivery it cannot make. So does a
// message that opens with a command, which never goes into a running turn. A
// card the agent is blocked on holds the message either way: the agent reads
// nothing until it is answered. A queue that is held back while nothing runs
// has nothing to stop: the message simply goes.
export function queuedTurnSendNow(options: {
  canSteer: boolean
  held?: boolean
  activeTurn: boolean
  awaitingApproval: boolean
  stopping: boolean
  steering: boolean
}): QueuedTurnSendNow {
  const kind = options.canSteer ? 'steer' : 'interrupt'
  const label = options.canSteer
    ? copy.panels.agentChat.queuedTurnBubble.sendNow
    : copy.panels.agentChat.queuedTurnBubble.stopAndSend
  const refuse = (reason: string): QueuedTurnSendNow => ({ kind, label, disabled: true, reason })
  if (options.awaitingApproval) return refuse(copy.panels.agentChat.queuedTurnBubble.answerTheOpenRequestFirst)
  if (options.steering) return refuse(copy.panels.agentChat.queuedTurnBubble.theLastMessageIsStill)
  if (options.stopping) return refuse(copy.panels.agentChat.queuedTurnBubble.theTurnIsStopping)
  if (!options.activeTurn && options.held)
    return { kind, label: copy.panels.agentChat.queuedTurnBubble.sendNow, disabled: false }
  if (!options.activeTurn) return refuse(copy.panels.agentChat.queuedTurnBubble.theTurnIsStillStarting)
  return { kind, label, disabled: false }
}

// A dashed ring round a clock hand: something waiting its turn, on the
// lifecycle glyphs' 16-grid.
function QueuedGlyph() {
  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className="icon-sm shrink-0 text-[color:var(--text-subtle)]"
    >
      <circle cx="8" cy="8" r="5.5" stroke="currentColor" strokeWidth="1.4" strokeDasharray="2.2 1.6" />
      <path d="M8 5.5v2.75l1.75 1.1" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
    </svg>
  )
}

const counted = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/**
 * What a message the machine running the chat holds carries beside its words,
 * in a few words ("2 pictures, 1 file"), or null for one of words alone. Its
 * pictures and files are on that machine, so they are counted, not drawn.
 */
export function heldMessageCarries(message: {
  images?: readonly string[]
  files?: readonly string[]
  skills?: readonly string[]
  mentions?: readonly unknown[]
}): string | null {
  const parts = [
    message.images?.length ? counted(message.images.length, 'picture', 'pictures') : null,
    message.files?.length ? counted(message.files.length, 'file', 'files') : null,
    message.skills?.length ? counted(message.skills.length, 'skill', 'skills') : null,
    message.mentions?.length ? counted(message.mentions.length, 'mention', 'mentions') : null,
  ].filter((part): part is string => part !== null)
  return parts.length ? parts.join(', ') : null
}

/** One queued message, as its row draws it and what can be done with it from there. */
export type QueuedMessageRow = {
  id: string
  text: string
  attachments: ConversationImageAttachment[]
  // What a held message carries that is not drawn here, in a few words.
  carries?: string | null
  // Null where the message cannot be sent sooner from here (one on its way
  // to the machine that will hold it, or one that machine could not send).
  sendNow: QueuedTurnSendNow | null
  onSendNow?: () => void
  // Absent where the message cannot be taken back from here.
  onEdit?: () => void
  // What a click on the message brings back, where that is less than all of it.
  editHint?: string
  onRemove?: () => void
  // Said before the message only where there is news of it: on its way, or refused.
  status?: string
  statusHint?: string
  // The chat refused it when its turn came: said in the warning tone.
  failed?: boolean
}

// What a drag of a queued message carries, so that nothing else dropped on a
// row is taken for one.
const QUEUED_DRAG_MIME = 'application/x-builddog-queued-message'

/**
 * The messages that wait in one queue, in the order they go, a row each. A
 * click on a message takes it back into the composer. A drag moves it, as
 * Option and an arrow key do while the message has the focus.
 */
export function QueuedMessageRows({
  rows,
  shortcutLabel,
  onMove,
}: {
  rows: readonly QueuedMessageRow[]
  // The chord that sends now from the composer, for the action's tooltip.
  shortcutLabel: string
  /** Put a message before another, or last with none named. Absent where the order cannot be changed from here. */
  onMove?: (id: string, beforeId?: string) => void
}) {
  const [dragging, setDragging] = useState<string | null>(null)
  // Where the message goes if it is let go now: before this row, or last.
  const [dropAt, setDropAt] = useState<number | null>(null)
  const movable = onMove !== undefined && rows.length > 1
  const move = (id: string, to: number) => {
    const from = rows.findIndex((row) => row.id === id)
    // Before or after itself is where it is.
    if (from === -1 || to < 0 || to > rows.length || to === from || to === from + 1) return
    onMove?.(id, rows[to]?.id)
  }
  const endDrag = () => {
    setDragging(null)
    setDropAt(null)
  }
  return rows.map((row, index) => (
    <div
      key={row.id}
      data-queued-id={row.id}
      draggable={movable}
      className={`relative ${dragging === row.id ? 'opacity-45' : ''}`}
      {...(movable
        ? {
            onDragStart: (event: React.DragEvent) => {
              event.dataTransfer.effectAllowed = 'move'
              event.dataTransfer.setData(QUEUED_DRAG_MIME, row.id)
              setDragging(row.id)
            },
            onDragEnd: endDrag,
            onDragOver: (event: React.DragEvent) => {
              if (dragging === null) return
              event.preventDefault()
              event.stopPropagation()
              const bounds = event.currentTarget.getBoundingClientRect()
              setDropAt(event.clientY < bounds.top + bounds.height / 2 ? index : index + 1)
            },
            onDrop: (event: React.DragEvent) => {
              if (dragging === null) return
              event.preventDefault()
              event.stopPropagation()
              if (dropAt !== null) move(dragging, dropAt)
              endDrag()
            },
            onKeyDown: (event: React.KeyboardEvent) => {
              if (!event.altKey || (event.key !== 'ArrowUp' && event.key !== 'ArrowDown')) return
              event.preventDefault()
              event.stopPropagation()
              move(row.id, event.key === 'ArrowUp' ? index - 1 : index + 2)
            },
          }
        : {})}
    >
      {dragging !== null && (dropAt === index || (dropAt === rows.length && index === rows.length - 1)) ? (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-x-0 h-0.5 bg-[color:var(--accent-primary)] ${
            dropAt === index ? 'top-0' : 'bottom-0'
          }`}
        />
      ) : null}
      <QueuedMessageRowView row={row} shortcutLabel={shortcutLabel} movable={movable} />
    </div>
  ))
}

function QueuedMessageRowView({
  row,
  shortcutLabel,
  movable,
}: {
  row: QueuedMessageRow
  shortcutLabel: string
  movable: boolean
}) {
  const { text, attachments, carries, sendNow, onSendNow, onEdit, onRemove, status, statusHint, failed = false } = row
  const words = copy.panels.agentChat.queuedTurnBubble
  const sendNowHint = sendNow
    ? (sendNow.reason ??
      (sendNow.kind === 'steer' ? words.giveThisToTheAgent(shortcutLabel) : words.stopTheReplyAndSend(shortcutLabel)))
    : null
  const said = quotesToInlineText(text)
  // A message of pictures alone still says something to press: they open, and the words take it back.
  const aside = carries ?? (!text && attachments.length ? attachmentCountLabel(attachments.length) : null)
  const message = (
    <>
      {aside ? <span className="shrink-0 text-meta text-[color:var(--text-subtle)]">{aside}</span> : null}
      {text ? <TruncatedText as="span" text={said} className="min-w-0" /> : null}
    </>
  )
  return (
    <ComposerTrayRow
      role="group"
      ariaLabel={words.queuedMessage}
      tone={failed ? 'warn' : 'neutral'}
      glyph={failed ? undefined : <QueuedGlyph />}
      actions={
        sendNow || onRemove ? (
          <>
            {sendNow ? (
              <Tooltip content={sendNowHint ?? sendNow.label} placement="top">
                <GhostButton size="xs" disabled={sendNow.disabled} onClick={onSendNow}>
                  {sendNow.label}
                </GhostButton>
              </Tooltip>
            ) : null}
            {onRemove ? <CloseIconButton size="xs" aria-label={words.remove} onClick={onRemove} /> : null}
          </>
        ) : null
      }
    >
      <span className="flex min-w-0 items-center gap-2">
        {status ? (
          <Tooltip content={statusHint ?? status} placement="top">
            <span className="shrink-0">{status}</span>
          </Tooltip>
        ) : null}
        {/* Beside the button that takes the message back, since each opens its own picture. */}
        {attachments.map((attachment) => (
          <AttachmentThumbnail key={attachment.id} attachment={attachment} className="size-icon-md shrink-0" />
        ))}
        {onEdit ? (
          <Tooltip
            content={row.editHint ?? words.takeItBackIntoThe}
            placement="top"
            wrapperClassName="flex min-w-0 max-w-full"
          >
            <LinkButton
              ink="name"
              layout="row"
              aria-label={words.editMessage([aside, said].filter(Boolean).join(' '))}
              // not-copy: key names, which assistive technology reads as keys and says in its own words.
              {...(movable ? { 'aria-keyshortcuts': 'Alt+ArrowUp Alt+ArrowDown' } : {})}
              className="min-w-0 gap-2"
              onClick={onEdit}
            >
              {message}
            </LinkButton>
          </Tooltip>
        ) : (
          <span className="flex min-w-0 items-center gap-2 text-meta text-[color:var(--text-muted)]">{message}</span>
        )}
      </span>
    </ComposerTrayRow>
  )
}
