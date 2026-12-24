import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
import { attachmentCountLabel } from '../ComposerAttachmentStrip'
import { MAX_ATTACHMENTS_PER_TURN } from './imageAttachments'
import type { ComposerDraftMetadata } from './useComposerDraft'
import { copy } from '../../../../../shared/copy'

// The chat composer's queue and commit rules (AgentChatView): what a message
// committed while the session is busy becomes, and what the send button says.

// A message that did not go out (a queued turn whose send was refused) back in
// the composer, ahead of whatever the person has typed since. Left only on the
// error's Retry, it was gone the moment anything cleared that error.
export function restoreRefusedText(current: string, text: string): string {
  if (!current || current === text) return text
  // Already back from an earlier refusal of the same message (a Retry that was
  // refused again): not stacked a second time.
  if (!text || current.startsWith(`${text}\n`)) return current
  return `${text}\n${current}`
}

// The composer once a Retry takes the refused message back out of it: what
// the person typed after it, or null when the message is not at its head.
export function draftAfterRetried(current: string, text: string): string | null {
  return text && current.startsWith(`${text}\n`) ? current.slice(text.length + 1) : null
}

/** What a message carried, put back in the composer ahead of what it holds now, each thing once. */
export function metadataAhead(
  returned: Partial<ComposerDraftMetadata>,
  current: ComposerDraftMetadata,
): ComposerDraftMetadata {
  const { skillIds = [], mentions = [], files = [] } = returned
  return {
    skillIds: [...new Set([...skillIds, ...current.skillIds])],
    mentions: [
      ...mentions,
      ...current.mentions.filter(
        (mention) => !mentions.some((kept) => kept.path === mention.path && kept.kind === mention.kind),
      ),
    ],
    files: [...new Set([...files, ...current.files])],
  }
}

export type PendingAction = 'starting' | 'sending' | 'stopping' | null

// A message committed while the session was busy, waiting for a turn of its
// own (D6/1776). Attachments ride along so a queued image is not lost. The id
// is this view's, to act on one message of several.
export type QueuedTurn = {
  id: string
  text: string
  attachments: ConversationImageAttachment[]
  metadata: ComposerDraftMetadata
}

let queuedTurnSeq = 0

// What the composer holds as one queued message. Reports how many images the
// per-turn cap left behind so the composer can say so: a queue that quietly
// swallowed the tail of a paste would look like it had taken everything.
export function queueComposerDraft(
  text: string,
  attachments: ConversationImageAttachment[],
  metadata: ComposerDraftMetadata,
): { turn: QueuedTurn; dropped: number } {
  return {
    turn: {
      id: `queued-${++queuedTurnSeq}`,
      text,
      attachments: attachments.slice(0, MAX_ATTACHMENTS_PER_TURN),
      metadata,
    },
    dropped: Math.max(0, attachments.length - MAX_ATTACHMENTS_PER_TURN),
  }
}

/** The queue with one message put before another, or last with none named. */
export function moveQueuedTurn(turns: QueuedTurn[], id: string, beforeId?: string): QueuedTurn[] {
  const moved = turns.find((turn) => turn.id === id)
  if (!moved || id === beforeId) return turns
  const others = turns.filter((turn) => turn !== moved)
  const at = beforeId === undefined ? -1 : others.findIndex((turn) => turn.id === beforeId)
  return at === -1 ? [...others, moved] : [...others.slice(0, at), moved, ...others.slice(at)]
}

// How many busy refusals running a queued message waits out before it comes
// back to the composer. A refusal after the turn's end is the chat there
// still letting go of it, which takes a moment; a run of them means a turn
// this view cannot see, and the message is the person's to send again.
export const QUEUED_BUSY_RETRIES = 10

// How long a queued message refused busy waits before it goes again: what
// the chat asked for, within a quarter second and five seconds.
export function queuedBusyRetryDelay(retryAfterMs: number | undefined): number {
  const asked = retryAfterMs !== undefined && Number.isFinite(retryAfterMs) ? retryAfterMs : 1_000
  return Math.min(5_000, Math.max(250, asked))
}

// The composer's note when the per-turn image cap trimmed a queued message.
export function queuedDropNotice(dropped: number): string | null {
  return dropped > 0
    ? copy.panels.agentChat.composerQueue.onlyImagesFitInOne(MAX_ATTACHMENTS_PER_TURN, attachmentCountLabel(dropped))
    : null
}

export function stopDisabledForPending(pending: PendingAction): boolean {
  return pending === 'stopping'
}

// Whether the session can accept a live send right now. The runtime rejects a
// new turn while its session is busy — `isSessionBusy` in
// src/main/conversation-runtime.ts, which is an open turn of any kind: the whole
// active turn, its awaiting-approval window, and a continuation turn the
// provider opened outside any send (1798). So a submit made while busy is queued
// and auto-sent on unlock (D6/1776) rather than fired as a live IPC that would
// error. Type-ahead into the textarea is always allowed; only the send/queue
// routing keys off this.
export function isConversationBusy(activeTurn: boolean, awaitingApproval: boolean, pending: PendingAction): boolean {
  return activeTurn || awaitingApproval || pending !== null
}

// The composer's one commit rule, shared by every affordance that can commit a
// turn — Enter, the send button, and the right-click menu's Send item (1793) —
// so the three can never disagree about whether a turn can be committed or
// whether committing sends now, queues or steers (D6/1776). Content is text OR staged
// images (D3/1774): an image-only message is sendable.
export function composerSendAction(options: {
  ready: boolean
  busy: boolean
  sending: boolean
  hasText: boolean
  attachmentCount: number
  /** What a commit does while busy, where the person's choice says (followUpDispatch.ts). */
  busyLabel?: string
}): { label: string; disabled: boolean } {
  return {
    label: options.sending
      ? copy.panels.agentChat.composerQueue.sending
      : options.busy
        ? (options.busyLabel ?? copy.panels.agentChat.composerQueue.queueMessage)
        : copy.panels.agentChat.composerQueue.sendMessage,
    disabled: !options.ready || (!options.hasText && options.attachmentCount === 0),
  }
}
