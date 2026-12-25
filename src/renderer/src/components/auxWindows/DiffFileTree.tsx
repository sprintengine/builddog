import React, { useCallback, useMemo, useRef, type JSX } from 'react'

import { getGitStatusAppearance } from '../../utils/gitStatusAppearance'
import { formatDiffCount } from '../../utils/diffCount'
import { normalizePathKey } from '../../hooks/useGitStatus'
import { splitTreePath, type FileTreeEntry } from '../../utils/fileTreeEntries'
import { CollapseAllGlyph, IconButton, Tooltip } from '../ui'
import {
  FileExplorerTree,
  type FileExplorerRowDecoration,
  type FileExplorerTreeHandle,
  type FileExplorerTreeSource,
} from '../panels/FileExplorer'
import type { DiffFileItem } from './diffFileList'
import { copy } from '../../../../shared/copy'

// The diff viewer's file list, as a tree: the workspace's Files tree
// (panels/FileExplorer.tsx) with a filter applied — the files this diff holds,
// after an agent's narrowing or a tour has had its say — rather than a list of
// its own. So a row reads as it does in the Files tab, wears the same agent
// mark, and right-clicks into the same menu.
//
// ONE ROW PER PATH. A partly staged file is two of the viewer's items (its
// staged diff and its unstaged one), and the stepper still walks both; the
// tree shows the file once, because it is one file. A click lands on the item
// already on screen when it is that file, and on the first of its items
// otherwise; ⌘↓ from there reaches the other. The row says it holds both.

/** One entry per path, in the viewer's order. A deleted file is listed from the diff, not from disk. */
export function diffTreeEntries(items: readonly DiffFileItem[]): FileTreeEntry[] {
  const seen = new Set<string>()
  const entries: FileTreeEntry[] = []
  for (const item of items) {
    const key = normalizePathKey(item.path)
    if (seen.has(key)) continue
    seen.add(key)
    const { directory, name } = splitTreePath(item.path)
    entries.push({
      name,
      isDir: false,
      path: item.path,
      parentPath: directory,
      // Nothing on disk to open, rename or move: the menu's own rule for a
      // deleted file is what keeps those items off it.
      ...(item.status === 'deleted' ? { gitDeleted: true } : {}),
    })
  }
  return entries
}

/** The item a click on `path` lands on: the one on screen when it is that file, else the file's first. */
export function diffTreeIndexForPath(items: readonly DiffFileItem[], path: string, currentIndex: number): number {
  const key = normalizePathKey(path)
  if (items[currentIndex] && normalizePathKey(items[currentIndex].path) === key) return currentIndex
  return items.findIndex((item) => normalizePathKey(item.path) === key)
}

type PathSummary = {
  status: DiffFileItem['status']
  kinds: Set<DiffFileItem['kind']>
  additions: number
  deletions: number
}

function summarise(items: readonly DiffFileItem[]): Map<string, PathSummary> {
  const byPath = new Map<string, PathSummary>()
  for (const item of items) {
    const key = normalizePathKey(item.path)
    const summary = byPath.get(key) ?? { status: item.status, kinds: new Set(), additions: 0, deletions: 0 }
    summary.kinds.add(item.kind)
    summary.additions += item.additions ?? 0
    summary.deletions += item.deletions ?? 0
    byPath.set(key, summary)
  }
  return byPath
}

// The diff's own facts on each row, in place of the working tree's: a commit
// step's file has a status in that commit, not now. Folders carry nothing —
// their working-tree tint would be a claim about a different diff.
const NO_DECORATION: FileExplorerRowDecoration = {}

type Props = {
  items: readonly DiffFileItem[]
  currentIndex: number
  /** The folder the tree is rooted at: the repository the items were read from. */
  rootPath: string
  workspaceId: string | null
  /** The pane's Diff tab runs in the workspace window; the diff window does not. */
  workspaceWindow: boolean
  /** The files are on another machine: the tree offers no menu, and opening a file shows its diff. */
  readOnly?: boolean
  gitStatus: GitStatusSnapshot | null
  directoryStatus: Record<string, GitFileStatus>
  refreshGitStatus: () => Promise<void>
  onSelectIndex: (index: number) => void
  /** Open a file in an editor: the menu's Open, and a double click. */
  onOpenFile: (path: string, name: string) => void
  /** Escape: back to the diff. */
  onEscape?: () => void
  /**
   * The column's top band is the window's (2026-11-28): the files column runs
   * from the window's top, as the editor window's does, so its band carries
   * the traffic lights' inset, the drag region and the column's own switch.
   */
  bandClassName?: string
  /** What leads the band: the column's switch. */
  bandLeading?: React.ReactNode
  /** What stands between the band and the tree: the search, what is compared, which changelist. */
  belowBand?: React.ReactNode
  /** What the tree says when it has no files to show; by default, that the diff has none. */
  emptyTitle?: string
}

export function DiffFileTree({
  items,
  currentIndex,
  rootPath,
  workspaceId,
  workspaceWindow,
  readOnly = false,
  gitStatus,
  directoryStatus,
  refreshGitStatus,
  onSelectIndex,
  onOpenFile,
  onEscape,
  bandClassName = 'h-7 pl-3 pr-1',
  bandLeading,
  belowBand,
  emptyTitle = copy.auxWindows.diffFileTree.noChangedFiles,
}: Props): JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const treeRef = useRef<FileExplorerTreeHandle>(null)
  const entries = useMemo(() => diffTreeEntries(items), [items])
  const source = useMemo<FileExplorerTreeSource>(() => ({ kind: 'paths', entries, emptyTitle }), [entries, emptyTitle])
  const summaries = useMemo(() => summarise(items), [items])
  const currentPath = currentIndex >= 0 ? (items[currentIndex]?.path ?? null) : null

  const decorate = useCallback(
    (entry: FileTreeEntry): FileExplorerRowDecoration => {
      if (entry.isDir) return NO_DECORATION
      const summary = summaries.get(normalizePathKey(entry.path))
      if (!summary) return NO_DECORATION
      const appearance = getGitStatusAppearance(summary.status)
      const both = summary.kinds.has('staged') && summary.kinds.has('unstaged')
      return {
        badge: appearance.badge,
        nameClassName: appearance.textClass,
        title: both ? copy.auxWindows.diffFileTree.stagedAndUnstagedChanges(entry.name) : undefined,
        meta:
          summary.additions + summary.deletions > 0 ? (
            // The diff surface's one channel for counts: --diff-*, as the
            // header strip and the gutter read them.
            <span className="font-mono tabular-nums">
              <span className="text-[color:var(--diff-added)]">+{formatDiffCount(summary.additions)}</span>
              <span className="ml-1 text-[color:var(--diff-removed)]">−{formatDiffCount(summary.deletions)}</span>
            </span>
          ) : undefined,
      }
    },
    [summaries],
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      {/* The column's band: its switch, and Collapse all at the far end, as
          the editor window's band carries its switch and Open file. No count:
          the band over the diff already reads "2/9 files". */}
      <div className={`flex shrink-0 items-center gap-1 ${bandClassName}`}>
        {bandLeading}
        <div className="min-w-0 flex-1 self-stretch" aria-hidden="true" />
        <Tooltip content={copy.auxWindows.diffFileTree.collapseAll} placement="bottom">
          <IconButton
            size="xs"
            aria-label={copy.auxWindows.diffFileTree.collapseAllFolders}
            onClick={() => treeRef.current?.collapseAll()}
            className="app-no-drag"
          >
            <CollapseAllGlyph />
          </IconButton>
        </Tooltip>
      </div>
      {belowBand}
      {/* Both ways: the tree scrolls sideways to the end of its longest name. */}
      <div ref={scrollRef} className="min-h-0 flex-1 overflow-auto">
        <FileExplorerTree
          ref={treeRef}
          scrollParentRef={scrollRef}
          workspaceId={workspaceId}
          rootPath={rootPath}
          source={source}
          persistence="local"
          workspaceWindow={workspaceWindow}
          variant="banded"
          ariaLabel={copy.auxWindows.diffFileTree.changedFilesInThisDiff}
          followPath={currentPath}
          gitStatus={gitStatus}
          directoryStatus={directoryStatus}
          refreshGitStatus={refreshGitStatus}
          rowDecoration={decorate}
          readOnly={readOnly}
          onOpenFile={
            readOnly
              ? (path) => {
                  const index = diffTreeIndexForPath(items, path, currentIndex)
                  if (index >= 0) onSelectIndex(index)
                }
              : onOpenFile
          }
          onActivateFile={(entry) => {
            const index = diffTreeIndexForPath(items, entry.path, currentIndex)
            if (index >= 0) onSelectIndex(index)
          }}
          onEscape={onEscape}
        />
      </div>
    </div>
  )
}
