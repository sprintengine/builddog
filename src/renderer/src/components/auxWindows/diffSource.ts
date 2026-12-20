import type { GitFileStatus, GitStatusSnapshot } from '../../../../shared/electron-api'
import type { Changelist } from '../../../../shared/git/changelists'
import type { GitHunkView } from '../../../../shared/git/hunks'
import type { GitRepoState } from '../../hooks/useGitStatus'
import type { DiffFileItem } from './diffFileList'

// What a diff viewer shows, from wherever it comes. At its core a source is
// data: the files that it holds, a way to read one file's two sides, and the
// names of those two sides. Everything else that the viewer can do is a
// capability that a source offers only when it can: scopes that choose what is compared,
// changelists, including a file or a hunk in the next commit, viewed marks,
// tours, opening a file in an editor, and handing the diff back to the app.
// The viewer draws the controls of a capability only when the source has it,
// so a source that is not a git checkout draws none of git's.
//
// The viewer reads a source again on every render, and it is built by a hook
// (`useGitDiffSource`, `usePairedDiffSource`). What the viewer keys its reads
// on is `read`: a new function is a new place to read from.

/** One file's two sides, as a source read them, or why they cannot be shown. */
export type DiffSides =
  | { state: 'ready'; original: string; modified: string }
  | { state: 'binary' }
  | { state: 'too-large' }
  | { state: 'error'; message: string }

/** Whether the include box writes the whole file or only some of its hunks, and in which direction. */
export type IncludeAction = 'stage' | 'unstage'

/** What a write to the next commit answered: git's own words when it refused. */
export type IncludeResult = { ok: boolean; message?: string | null; stderr?: string | null }

export type DiffSource = {
  /** What the files are kept under: their paths' root, the tree's root and the key of the viewed marks. */
  root: string
  /** How the source stands. Only a git checkout says that it is not one. */
  state: GitRepoState
  /** Why the source cannot be read, in its own words, drawn in place of the diff. */
  failure: string | null
  /** The files, in the order that the viewer steps through them. */
  files: DiffFileItem[]
  /** Moves once each time the files may have changed under the open one, which is then read again. */
  revision: number
  /** One file's two sides. A new function is a new place to read from. */
  read(file: DiffFileItem): Promise<DiffSides>
  /** The names of a file's two sides, for words. */
  sides(file: DiffFileItem): { base: string; current: string }
  /** The chat whose changes these are, which "Add to chat" quotes into; absent, the workspace's chat. */
  chatAgentId?: string
  /** The scopes that choose what is compared, which the filter over the files offers. */
  scopes?: DiffSourceScopes
  /** One changelist's files in place of all of them. */
  changelists?: DiffSourceChangelists
  /** The next commit of this computer's checkout: what of each file is in it, and the way to put it in or out. */
  include?: DiffSourceInclude
  /** Files ticked off as read, kept while their diff stays the same. */
  viewed?: DiffSourceViewed
  /** The tours of the workspace's checkout can be played over these files. */
  tours?: boolean
  /** The files are on this computer's disk, so an editor here can open them and the file tree can act on them. */
  openInEditor?: boolean
  /** Hand the diff back to the workspace's own Diff tab, opened on `file`. Answers whether a window took it. */
  showInApp?: (file: DiffFileItem | null) => Promise<boolean>
  /** The window's name when the diff is all that the window holds; absent, it names the file on screen. */
  title?: string
  /** Settle the two sides by taking the left one or the right one, where the source can. */
  accept?: DiffSourceAccept
}

/** One way to settle the two sides. It throws with the source's words when it cannot. */
export type DiffAcceptAction = { label: string; run(): Promise<void> }

export type DiffSourceAccept = { left: DiffAcceptAction; right: DiffAcceptAction }

/** One thing that a source can compare: what is not committed yet, a whole branch, one commit or one turn. */
export type DiffScope = {
  id: string
  label: string
  /** A quiet word at the row's end, such as a time or a short commit hash. */
  hint?: string
}

/** A row that opens its own list of scopes, such as one commit out of a branch's. */
export type DiffScopeFlyout = {
  kind: 'flyout'
  id: string
  label: string
  scopes: DiffScope[]
}

/** Scopes that belong together in the menu, with a rule between one group and the next. */
export type DiffScopeGroup = {
  /** Names the group to a screen reader; the menu draws no heading. */
  label: string
  items: Array<DiffScope | DiffScopeFlyout>
}

export type DiffSourceScopes = {
  groups: DiffScopeGroup[]
  /** The id of the scope on screen. */
  selected: string
  /** The id of the scope that the viewer opened on. The filter marks itself active when another one is chosen. */
  initial: string
  select(id: string): void
  /** What the source may claim about the scope, in words; null when there is nothing to say. */
  note: string | null
  /** The chosen scope's files are still being read. */
  loading: boolean
  /** The chosen scope reaches the working tree, the one scope that a changelist can honestly leave empty. */
  showsWorktree: boolean
}

export type DiffSourceChangelists = {
  /** Every list of the checkout, which the select offers. */
  lists: Changelist[]
  /** The list that the files are narrowed to; null for all changes, and while the lists are first read. */
  list: Changelist | null
  /** A list was asked for and the lists have not been read yet. */
  pending: boolean
  /** The list that was asked for is gone, and every file is shown. */
  missing: boolean
  /** Narrow the files to a list, or show them all with null. */
  choose(id: string | null): void
}

export type DiffSourceInclude = {
  /** The checkout whose index is written, and whose hunks are read. */
  repoRoot: string
  /** The checkout's status, which says what of each file is in the next commit and which the file tree draws. */
  status: GitStatusSnapshot | null
  directoryStatus: Record<string, GitFileStatus>
  /** Read the status again, after a write. */
  refresh(): Promise<void>
  /** Put the whole file in the next commit, or take it out. */
  setFile(file: DiffFileItem, action: IncludeAction): Promise<IncludeResult>
  /** Put some of a file's hunks in the next commit, or take them out. */
  setHunks(file: DiffFileItem, hunks: GitHunkView[], action: IncludeAction): Promise<IncludeResult>
}

export type DiffSourceViewed = {
  /** A cheap answer to "may this file's diff have changed?"; null when it cannot be told, and the file is read again. */
  probe(file: DiffFileItem): Promise<string | null>
  /** The files are every changed file, so a mark that none of them carries names a file that is no longer changed. */
  complete: boolean
}
