// What the diff window's toolbar SAYS, decided away from React
// and Monaco so it can be read and tested on its own.
// `diffNavigation.ts` is the same idea for the cursor.
//
// Four things live here:
//
//   1. The Monaco option set, split into the part that can change while the
//      editor is mounted and the part that cannot. That split IS the
//      "the toggle must not remount Monaco" rule, written where a test can
//      hold it: every preference is in the live half, so switching one is
//      always an `updateOptions` call and never a new editor.
//   2. The file include box's tri-state and what a click on it does.
//   3. The difference counter's sentence, and how many of the file's
//      differences are in the index.
//   4. The names of the diff's two sides — which are just the revisions the
//      loader already chose, said out loud.

import type * as Monaco from 'monaco-editor'

import type { HunkInclusionSummary } from '../../../../shared/git/hunks'
import type { DiffFileItem } from './diffFileList'
import type { BranchDiffItem } from './branchSteps'
import { copy } from '../../../../shared/copy'

/* ------------------------------------------------------------------ *
 * Monaco options
 * ------------------------------------------------------------------ */

/**
 * What a person can change about the diff's text from the toolbar. It is this
 * window's own session state: it describes how you are reading THIS diff, not
 * how you read diffs.
 */
export type DiffEditorPrefs = {
  /** Monaco's `hideUnchangedRegions` — the band's "collapse unchanged lines" toggle. */
  hideUnchanged: boolean
  wordWrap: boolean
  ignoreTrimWhitespace: boolean
}

export const DEFAULT_DIFF_EDITOR_PREFS: DiffEditorPrefs = {
  // On, so a diff opens on its changes with the lines between them folded away.
  hideUnchanged: true,
  wordWrap: false,
  // Monaco's own default, and it means what it says: a line whose only change
  // is leading or trailing whitespace is NOT drawn as a difference. (The
  // comment here used to claim the opposite, which is worth naming because the
  // claim mattered — it was the reason nobody noticed the stepper and the
  // counter had stopped agreeing.)
  //
  // The counter is git's, not Monaco's, precisely because of this: `git diff
  // -U0` has no such setting and counts that line. So the two numbers CAN
  // differ, and when they do the sentence and the stepper both follow git —
  // see `includedHunkCount` below and `gitStepsRef` in DiffViewer. Monaco is
  // left to draw what it thinks is worth reading.
  ignoreTrimWhitespace: true,
}

/**
 * The half of the option set that every preference lives in — and therefore the
 * exact object handed to `editor.updateOptions` when one changes.
 *
 * The invariant `diffEditorOptions` and its test hold: a preference that
 * appeared only in the construction options would need a remount to take
 * effect, and a remount disposes the models under Monaco's diff widget
 * mid-reset (the workaround `DiffViewer.handleDiffMount` exists for). So every
 * pref is here, and the constructor merely starts from the same values.
 */
export function liveDiffEditorOptions(prefs: DiffEditorPrefs): Monaco.editor.IDiffEditorOptions {
  return {
    hideUnchangedRegions: { enabled: prefs.hideUnchanged },
    wordWrap: prefs.wordWrap ? 'on' : 'off',
    ignoreTrimWhitespace: prefs.ignoreTrimWhitespace,
  }
}

/** The options the editor is CONSTRUCTED with: the fixed ones, then the live
 *  ones at their current value, so it opens as the toolbar says. */
export function diffEditorOptions(
  prefs: DiffEditorPrefs,
  fontFamily: string,
): Monaco.editor.IStandaloneDiffEditorConstructionOptions {
  return {
    readOnly: true,
    // Side by side is a different editor (RibbonDiffEditor), not a mode of this one.
    renderSideBySide: false,
    fontSize: 13,
    fontFamily,
    minimap: { enabled: false },
    scrollBeyondLastLine: false,
    automaticLayout: true,
    contextmenu: false,
    // The side by side view has none, and this one's marks are painted in the
    // library's own lime and red, which no theme of ours can reach.
    renderOverviewRuler: false,
    // The lane the per-hunk include boxes hang in. Always on rather than
    // conditional: the gutter holds the include boxes, and a margin that
    // appeared and vanished with the file would shift the code sideways every
    // time the stepper crossed a binary file. It is a fixed option because it
    // does not move with any preference — see the test above this file's split.
    glyphMargin: true,
    // Monaco's own diff gutter — its revert arrows and their menu — is off:
    // this diff is read-only, and the ONE control between the two panes is the
    // include box. Two gutters offering two different verbs on the same
    // hunk is the confusion the mockup's single box was drawn to avoid.
    renderGutterMenu: false,
    renderMarginRevertIcon: false,
    ...liveDiffEditorOptions(prefs),
  }
}

/* ------------------------------------------------------------------ *
 * The file include box
 * ------------------------------------------------------------------ */

/** The two flags `git status` gives per file, which is all the box reads. */
type GitStageFlags = { staged: boolean; unstaged: boolean }

export type IncludeBoxState = {
  checked: boolean
  /** Some of the file is in the index and some is not, so the checkbox is mixed. */
  indeterminate: boolean
}

/**
 * The include box IS the index, the way the epic's changes list is: checked
 * means "this file's changes are staged", the dash means "some of them are".
 * A file with nothing staged is unchecked; a file with everything staged is
 * checked; the two flags being true at once is the mixed state and nothing
 * else.
 */
export function includeBoxState(entry: GitStageFlags | null): IncludeBoxState {
  if (!entry) return { checked: false, indeterminate: false }
  if (entry.staged && entry.unstaged) return { checked: false, indeterminate: true }
  return { checked: entry.staged, indeterminate: false }
}

/**
 * What a click does. A mixed box goes to fully included rather than to empty —
 * a person clicking a half-filled box is completing it, and the destructive
 * reading (throw away what is already staged) should never be the one a single
 * click picks.
 */
export function includeAction(state: IncludeBoxState): 'stage' | 'unstage' {
  return state.checked && !state.indeterminate ? 'unstage' : 'stage'
}

/**
 * Whether the include box belongs on this row at all. A branch step is a pair
 * of revisions that are already history; there is no index to put them in, so
 * the box would be a control with nothing behind it. The exception is the step
 * that IS the working tree against HEAD (`againstHead`): the index sits between
 * its two sides exactly as it does for a working-tree item.
 */
export function isIncludable(item: DiffFileItem | null): boolean {
  if (item === null) return false
  if (item.kind === 'staged' || item.kind === 'unstaged') return true
  return (item as BranchDiffItem).againstHead === true
}

/* ------------------------------------------------------------------ *
 * The difference counter
 * ------------------------------------------------------------------ */

type IncludedHunkCountInput = {
  item: DiffFileItem | null
  /** Monaco's line-change count for the file on screen. */
  differenceCount: number
  fileInclude: IncludeBoxState
  /**
   * What the MAIN process counted for this file: every difference between HEAD
   * and the working tree, and how many of them are in the index
   * (`src/main/git-hunks.ts`). Null until that read lands, and null for a file
   * whose differences cannot be counted as hunks at all — a binary file, an
   * untracked one — where a zero would be a lie rather than an answer.
   */
  hunkSummary?: HunkInclusionSummary | null
}

/**
 * How many of this file's differences are in the index, or `null` for "nobody
 * can answer that yet" — in which case the counter says the honest, shorter
 * thing instead of inventing a zero.
 *
 * The count comes from git and never from Monaco. Monaco's line-change count is
 * a different number computed by a different algorithm (it merges what
 * `ignoreTrimWhitespace` lets it merge, and groups changes its own way), and
 * mixing the two would put a total from one beside an included count from the
 * other. So when the summary is here, BOTH halves of the sentence come from it,
 * and the gutter boxes — drawn from the same git hunks — cannot disagree with
 * the words above them.
 *
 * `total <= 0` is treated as no answer: a rename with no content change, or a
 * file whose only change is its mode, has no hunks while Monaco still has two
 * texts to compare, and "No differences" over a full screen of diff is the one
 * thing worse than saying nothing.
 */
export function includedHunkCount(input: IncludedHunkCountInput): number | null {
  const summary = input.hunkSummary
  if (!summary || summary.total <= 0) return null
  // A branch step is two commits, not an index: there is nothing for the word
  // "included" to mean, whatever the working tree happens to hold right now.
  if (!isIncludable(input.item)) return null
  return Math.max(0, Math.min(summary.included, summary.total))
}

/** "2 differences, 1 included" — the mockup's counter, in the three states it
 *  can honestly be in. */
export function differenceCounterLabel(input: IncludedHunkCountInput): string {
  const { fileInclude } = input
  const included = includedHunkCount(input)
  const total = included !== null && input.hunkSummary ? input.hunkSummary.total : input.differenceCount
  if (total <= 0) return copy.auxWindows.diffToolbarModel.noDifferences
  const noun = copy.auxWindows.diffToolbarModel.differenceCount(total)
  if (included !== null) return copy.auxWindows.diffToolbarModel.someIncluded(noun, included)
  // A branch step has no index behind it, so the working tree's stage flags say
  // nothing about it: a historical diff of a file that happens to be staged
  // right now must not claim its own differences are "included".
  if (!isIncludable(input.item)) return noun
  // No hunk count for this file — binary, untracked, or the read has not landed
  // yet. The only "included" fact in the building is then the whole file's, so
  // that is the only claim the counter makes.
  if (fileInclude.checked && !fileInclude.indeterminate) return copy.auxWindows.diffToolbarModel.allIncluded(noun)
  return noun
}

/* ------------------------------------------------------------------ *
 * The two sides' names
 * ------------------------------------------------------------------ */

/** A revision, shortened to be read in a row. Anything that is not a hex oid — HEAD,
 *  a branch name — is already short and is left exactly as git spells it. */
export function shortRev(rev: string): string {
  const caret = rev.endsWith('^') ? '^' : ''
  const body = caret ? rev.slice(0, -1) : rev
  if (/^[0-9a-f]{7,40}$/i.test(body)) return `${body.slice(0, 8)}${caret}`
  return rev
}

/**
 * What a git diff's two sides are called, taken from the revisions
 * `loadDiffContent` already picked for this item — never re-derived, so the
 * names cannot disagree with the diff under them.
 *
 *   staged    Last commit     → the ticked version   (HEAD ↔ index)
 *   unstaged  Ticked version  → Now      (index ↔ worktree)
 *   branch    <sha>           → <sha> or Now
 *
 * A side that is not there — an addition's original, a deletion's modified — is
 * said in words rather than given a revision it never had.
 */
export function diffSideNames(item: DiffFileItem): { base: string; current: string } {
  const words = copy.auxWindows.diffToolbarModel
  if (item.kind === 'branch') {
    const { originalRev, modifiedRev } = item as BranchDiffItem
    const named = (rev: string) => (rev === 'HEAD' ? words.lastCommit : shortRev(rev))
    return {
      base: originalRev === null ? words.newFile : named(originalRev),
      current:
        modifiedRev === null ? words.deleted : modifiedRev === 'worktree' ? words.currentVersion : named(modifiedRev),
    }
  }
  const staged = item.kind === 'staged'
  return {
    base: item.status === 'new' ? words.newFile : staged ? words.lastCommit : words.stagedVersion,
    current: item.status === 'deleted' ? words.deleted : staged ? words.stagedVersion : words.currentVersion,
  }
}
