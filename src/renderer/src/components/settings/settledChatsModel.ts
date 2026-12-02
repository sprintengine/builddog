import { WINDOW_STUDIO_ROUTE } from '../../studio/environmentStudio'
import { folderDisplayName, remoteProjectName } from '../workspace/sidebar/folderGroups'
import {
  openSpecOfConversation,
  type RemoteConversation,
  type RemoteSessionOpenSpec,
} from '../workspace/otherMachines/remoteSessionsModel'

// Settings ▸ Settled chats reads the same rest the sidebar does (`settledAt`),
// where each chat is: every environment's settled chats as its Studio lists
// them (`environmentChatRows`' `settled`), this computer's included. There is
// no second store of old chats, only a second place to look at the ones there
// are.

export type SettledChatEntry = {
  /** Its key in the list: this computer's chat's id, or another environment's chat's address. */
  key: string
  /** Its id where it is. */
  chatId: string
  /** The row title the sidebar would have drawn. */
  title: string
  /** The project the sidebar would have filed it under. */
  project: string
  settledAt: number
  /**
   * The environment that holds it, when that is not this computer: what
   * opening, bringing back and deleting it ask there. Null for this
   * computer's own chat.
   */
  environment: RemoteSessionOpenSpec | null
}

export const bySettledAt = (a: SettledChatEntry, b: SettledChatEntry) => b.settledAt - a.settledAt

/**
 * Every environment's settled chats (`environmentChatRows`' `settled` rows),
 * as entries, most recently settled first: the question someone opening this
 * page is asking is "the one I put away the other day", not "the oldest thing
 * I own". Rail-hidden kinds (a module's own background residency) are not
 * rows to begin with, for the same reason they are out of the rail.
 *
 * This computer's chat is keyed by its id, which is what this window opens,
 * brings back and deletes it by; another environment's by its address.
 */
export function settledChats(rows: readonly RemoteConversation[]): SettledChatEntry[] {
  return rows
    .flatMap((row): SettledChatEntry[] => {
      if (typeof row.settledAt !== 'number') return []
      const here = row.route === WINDOW_STUDIO_ROUTE
      return [
        {
          key: here ? row.workspaceId : row.key,
          chatId: row.workspaceId,
          title: row.title,
          // As the sidebar's header names it: a worktree's project, a chat
          // started without one as such, and one of this computer's with no
          // folder as having none.
          project:
            here && !row.workspaceRoot
              ? folderDisplayName(null)
              : remoteProjectName(row.projectFolder ?? row.workspaceRoot, row.machineName),
          settledAt: row.settledAt,
          environment: here ? null : openSpecOfConversation(row),
        },
      ]
    })
    .sort(bySettledAt)
}
