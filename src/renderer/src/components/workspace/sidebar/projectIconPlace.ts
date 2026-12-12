// Where the icon of a project in the chat list is read, and the choice of one
// kept: its folder, and the machine that folder is on.

import { isProjectlessChatsRoot, projectlessScopeOf } from '../../../../../shared/projectless-chats'
import type { ProjectEnvironment } from '../../../studio/projectIcons'
import type { RemoteConversation } from '../otherMachines/remoteSessionsModel'
import type { FolderGroup } from './folderGroups'

/** A project's folder, and the machine it is on (null for this computer). */
export type ProjectIconPlace = { folderPath: string; environment: ProjectEnvironment | null }

/** Where a project header's icon is read and chosen: its folder here, else on the machine of its chats; null for no project. */
export function projectIconPlaceOfGroup(group: FolderGroup): ProjectIconPlace | null {
  if (group.fullPath)
    return group.missing || isProjectlessChatsRoot(group.fullPath)
      ? null
      : { folderPath: group.fullPath, environment: null }
  const conversation = group.remoteRows[0] ?? group.remoteSleepingRows?.[0]
  return conversation ? projectIconPlaceOfConversation(conversation) : null
}

/** Where the icon of another machine's chat's project is read; null for a chat with no project. */
export function projectIconPlaceOfConversation(conversation: RemoteConversation): ProjectIconPlace | null {
  const folderPath = conversation.projectFolder ?? conversation.workspaceRoot
  if (!folderPath) return null
  if (projectlessScopeOf(conversation.workspaceRoot) !== null || projectlessScopeOf(folderPath) !== null) return null
  return {
    folderPath,
    environment: {
      // Its route stands in until it says its id, which comes with its terminals' list and not its chats'.
      id: conversation.environmentId ?? conversation.route,
      route: conversation.route,
      name: conversation.machineName,
      answering: conversation.lastKnown === null && !conversation.stale,
    },
  }
}
