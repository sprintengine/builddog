import { useMemo, useSyncExternalStore } from 'react'

import { machineSpellingOf } from '../../../../../shared/machine-spelling'
import type { WorkspaceWorktree } from '../../../../../shared/workspace'
import { environmentChatSourceFor, type EnvironmentChatsSnapshot } from '../../../studio/environmentChats'
import type { EnvironmentTarget } from '../../../studio/environmentStudio'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { usePaneChat } from './paneChat'

// The folder the panes beside a chat work in (Files, Git, the editor, a
// terminal): the one its record here names, or, for a chat this window keeps
// no record of (another machine's, opened by its address), the one its
// machine's list says, spelled as this computer spells a path there
// (`ssh://<id>/…`, a WSL share or drive path), which is how the panes ask
// that machine's Studio for it (`studio/paneStudio.ts`). A paired desktop's
// chat has none: its paths are that desktop's, which no panel here reads by
// path. One reading for every panel, so they never disagree on where a chat is.

export type PaneFolder = {
  /** The chat's folder, as this computer spells it; null while it is not known, or for a chat without one. */
  folderPath: string | null
  /** The worktree the chat works in, where its record or its machine's list says one. */
  worktree?: WorkspaceWorktree
  /** Whether this window knows the chat at all: its record, or its machine's row. */
  found: boolean
}

const NONE = JSON.stringify([false, null, null])

/** A listed chat's folder and worktree, as this computer spells them, as one string (stable for a store read). */
export function listedChatFolderOf(
  snapshot: Pick<EnvironmentChatsSnapshot, 'rows'>,
  route: string,
  chatId: string,
  driveMountRoot: () => string | null | undefined = () => undefined,
): string {
  const row = snapshot.rows.browse?.workspaces.find((workspace) => workspace.id === chatId)
  if (!row) return NONE
  // A machine this computer has no spelling for (a paired desktop) names a
  // path only it can open: read here, it would be a folder of this computer's
  // own that happens to have the same name. Such a chat has no folder here.
  const spelling = machineSpellingOf(route, driveMountRoot)
  const spell = (path: string | null | undefined) => (path && spelling ? spelling.fromMachine(path) : null)
  const worktree = row.row?.worktree
  const repoRoot = spell(worktree?.projectFolder)
  return JSON.stringify([
    true,
    spell(row.folderPath),
    worktree ? { ...(worktree.branch ? { branch: worktree.branch } : {}), ...(repoRoot ? { repoRoot } : {}) } : null,
  ])
}

/** The folder the panes beside the chat a workspace's tabs belong to work in. */
export function usePaneFolder(workspaceId: string): PaneFolder {
  const recorded = useWorkspaceStore((state) => {
    const record = state.workspaces.find((workspace) => workspace.id === workspaceId)
    return record ? JSON.stringify([true, record.folderPath ?? null, record.worktree ?? null]) : null
  })
  const chat = usePaneChat(workspaceId)
  const route = recorded === null && chat.listed && chat.environment ? chat.environment.route : null
  const name = chat.environment?.name ?? null
  const source = useMemo(
    () => (route ? environmentChatSourceFor({ route, name: name ?? route } satisfies EnvironmentTarget) : null),
    [route, name],
  )
  const read = () =>
    source
      ? listedChatFolderOf(
          source.snapshot(),
          route!,
          chat.chatId,
          () => source.welcome()?.environment.driveMountRoot ?? undefined,
        )
      : NONE
  const listed = useSyncExternalStore(
    (listener) => {
      if (!source) return () => undefined
      const stopRows = source.subscribe(listener)
      const stopOpen = source.watchOpen(listener)
      return () => {
        stopRows()
        stopOpen()
      }
    },
    read,
    read,
  )
  const text = recorded ?? listed
  return useMemo(() => {
    const [found, folderPath, worktree] = JSON.parse(text) as [boolean, string | null, WorkspaceWorktree | null]
    return { found, folderPath, ...(worktree ? { worktree } : {}) }
  }, [text])
}
