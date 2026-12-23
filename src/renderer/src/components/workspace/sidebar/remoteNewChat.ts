import {
  environmentOnThisComputer,
  environmentRouteOf,
  type EnvironmentEntry,
} from '../../../../../shared/environments'
import { isWslHostId, type ExecutionHostId } from '../../../../../shared/execution-host'
import type { RemoteConversation } from '../otherMachines/remoteSessionsModel'

/** Where New chat in project opens for another machine's chat: on that machine by its project, or in a folder here. */
export type RemoteNewChat =
  { machine: { route: string; workspaceId: string } } | { folder: string; hostId?: ExecutionHostId }

/**
 * New chat in project on another machine's chat. A paired desktop's or an SSH
 * machine's opens New chat on that machine, where this window may start a
 * chat (`conversation.create` on `conversation:operate`), in the project the
 * chat stands in there. A WSL distribution is a machine of this computer's,
 * which New chat picks by a folder: it opens in the project's folder as this
 * computer spells it (`\\wsl.localhost\…`, or `C:\…`), with the distribution
 * beside it, because a folder on a Windows drive does not name one. Null where
 * neither is possible.
 */
export function remoteNewChatTarget(
  conversation: Pick<RemoteConversation, 'route' | 'workspaceId' | 'projectFolder' | 'workspaceRoot'> | undefined,
  environments: readonly EnvironmentEntry[],
  /** How this window may act on chats there, as its list said (`operate` starts chats). */
  accessOf: (route: string) => string | undefined,
  /** Whether this window can open New chat on another machine at all. */
  opensOnMachine: boolean,
): RemoteNewChat | null {
  if (!conversation) return null
  const entry = environments.find((candidate) => environmentRouteOf(candidate) === conversation.route)
  if (entry && environmentOnThisComputer(entry)) {
    const folder = conversation.projectFolder ?? conversation.workspaceRoot
    if (!folder) return null
    return isWslHostId(conversation.route) ? { folder, hostId: conversation.route } : { folder }
  }
  if (!opensOnMachine) return null
  return accessOf(conversation.route) === 'operate'
    ? { machine: { route: conversation.route, workspaceId: conversation.workspaceId } }
    : null
}
