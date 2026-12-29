import type { Workspace } from '../../../../../shared/workspace'
import { startingEnvironmentChat } from '../../../studio/pendingChatChanges'
import { isSettledWorkspace } from '../../../utils/workspaceSettle'
import { isSnoozedWorkspace } from '../../../utils/workspaceSnooze'
import {
  remoteConversationAsleep,
  remoteRowActivity,
  remoteRowFinishUnseen,
  type RemoteConversation,
} from '../otherMachines/remoteSessionsModel'

// The chats of the sidebar as one list, whichever machine each runs on, for
// whatever goes from one chat to another: the number keys, next and previous
// chat, the chat that needs you, and the move on after a Settle or a Snooze.
//
// A chat on this computer is a record, and its row carries the record's id. A
// chat on any other machine has no record here: its row carries its address.
// Code that read only the records left the second kind out, so what steps
// through chats reads them from here.

export type RailChat = {
  /** What the chat's row in the sidebar's tree says it is (`drawnChatKeyOf`). */
  key: string
  /** The layer of a window that shows it: a record's own id, or null for another machine's chat that no window holds. */
  layerId: string | null
  /** Another machine's chat, as its row draws it; null for a chat on this computer. */
  conversation: RemoteConversation | null
  /** Passed over when going from chat to chat: it is settled, asleep, or cannot be opened now. */
  passedOver: boolean
}

/**
 * Which chat a row of the sidebar's tree is: the id of this computer's record,
 * or another machine's chat by its address (`RemoteConversation.key`). Null
 * for a row that is no chat, such as a project's header.
 */
export function drawnChatKeyOf(row: HTMLElement): string | null {
  return row.dataset.workspaceId || row.dataset.chatAddress || null
}

/**
 * Whether opening another machine's chat now would show it. One whose machine
 * is not answering, has signed this device out or shares no protocol would
 * not, and one that is still starting is not there yet. A distribution or a
 * container that is only not running is started by opening its chat.
 */
function opensNow(conversation: RemoteConversation): boolean {
  if (conversation.lastKnown && conversation.lastKnown.reason !== 'not-connected') return false
  return startingEnvironmentChat(conversation.route, conversation.workspaceId) === null
}

/** This computer's chats and every other machine's, each as the sidebar lists it. */
export function railChats(
  workspaces: readonly Workspace[],
  conversations: readonly RemoteConversation[],
  now: number,
): RailChat[] {
  return [
    ...workspaces.map((workspace) => ({
      key: workspace.id,
      layerId: workspace.id,
      conversation: null,
      passedOver: isSettledWorkspace(workspace) || isSnoozedWorkspace(workspace, now),
    })),
    ...conversations.map((conversation) => ({
      key: conversation.key,
      layerId: conversation.layerId,
      conversation,
      passedOver:
        typeof conversation.settledAt === 'number' ||
        remoteConversationAsleep(conversation, now) ||
        !opensNow(conversation),
    })),
  ]
}

/** How many chats want the person, by why. */
export type ChatsWanting = { needsInput: number; failed: number; finished: number }

export const NO_CHATS_WANTING: ChatsWanting = { needsInput: 0, failed: 0, finished: 0 }

/**
 * How many of the other machines' chats want the person, for the rail's Home
 * badge, by what each one's row says: blocked on an answer, stopped by a
 * failed turn, or finished with nobody looking. The chat on screen is not
 * counted, and neither is one that is passed over: a number that opening the
 * chat cannot clear is a number that never goes away. A project's thread
 * counts only while it is blocked: no list has a row for it, and how it ended
 * is its project's to say, as for a thread beside the project.
 */
export function chatsWantingYou(chats: readonly RailChat[], onScreenLayerId: string | null, now: number): ChatsWanting {
  const wanting = { ...NO_CHATS_WANTING }
  for (const { conversation, layerId, passedOver } of chats) {
    if (!conversation || passedOver || (layerId !== null && layerId === onScreenLayerId)) continue
    const activity = remoteRowActivity(conversation)
    if (activity === 'needs-input') wanting.needsInput += 1
    else if (conversation.threadElsewhere) continue
    else if (activity === 'failed') wanting.failed += 1
    else if (remoteRowFinishUnseen(conversation, now)) wanting.finished += 1
  }
  return wanting
}
