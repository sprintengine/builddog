// The rows for the messages a person scheduled into this chat. Each is drawn as
// a queued message is (`queuedTurnBubble.tsx`), since both are a message that
// waits: when it goes out, then the message on one line. Send now sends it at
// once, a click on the message takes it back into the composer (still set for
// its time), its × lets it go. One the chat refused says why, with Retry. The chat's server keeps
// them and sends them; the rows draw what it says it keeps for the chat
// (`scheduled` frames, `conversation.scheduled`), and each button asks it.

import { type JSX } from 'react'

import { useRelativeNow } from '../../../hooks/useRelativeNow'
import type { ScheduledMessage, ScheduledMessageCarries } from '../../../../../shared/scheduled-messages'
import { ScheduleGlyph } from '../../AppIcons'
import { sendTimeFromNow, sendTimeWords } from '../../workspace/agentComposer/schedule/sendTime'
import { heldMessageCarries, QueuedMessageRowView, type QueuedMessageRow } from './queuedTurnBubble'
import { MotionList } from '../../ui/MotionList'
import { copy } from '../../../../../shared/copy'
import { formatDateTime } from '../../../utils/clockFormat'

/** What a row draws of a scheduled message, wherever it is kept. */
export type ScheduledMessageView = Pick<
  ScheduledMessage,
  'id' | 'text' | 'sendAt' | 'waitingSince' | 'sending' | 'failure'
> & {
  /** It goes when this provider's usage limit resets. */
  untilLimitReset?: string
}

/** What the row says of when the message goes: "Sends Today 3:00 PM", "Sending…". */
export function scheduledMessageStatus(message: ScheduledMessageView, now: number): string {
  if (message.sending) return copy.panels.agentChat.scheduledMessages.sending
  if (message.failure !== undefined) {
    const reason = message.failure.trim().replace(/\.$/u, '')
    return copy.panels.agentChat.scheduledMessages.couldNotSend(
      reason
        ? reason.charAt(0).toLowerCase() + reason.slice(1)
        : copy.panels.agentChat.scheduledMessages.chatCouldNotAccept,
    )
  }
  if (message.waitingSince !== undefined) return copy.panels.agentChat.scheduledMessages.sendsWhenTurnEnds
  if (message.untilLimitReset)
    return copy.panels.agentChat.scheduledMessages.sendsWhenLimitResets(sendTimeWords(message.sendAt, now))
  return copy.panels.agentChat.scheduledMessages.sendsAt(sendTimeWords(message.sendAt, now))
}

/**
 * The rows themselves, for messages kept anywhere: this computer's, or a
 * paired machine's for a chat that runs there. `machineName` names that
 * machine in each row's hint.
 */
export function ScheduledMessageRowList<Message extends ScheduledMessageView>({
  messages,
  onSendNow,
  onEdit,
  onDelete,
  machineName,
}: {
  messages: readonly Message[]
  onSendNow: (message: Message) => void
  onEdit: (message: Message) => void
  onDelete: (message: Message) => void
  machineName?: string
}): JSX.Element | null {
  // A minute's resolution: "Today 3:00 PM" turns into "Tomorrow" at midnight.
  const now = useRelativeNow(30_000, messages.length > 0)
  if (messages.length === 0) return null
  const words = copy.panels.agentChat.scheduledMessages
  return (
    <MotionList className="flex flex-col gap-1">
      {messages.map((message) => {
        const failed = message.failure !== undefined
        const fromNow =
          !failed && !message.sending && !message.waitingSince ? sendTimeFromNow(message.sendAt, now) : null
        const when = formatDateTime(message.sendAt)
        const row: QueuedMessageRow = {
          id: message.id,
          name: words.scheduledMessage,
          glyph: <ScheduleGlyph className="icon-sm shrink-0 text-[color:var(--text-subtle)]" />,
          text: message.text,
          attachments: [],
          // A held message a paired machine handed over says what it carries
          // beside its words, which this machine keeps for it.
          carries:
            'carries' in message && message.carries
              ? heldMessageCarries(message.carries as ScheduledMessageCarries)
              : null,
          status: scheduledMessageStatus(message, now),
          ...(fromNow ? { statusHint: `${machineName ? words.sentBy(when, machineName) : when} · ${fromNow}` } : {}),
          failed,
          sendNow: message.sending
            ? null
            : {
                kind: 'steer',
                label: failed ? words.retry : words.sendNow,
                hint: failed ? words.tryToSendItAgain : words.sendItWithoutWaiting,
                disabled: false,
              },
          onSendNow: () => onSendNow(message),
          ...(message.sending ? {} : { onEdit: () => onEdit(message), onRemove: () => onDelete(message) }),
        }
        return <QueuedMessageRowView key={message.id} row={row} />
      })}
    </MotionList>
  )
}
