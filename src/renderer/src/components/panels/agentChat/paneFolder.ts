import { useMemo, useSyncExternalStore } from 'react'

import { paneSpellingOf } from '../../../../../shared/machine-spelling'
import type { WorkspaceWorktree } from '../../../../../shared/workspace'
import { environmentChatSourceFor, type EnvironmentChatsSnapshot } from '../../../studio/environmentChats'
import type { EnvironmentTarget } from '../../../studio/environmentStudio'
import { useWorkspaceStore } from '../../../store/workspaceStore'
import { usePaneChat, type PaneReach } from './paneChat'

// The folder the panes beside a chat work in (Files, Git, the editor, a
// terminal): the one its record here names, or, for a chat this window keeps
// no record of (another machine's, opened by its address), the one its
// machine's list says, spelled as this computer spells a path there
// (`ssh://<id>/…`, a WSL share or drive path, a paired desktop's
// `paired://<pairing>/…`), which is how the panes ask that machine's Studio
// for it (`studio/paneStudio.ts`). One reading for every panel, so they never
// disagree on where a chat is.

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
  // A machine this computer has no spelling for names a path only it can
  // open: read here as it is, it would be a folder of this computer's own
  // that happens to have the same name. Such a chat has no folder here.
  // A WSL distribution's list comes already spelled for this computer (its
  // client respells at its edge), so a path that is already this computer's
  // spelling of one there is kept as it is.
  const spelling = paneSpellingOf(route, driveMountRoot)
  const spell = (path: string | null | undefined) => {
    if (!path || !spelling) return null
    if (spelling.toMachine(path) !== null) return path
    return spelling.absolute(path) ? spelling.fromMachine(path) : null
  }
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

/**
 * A chat's folder on its own machine, as that machine's list says it: whether
 * the list has said, the folder, and whether that machine does not let this
 * pairing read its list at all, so it never will.
 */
export type ChatFolderThere = { known: boolean; folderPath: string | null; unreadable: boolean }

/**
 * Whether a shell beside a chat must wait to be told the chat's folder. The
 * shell of another machine's chat waits for that machine's list to name the
 * chat, whether that machine's server runs it (`there`) or this computer does
 * (a WSL distribution's), rather than starting in a home folder.
 */
export function shellWaitsForFolder(
  reach: Pick<PaneReach, 'machine' | 'terminal'>,
  folder: Pick<PaneFolder, 'found'>,
  there: Pick<ChatFolderThere, 'known'>,
  cwdOverride: string | null,
): boolean {
  if (reach.terminal?.server) return !there.known
  return reach.machine !== null && !cwdOverride && !folder.found
}

const UNKNOWN_THERE = JSON.stringify([false, null, false])

/** A listed chat's folder as its machine spells it, as one string (stable for a store read). */
export function chatFolderThereOf(snapshot: Pick<EnvironmentChatsSnapshot, 'rows'>, chatId: string): string {
  const browse = snapshot.rows.browse
  const row = browse?.workspaces.find((workspace) => workspace.id === chatId)
  if (row) return JSON.stringify([true, row.folderPath ?? null, false])
  // Its list was not read (the pairing lacks `workspaces:read`, or it was refused): no row will come.
  const unreadable = browse?.gaps?.some((gap) => gap.part === 'workspaces') ?? false
  return JSON.stringify([false, null, unreadable])
}

/**
 * The folder of a chat on another machine as that machine spells it, for its
 * own server to start a shell in: the chat's worktree when it has one, since
 * that is the folder its list names, else its project folder. Never read as a
 * path of this computer's. Unknown until that machine's list names the chat.
 */
export function useChatFolderThere(server: { target: EnvironmentTarget; chatId: string } | undefined): ChatFolderThere {
  const route = server?.target.route ?? null
  const name = server?.target.name ?? null
  const chatId = server?.chatId ?? null
  const source = useMemo(() => (route ? environmentChatSourceFor({ route, name: name ?? route }) : null), [route, name])
  const read = () => (source && chatId ? chatFolderThereOf(source.snapshot(), chatId) : UNKNOWN_THERE)
  const text = useSyncExternalStore((listener) => (source ? source.subscribe(listener) : () => undefined), read, read)
  return useMemo(() => {
    const [known, folderPath, unreadable] = JSON.parse(text) as [boolean, string | null, boolean]
    return { known, folderPath, unreadable }
  }, [text])
}
