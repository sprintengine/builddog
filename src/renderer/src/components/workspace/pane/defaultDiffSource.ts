import type { WorkspacePaneTab } from '../../../../../shared/workspace'
import { environmentChatSourceFor } from '../../../studio/environmentChats'
import { chatViewOfWorkspace } from '../../../store/windowChatViews'
import { listedChatFolderOf } from '../../panels/agentChat/paneFolder'
import { readRemoteChat, type RemoteChatEntry } from '../../panels/agentChat/remoteChatRegistry'

type PairedDiff = NonNullable<NonNullable<WorkspacePaneTab['diff']>['paired']>

/**
 * What a Diff tab opened from the pane's own "+" reads, which names no
 * repository: the checkout of a chat this window keeps a record of; else,
 * for another machine's chat held by its address, its changes as that
 * machine reads them for this window, over the chat's route; else its folder
 * there, spelled as this computer asks that machine for it. Never a folder
 * of this computer's for another machine's chat: a paired desktop's has none
 * here (`usePaneFolder`), and with no changes read from there, nothing.
 */
export function defaultDiffSource(input: {
  /** The checkout of the chat's record here, or null with none. */
  recordRoot: string | null
  /** Whether this window keeps a record of the chat. */
  recorded: boolean
  /** The chat's folder from its machine's list, as this computer spells it (`usePaneFolder`). */
  listedFolder: string | null
  /** The chat as its pane follows it on its machine's list (`remoteChatRegistry`). */
  listed: Pick<RemoteChatEntry, 'key' | 'agentId' | 'machineName' | 'route' | 'hostChanges'> | null
}): { kind: 'repo'; repoRoot: string } | { kind: 'paired'; paired: PairedDiff } | null {
  if (input.recorded) return input.recordRoot ? { kind: 'repo', repoRoot: input.recordRoot } : null
  const { listed } = input
  if (listed?.hostChanges)
    return {
      kind: 'paired',
      paired: {
        ...listed.key,
        agentId: listed.agentId,
        machineName: listed.machineName,
        ...(listed.route ? { route: listed.route } : {}),
      },
    }
  return input.listedFolder ? { kind: 'repo', repoRoot: input.listedFolder } : null
}

/**
 * `defaultDiffSource` for the chat a layer of this window shows, as it stands
 * now: what a Diff tab opened with no source of its own is given, so the
 * window it moves to reads the same, without a list or a pane of its own.
 * Undefined for a chat whose record here names the checkout (the tab finds it).
 */
export function defaultDiffOf(
  state: Parameters<typeof chatViewOfWorkspace>[0],
  workspaceId: string,
): NonNullable<WorkspacePaneTab['diff']> | undefined {
  if (state.workspaces.some((workspace) => workspace.id === workspaceId)) return undefined
  const view = chatViewOfWorkspace(state, workspaceId)
  if (!view?.route) return undefined
  const source = environmentChatSourceFor({ route: view.route, name: view.route })
  const [, listedFolder] = JSON.parse(
    listedChatFolderOf(
      source.snapshot(),
      view.route,
      view.chatId,
      () => source.welcome()?.environment.driveMountRoot ?? undefined,
    ),
  ) as [boolean, string | null]
  const chosen = defaultDiffSource({
    recordRoot: null,
    recorded: false,
    listedFolder,
    listed: readRemoteChat(workspaceId, null),
  })
  if (!chosen) return undefined
  return {
    focusPath: null,
    focusKind: null,
    ...(chosen.kind === 'paired' ? { paired: chosen.paired } : { repoRoot: chosen.repoRoot }),
  }
}
