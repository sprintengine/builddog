import type { ConversationSessionSummary } from '../../../../../shared/conversation-runtime'
import type { TerminalSessionSnapshot } from '../../../../../shared/ipc/terminal'
import type { Activity } from './rowStyle'
import { combinedAgentActivity } from '../../../../../shared/conversation/activity'
import { workspaceIsWorking } from './conversationLines'

// The Working section (a Settings ▸ Sidebar switch, off by default): chats
// whose agent is at work fold out of their project, or out of the All chats
// stream, into one section at the top of the list, and go back to their seat
// the moment the agent finishes or stops on the person.
//
// Rows otherwise never move on their own (owner ruling 2026-09-09: a finishing
// or blocked agent tints its row but never moves it). This is the one exception,
// and it is the person's to turn on. It moves a row between two places and
// nowhere else: inside the section, and back in its project, rows keep the
// order they always have, by the person's last message.
//
// Starred chats stay in Starred: the person put them there. A chat waiting on
// the person, or whose turn failed, is not working: it goes back, where its
// tint says so.
//
// The chat open in front is sorted with the rest, here and in the By status
// list. Only what its agent does moves a row: were the open chat left out,
// clicking a working chat would throw its row out of the section and leaving
// it would throw it back (owner ruling 2026-12-23).
//
// A chat on a paired machine is asked the same question, whether or not it is
// open here. Open here, it is a row like any other and its machine's activity
// is the row's. Not open here, it is that activity and nothing else: it has no
// sessions on this computer.

type WorkingSectionSources = {
  activity: Activity
  conversations: readonly ConversationSessionSummary[]
  terminals: readonly TerminalSessionSnapshot[]
}

/** Whether a chat sits in the Working section now. */
export function inWorkingSection(chat: { starred: boolean }, sources: WorkingSectionSources): boolean {
  if (chat.starred) return false
  const shown = combinedAgentActivity(sources.activity, sources.conversations)
  if (shown === 'needs-input' || shown === 'failed') return false
  return workspaceIsWorking(sources.activity, sources.conversations, sources.terminals)
}
