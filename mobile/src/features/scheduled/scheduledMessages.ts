// What the tray's row says of a message scheduled into a chat, as the
// desktop's (`panels/agentChat/scheduledMessages.tsx`) does: when it goes, or
// that it is going, waiting on a turn, or was refused.

import {
  type ConversationScheduledMessage,
} from "../../../../packages/conversation-protocol/src/public";
import { sendTimeWords } from "./sendTime";
import { copy } from "../../../../src/shared/copy";

/** "Sends Today 3:00 PM", "Sending…", "Sends when this turn ends", "Couldn't send: …". */
export function scheduledMessageStatus(
  message: Pick<ConversationScheduledMessage, "sendAt" | "waitingSince" | "sending" | "failure">,
  now: number,
): string {
  if (message.sending) return copy.phone.scheduled.scheduledMessages.sending;
  if (message.failure !== undefined) {
    const reason = message.failure.trim().replace(/\.$/u, "");
    return copy.phone.scheduled.scheduledMessages.couldntSend(reason.charAt(0).toLowerCase() + reason.slice(1));
  }
  if (message.waitingSince !== undefined) return copy.phone.scheduled.scheduledMessages.sendsWhenThisTurnEnds;
  return copy.phone.scheduled.scheduledMessages.sends(sendTimeWords(message.sendAt, now));
}
