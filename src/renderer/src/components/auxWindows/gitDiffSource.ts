import { useCallback, useEffect, useMemo, useState } from 'react'

import type { DiffScopeSelection } from '../../../../shared/workspace'
import { normalizeChangelistPath, pathsOfChangelist, type Changelist } from '../../../../shared/git/changelists'
import { hunkToggleScope, type GitHunkView } from '../../../../shared/git/hunks'
import { useChangelists } from '../../hooks/useChangelists'
import { useGitStatus, useGitTreeRevision } from '../../hooks/useGitStatus'
import { filesApi } from '../../studio/files'
import { gitApi } from '../../studio/git'
import { joinFilePath } from '../../utils/paths'
import { branchItemsFrom, branchStepScopes, UNCOMMITTED_STEP, type BranchDiffItem } from './branchSteps'
import type { DiffSides, DiffSource, IncludeAction, IncludeResult } from './diffSource'
import { buildDiffFileList, type DiffFileItem } from './diffFileList'
import { diffSideNames } from './diffToolbarModel'
import { isTourItem } from './tours/tourModel'
import { useBranchSteps } from './useBranchSteps'
import { isTurnItem, readTurnSides, turnSideNames, type TurnCheckpointReader } from './turnScopes'
import { useTurnScopes } from './useTurnScopes'

// A git checkout on this computer as a diff source: its working tree as `git
// status` lists it, or, with steps, the branch's commits and the uncommitted
// tail. It offers every capability that the viewer has: the steps, one
// changelist's files, the include boxes, viewed marks, tours, opening a file
// in an editor, and handing the diff back to the app.

const NUL = '\u0000'

export type GitDiffSourceInput = {
  repoRoot: string
  /** The changelist that the files open narrowed to; null for all changes. */
  changelistId: string | null
  /** Step through the branch's commits in place of the working tree. */
  branchSteps: boolean
  /** The step or the chat's turn to open on, applied again whenever `revealKey` changes. */
  focusStep: DiffScopeSelection | null
  revealKey: string | null
  keptStep: { step: DiffScopeSelection; afterReveal: string | null } | null
  onKeepStep?: (kept: { step: DiffScopeSelection; afterReveal: string | null }) => void
  /** The chat that this checkout's changes belong to, whose turns are offered as scopes; none for no chat. */
  turns?: TurnCheckpointReader | null
  /** The workspace the diff belongs to, which tours and "Show in the app" need. */
  workspaceId: string | null
  /** What "Show in the app" opens on when the viewer has no file to name. */
  focusPath: string | null
  focusKind: 'staged' | 'unstaged' | null
}

export function useGitDiffSource(input: GitDiffSourceInput): DiffSource {
  const {
    repoRoot,
    changelistId,
    branchSteps,
    focusStep,
    revealKey,
    keptStep,
    onKeepStep,
    workspaceId,
    focusPath,
    focusKind,
    turns: turnReader = null,
  } = input
  const { status, directoryStatus, refresh: refreshGitStatus, repoState, repoRoot: gitRoot } = useGitStatus(repoRoot)
  // Ticks once per completed status read of this repository: the cue that the
  // working tree moved under the open file. Given the RESOLVED root so it joins
  // the subscription the line above already opened.
  const treeRevision = useGitTreeRevision(gitRoot)

  // The branch's steps, re-read when the git watcher says the tree moved. The
  // status snapshot is the revision token: a rebase or a commit changes it, and
  // a strip held across one would be confidently wrong about hashes that no
  // longer exist.
  const steps = useBranchSteps(
    repoRoot,
    branchSteps,
    status,
    focusStep && revealKey ? { selection: focusStep, key: revealKey } : null,
    keptStep,
    onKeepStep,
  )

  // ── The changelist filter ───────────────────────────────────────────────
  //
  // The viewer OPENS on `changelistId` and the person owns it from there: the
  // strip's select is the only writer, so "show me all changes" is one click
  // and never a reopen. The prop still wins whenever the host changes it (a
  // retarget, a new tab), which is what `chosenFilter.from` compares.
  //
  // The lists are read only when there IS a filter. That is the whole of "no
  // changelist means today's behaviour, byte for byte": an ordinary diff makes
  // no changelist IPC call, draws no select, and labels no hunk.
  const filtering = Boolean(changelistId)
  const { changelists, refresh: refreshChangelists } = useChangelists(filtering ? gitRoot : null)
  const [chosenFilter, setChosenFilter] = useState<{ from: string | null; id: string | null }>(() => ({
    from: changelistId ?? null,
    id: changelistId ?? null,
  }))
  const filterId = chosenFilter.from === (changelistId ?? null) ? chosenFilter.id : (changelistId ?? null)
  const filterList = filterId ? (changelists.find((list) => list.id === filterId) ?? null) : null

  // "Not read yet" and "gone" are the same shape — a list that is not in the
  // array — and they must not be told apart by guessing. The first completed
  // read is the moment the difference becomes real, so nothing is called gone
  // before it, and until then the filter is honoured with an EMPTY list rather
  // than by falling back to the whole repository: a window opened on an agent's
  // list must not flash every file in the checkout before narrowing to seven.
  const [listsRead, setListsRead] = useState(false)
  useEffect(() => {
    if (!filtering || !gitRoot) return
    let live = true
    void refreshChangelists().then(() => {
      if (live) setListsRead(true)
    })
    return () => {
      live = false
    }
  }, [filtering, gitRoot, refreshChangelists])
  // A repository that is not one never gets a changelist read, so "the lists
  // have not landed" would be forever there; the viewer's own answer about the
  // repository is the one worth showing.
  const filterReadable = repoState !== 'not-git' && repoState !== 'error'
  const filterPending = Boolean(filterId) && !filterList && !listsRead && filterReadable
  const filterMissing = Boolean(filterId) && !filterList && (listsRead || !filterReadable)
  const pendingList = useMemo<Changelist | null>(
    () => (filterPending && filterId ? { id: filterId, name: '', paths: [], active: false } : null),
    [filterPending, filterId],
  )
  const chooseFilter = useCallback(
    (id: string | null) => setChosenFilter({ from: changelistId ?? null, id }),
    [changelistId],
  )

  const workingItems = useMemo(
    () => buildDiffFileList(status, { changelist: filterList ?? pendingList }),
    [status, filterList, pendingList],
  )
  const unfilteredBranchItems = useMemo(
    () => branchItemsFrom(steps.diff, steps.selection, steps.snapshot, repoRoot),
    [steps.diff, steps.selection, steps.snapshot, repoRoot],
  )
  // The pane steps through the BRANCH, and its file list is a step's diff, not
  // git status — so the filter has to be applied here too, or the pane shows
  // the right name in the select over the whole checkout's files. It applies to
  // the WORKING-TREE step only: a changelist describes uncommitted lines, and
  // a commit is a step the list has already been pruned out of, so filtering
  // history by it would show an empty commit under an agent's name.
  const branchItems = useMemo(() => {
    const list = filterList ?? pendingList
    if (!list) return unfilteredBranchItems
    const owned = new Set(pathsOfChangelist(list))
    return unfilteredBranchItems.filter(
      (item) => item.modifiedRev !== 'worktree' || owned.has(normalizeChangelistPath(item.relativePath)),
    )
  }, [unfilteredBranchItems, filterList, pendingList])
  // Whether what the pane is showing is the working tree at all — the one step
  // the filter can empty honestly.
  const branchShowsWorktree = unfilteredBranchItems.some((item) => item.modifiedRev === 'worktree')

  // The chat's turns, when the diff belongs to one. A turn that was asked for
  // goes back to Uncommitted when the chat has no such turn, or when the diff
  // belongs to no chat.
  const chatTurns = useTurnScopes(turnReader, gitRoot ?? repoRoot, treeRevision, branchSteps ? steps.turn : null)
  const { turn: chosenTurn, select: selectStep } = steps
  const turnsGone = chosenTurn !== null && (!turnReader || chatTurns.gone)
  useEffect(() => {
    if (turnsGone) selectStep(UNCOMMITTED_STEP)
  }, [turnsGone, selectStep])
  const showsTurn = branchSteps && chosenTurn !== null && !turnsGone

  const read = useCallback(
    (file: DiffFileItem) =>
      isTurnItem(file) && turnReader ? readTurnSides(turnReader, file) : readGitSides(repoRoot, file),
    [repoRoot, turnReader],
  )
  const probe = useCallback((file: DiffFileItem) => probeDiffItem(repoRoot, file), [repoRoot])
  const setFile = useCallback(
    (file: DiffFileItem, action: IncludeAction) =>
      action === 'stage'
        ? gitApi.stageGitPaths(repoRoot, [file.relativePath])
        : gitApi.unstageGitPaths(repoRoot, [file.relativePath]),
    [repoRoot],
  )
  const setHunks = useCallback(
    (file: DiffFileItem, hunks: GitHunkView[], action: IncludeAction) =>
      stageOwnedHunks({ repoRoot, filePath: file.path, hunks, action }),
    [repoRoot],
  )
  const showInApp = useCallback(
    async (target: DiffFileItem | null): Promise<boolean> => {
      if (!workspaceId) return false
      const kind = target?.kind === 'branch' || target?.kind === 'change' ? 'unstaged' : target?.kind
      const result = await window.api.dockDiffToWorkspace({
        workspaceId,
        repoRoot,
        focusPath: target?.path ?? focusPath ?? null,
        focusKind: kind ?? focusKind ?? null,
        // The filter the person is looking at — the strip's choice, not the
        // one the window opened on — so the pane tab shows the same list.
        changelistId: filterId,
      })
      return Boolean(result?.accepted)
    },
    [workspaceId, repoRoot, focusPath, focusKind, filterId],
  )

  return {
    root: gitRoot ?? repoRoot,
    state: repoState,
    failure: null,
    files: showsTurn ? chatTurns.files : branchSteps ? branchItems : workingItems,
    revision: treeRevision,
    read,
    sides: sideNames,
    scopes: branchSteps
      ? branchStepScopes(steps, focusStep && revealKey ? focusStep : UNCOMMITTED_STEP, branchShowsWorktree, {
          list: chatTurns.turns,
          loading: chatTurns.loading,
        })
      : undefined,
    changelists: filtering
      ? { lists: changelists, list: filterList, pending: filterPending, missing: filterMissing, choose: chooseFilter }
      : undefined,
    include: { repoRoot, status, directoryStatus, refresh: refreshGitStatus, setFile, setHunks },
    viewed: { probe, complete: !branchSteps && !filterList && !pendingList },
    tours: true,
    openInEditor: true,
    showInApp: workspaceId ? showInApp : undefined,
  }
}

// Reads one stage side of the diff from Git. A missing object resolves to empty
// content (new file → empty original; staged deletion → empty modified) rather
// than an error.
async function readStageSide(
  repoRoot: string,
  path: string,
  stage: 'head' | 'index',
): Promise<{ content: string; binary: boolean; tooLarge: boolean } | { error: string }> {
  const result = await gitApi.getGitFileAtStage(repoRoot, path, stage)
  if (!result.ok) return { error: result.message }
  return { content: result.content, binary: result.binary, tooLarge: result.tooLarge }
}

/**
 * Stage (or unstage) exactly the hunks a changelist owns in one file.
 *
 * One `git apply` per hunk, in arrival order, stopping at the first refusal so
 * the person is told about the hunk that actually failed rather than about the
 * last one. Hunks whose state already matches the direction are skipped, which
 * is what makes a second click on a half-done file finish it instead of
 * flipping the half that was already there.
 *
 * There is no batched IPC for this and there deliberately is not one: main
 * finds a hunk by re-reading the diff at that instant (`git-hunks.ts`), so a
 * batch would be a list of fingerprints against a file that moved under it
 * halfway through. Sequential calls each read the file as it is now.
 */
async function stageOwnedHunks(input: {
  repoRoot: string
  filePath: string
  hunks: GitHunkView[]
  action: IncludeAction
}): Promise<IncludeResult> {
  const wanted = input.action === 'stage'
  const targets = input.hunks.filter((hunk) => hunk.included !== wanted)
  for (const hunk of targets) {
    const ref = {
      repoRoot: input.repoRoot,
      filePath: input.filePath,
      scope: hunkToggleScope(hunk),
      index: hunk.index,
      fingerprint: hunk.fingerprint,
    }
    const result = wanted ? await gitApi.stageGitHunk(ref) : await gitApi.unstageGitHunk(ref)
    if (!result.ok) return result
  }
  return { ok: true }
}

// Reads the working-tree side off disk. A deleted-on-disk file (unstaged
// deletion) resolves to an empty modified pane.
async function readWorktreeSide(path: string): Promise<{ content: string; binary: boolean }> {
  try {
    const content = await filesApi.readfile(path)
    return { content, binary: content.includes(NUL) }
  } catch {
    return { content: '', binary: false }
  }
}

// One side of a commit step, read at a revision. A revision of null means the
// file was not there — an addition's original, a deletion's modified — and the
// honest render for that is an empty pane, not a read failure. `absent` from
// main means the same thing and is rendered the same way.
async function readRevSide(
  repoRoot: string,
  path: string,
  rev: string | 'worktree' | null,
): Promise<{ content: string; binary: boolean; tooLarge: boolean }> {
  if (rev === null) return { content: '', binary: false, tooLarge: false }
  if (rev === 'worktree') {
    const worktree = await readWorktreeSide(joinFilePath(repoRoot, path))
    return { ...worktree, tooLarge: false }
  }
  const result = await gitApi.getGitFileAtRev(repoRoot, rev, path)
  if (result.kind === 'too-large') return { content: '', binary: false, tooLarge: true }
  if (result.kind === 'absent') return { content: '', binary: false, tooLarge: false }
  return { content: result.content, binary: result.content.includes(NUL), tooLarge: false }
}

/** One file's two sides in this computer's checkout: a step's two revisions, or a stage and the one before it. */
export async function readGitSides(repoRoot: string, item: DiffFileItem): Promise<DiffSides> {
  if (item.kind === 'branch') {
    const branch = item as BranchDiffItem
    // A tour's file reads from the tour's own repository (a worktree agent's
    // may not be the pane's), its old side from the path before a rename, and
    // a deleted file is played as its old text on both sides (tourModel).
    const tour = isTourItem(item) ? item : null
    const root = tour?.repoRoot ?? repoRoot
    const originalPath = tour?.originalRelativePath ?? branch.relativePath
    const [original, modified] = await Promise.all([
      readRevSide(root, originalPath, branch.originalRev),
      tour?.mirrorOriginal ? null : readRevSide(root, branch.relativePath, branch.modifiedRev),
    ])
    const other = modified ?? original
    if (original.tooLarge || other.tooLarge) return { state: 'too-large' }
    if (original.binary || other.binary) return { state: 'binary' }
    return { state: 'ready', original: original.content, modified: other.content }
  }

  if (item.kind === 'staged') {
    const [head, index] = await Promise.all([
      readStageSide(repoRoot, item.path, 'head'),
      readStageSide(repoRoot, item.path, 'index'),
    ])
    if ('error' in head) return { state: 'error', message: head.error }
    if ('error' in index) return { state: 'error', message: index.error }
    if (head.tooLarge || index.tooLarge) return { state: 'too-large' }
    if (head.binary || index.binary) return { state: 'binary' }
    return { state: 'ready', original: head.content, modified: index.content }
  }

  // unstaged: original = index (committed/staged baseline), modified = worktree.
  const [index, worktree] = await Promise.all([
    readStageSide(repoRoot, item.path, 'index'),
    readWorktreeSide(item.path),
  ])
  if ('error' in index) return { state: 'error', message: index.error }
  if (index.tooLarge) return { state: 'too-large' }
  if (index.binary || worktree.binary) return { state: 'binary' }
  return { state: 'ready', original: index.content, modified: worktree.content }
}

/** The names over a file's two sides: a turn's before and after, or git's own. */
function sideNames(item: DiffFileItem): { base: string; current: string } {
  return isTurnItem(item) ? turnSideNames(item) : diffSideNames(item)
}

/**
 * A cheap answer to "may this file's diff have changed?", for the viewed
 * marks: its size and time on disk, and for a staged diff the index's too,
 * since staging more of a file changes the index and not the file. A commit
 * step between two revisions never changes. Null when it cannot be told,
 * which reads the file again.
 */
async function probeDiffItem(repoRoot: string, item: DiffFileItem): Promise<string | null> {
  // A turn's sides never change; the conversation's change when a turn is added to it.
  if (isTurnItem(item)) return item.span.kind === 'turn' ? 'revisions' : `turns:${item.span.last}`
  const branch = item.kind === 'branch' ? (item as BranchDiffItem) : null
  if (branch && branch.modifiedRev !== 'worktree') return 'revisions'
  const stamp = async (path: string) => {
    const stat = await filesApi.statPath(path)
    return `${stat.sizeBytes}@${stat.modifiedAtMs}`
  }
  try {
    const file = await stamp(item.path)
    if (item.kind !== 'staged') return file
    // A linked worktree's `.git` is a file, and its index lives elsewhere:
    // that stat fails, and the staged diff is read every time.
    return `${file}|${await stamp(joinFilePath(repoRoot, '.git/index'))}`
  } catch {
    return null
  }
}
