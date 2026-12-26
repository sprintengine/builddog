import type { DiffFileItem } from './diffFileList'
import type { DiffScope, DiffScopeFlyout, DiffScopeGroup, DiffSourceScopes } from './diffSource'
import { joinFilePath } from '../../utils/paths'
import type { BranchStepDiff, BranchStepSelection, BranchStepsSnapshot } from '../../../../shared/electron-api'
import type { ConversationTurnCheckpoint } from '../../../../shared/conversation-runtime'
import type { DiffScopeSelection, DiffTurnSelection } from '../../../../shared/workspace'
import { isTurnSelection, turnScopeIdOf, turnScopeRows, turnSelectionOfScope } from './turnScopes'
import { copy } from '../../../../shared/copy'

// The step strip's model (the-diff-an-agent-made / changed-files-and-commit-steps).
//
// Pure: everything the strip decides — what entries exist, which is selected,
// which two revisions a file's diff is read between — is here, so the rules can
// be tested without Monaco, a repo, or a render.

export type StripEntry = {
  label: string
  /** The muted note after the label: a commit's short hash, or how many commits the span holds. */
  hint?: string
  selection: BranchStepSelection
}

export type BranchDiffItem = DiffFileItem & {
  kind: 'branch'
  /** Revision for the original side. Null means "not present there". */
  originalRev: string | null
  /** Revision for the modified side, or the working tree. */
  modifiedRev: string | 'worktree' | null
  additions: number
  deletions: number
  /** The step it was read for, by which a source on another machine reads its two sides. */
  selection?: BranchStepSelection
  /**
   * The step is this computer's working tree against HEAD: the uncommitted
   * tail, or a span with no commits to measure (no base, or nothing ahead of
   * it). Only then is the index between the two sides, so only then can a
   * file or a hunk of it be included in the next commit from here.
   */
  againstHead?: boolean
}

/**
 * The strip, in order: the whole branch, then the uncommitted tail (which is
 * where an agent mid-task lives), then the commits oldest first. The filter
 * over the files offers them as scopes (`scopeGroupsFrom`).
 *
 * A checkout with no commits of its own and nothing uncommitted has one entry —
 * the span — rather than none, so the surface always has something selected and
 * never renders a strip that cannot be operated.
 *
 * `asked`: a commit picked out of the history, which is often not one of the
 * branch's own. It comes last, under its own subject.
 */
export function stripEntriesFrom(snapshot: BranchStepsSnapshot | null, asked?: DiffScopeSelection): StripEntry[] {
  const entries = branchEntriesFrom(snapshot)
  if (asked?.kind !== 'commit' || asked.subject === undefined) return entries
  if (entries.some((entry) => sameSelection(entry.selection, asked))) return entries
  return [
    ...entries,
    { label: asked.subject.trim() || asked.hash.slice(0, 7), hint: asked.hash.slice(0, 7), selection: asked },
  ]
}

function branchEntriesFrom(snapshot: BranchStepsSnapshot | null): StripEntry[] {
  const steps = snapshot?.steps ?? []

  // With no commits ahead of the base, the span and the tail read the SAME diff
  // — `merge-base == HEAD`, so both are HEAD → working tree. Two chips that
  // cannot differ is a control that lies about having a choice, and the item's
  // acceptance says so: "a branch with no commits ahead of the base shows only
  // the uncommitted step".
  if (steps.length === 0) {
    return snapshot?.hasUncommitted
      ? [{ label: copy.auxWindows.branchSteps.uncommitted, selection: { kind: 'uncommitted' } }]
      : [{ label: copy.auxWindows.branchSteps.allChanges, selection: { kind: 'span' } }]
  }

  const entries: StripEntry[] = [
    {
      label: copy.auxWindows.branchSteps.allCommits,
      hint: String(steps.length),
      selection: { kind: 'span' },
    },
  ]
  if (snapshot?.hasUncommitted) {
    entries.push({
      label: copy.auxWindows.branchSteps.uncommitted,
      selection: { kind: 'uncommitted' },
    })
  }
  for (const step of steps) {
    entries.push({
      // The subject is the label a person recognises; the hash disambiguates
      // two commits that share one. An empty subject is legal, so the hash
      // stands alone rather than leaving a blank chip.
      label: step.subject.trim() || step.shortHash,
      hint: step.shortHash,
      selection: { kind: 'commit', hash: step.hash },
    })
  }
  return entries
}

/** The entry a selection points at, or the span when it no longer exists. */
export function selectedEntry(entries: StripEntry[], selection: BranchStepSelection): StripEntry {
  const match = entries.find((entry) => sameSelection(entry.selection, selection))
  // A rebase re-identifies commits, so the hash a person had selected can simply
  // stop existing between two reads. Falling back to the span keeps the surface
  // showing something true rather than an empty list under a dead chip.
  return match ?? entries[0]
}

export function sameSelection(left: BranchStepSelection, right: BranchStepSelection): boolean {
  if (left.kind !== right.kind) return false
  if (left.kind === 'commit' && right.kind === 'commit') return left.hash === right.hash
  return true
}

/**
 * Which two revisions a file's diff is read between, for one selection.
 *
 * `<hash>^` for a commit's original side is deliberate and covers the root
 * commit for free: there is no parent, the read fails, and the caller renders an
 * empty original — which is exactly right for a commit that created everything.
 */
export function revsForSelection(
  selection: BranchStepSelection,
  snapshot: BranchStepsSnapshot | null,
): { originalRev: string | null; modifiedRev: string | 'worktree' } {
  if (selection.kind === 'commit') {
    return { originalRev: `${selection.hash}^`, modifiedRev: selection.hash }
  }
  if (selection.kind === 'uncommitted') {
    return { originalRev: 'HEAD', modifiedRev: 'worktree' }
  }
  // The span measures from the merge-base. Without one there is nothing to
  // measure from but HEAD, which is the folder reading and is what the row shows
  // in that case too.
  return { originalRev: snapshot?.baseOid ?? 'HEAD', modifiedRev: 'worktree' }
}

/**
 * The viewer's item list for a step.
 *
 * An added file has no original side and a deleted one has no modified side;
 * carrying that as `null` rather than as a revision means the loader never asks
 * git for an object it knows is absent, and never shows a read failure where the
 * honest answer is "empty".
 */
export function branchItemsFrom(
  diff: BranchStepDiff | null,
  selection: BranchStepSelection,
  snapshot: BranchStepsSnapshot | null,
  repoRoot: string,
  /** The checkout is on another machine: its index is not this computer's to write. */
  remote = false,
): BranchDiffItem[] {
  if (!diff) return []
  const { originalRev, modifiedRev } = revsForSelection(selection, snapshot)
  const againstHead = !remote && stepIsAgainstHead(selection, snapshot)
  return diff.files.map((file) => ({
    path: joinFilePath(repoRoot, file.path),
    relativePath: file.path,
    status: file.status,
    kind: 'branch' as const,
    originalRev: file.status === 'new' ? null : originalRev,
    modifiedRev: file.status === 'deleted' ? null : modifiedRev,
    additions: file.additions,
    deletions: file.deletions,
    selection,
    againstHead,
  }))
}

/**
 * Whether a step's diff is HEAD against the working tree. The uncommitted tail
 * always is; the span is too when there is nothing to measure from but HEAD (no
 * merge-base) or the branch has no commits past its base, which is the case for
 * a chat working straight on the default branch.
 */
export function stepIsAgainstHead(selection: BranchStepSelection, snapshot: BranchStepsSnapshot | null): boolean {
  if (selection.kind === 'uncommitted') return true
  if (selection.kind === 'commit') return false
  return snapshot !== null && (snapshot.baseOid === null || snapshot.steps.length === 0)
}

/**
 * What the surface may claim about these numbers, in words — the same three-way
 * honesty the sidebar row carries, said at greater length because there is room.
 */
export function scopeNote(snapshot: BranchStepsSnapshot | null): string | null {
  switch (snapshot?.scope) {
    case 'worktree':
      return null
    case 'branch':
      return copy.auxWindows.branchSteps.thisChatSharesItsCheckout(snapshot.branch)
    case 'folder':
      return snapshot.branch
        ? copy.auxWindows.branchSteps.workingOnThereIsNo(snapshot.branch)
        : copy.auxWindows.branchSteps.noBranchToMeasureSo
    default:
      return null
  }
}

/** The step that a diff opens on, from the Git panel and from the Diff tab alike: what is not committed yet. */
export const UNCOMMITTED_STEP: BranchStepSelection = { kind: 'uncommitted' }

/** A step's id as a scope of a diff source. */
export function scopeIdOf(selection: BranchStepSelection): string {
  return selection.kind === 'commit' ? `commit:${selection.hash}` : selection.kind
}

/** The step that a scope's id names, or null for an id that names no step. */
export function selectionOfScope(id: string): BranchStepSelection | null {
  if (id === 'span' || id === 'uncommitted') return { kind: id }
  if (id.startsWith('commit:')) return { kind: 'commit', hash: id.slice('commit:'.length) }
  return null
}

/**
 * The strip's entries as the filter's scopes: what is not committed yet and
 * the whole branch, and then a Commit row whose flyout lists each commit,
 * newest first, with its short hash. A chat's turns, when it has any, add the
 * whole conversation and the latest turn after Uncommitted, and a Turn row
 * whose flyout lists each turn.
 */
export function scopeGroupsFrom(
  entries: StripEntry[],
  turns: readonly ConversationTurnCheckpoint[] = [],
): DiffScopeGroup[] {
  const plain = entries
    .filter((entry) => entry.selection.kind !== 'commit')
    .sort((a, b) => Number(b.selection.kind === 'uncommitted') - Number(a.selection.kind === 'uncommitted'))
  const commits = entries.filter((entry) => entry.selection.kind === 'commit').reverse()
  const steps: DiffScope[] = plain.map((entry) => ({
    id: scopeIdOf(entry.selection),
    label: entry.label,
    ...(entry.hint ? { hint: entry.hint } : {}),
  }))
  const turnRows = turnScopeRows(turns)
  // The chat's own scopes come right after what is not committed yet.
  const uncommitted = steps.findIndex((scope) => scope.id === 'uncommitted') + 1
  const groups: DiffScopeGroup[] = [
    {
      label: copy.auxWindows.branchSteps.whatToCompare,
      items: turnRows ? [...steps.slice(0, uncommitted), ...turnRows.plain, ...steps.slice(uncommitted)] : steps,
    },
  ]
  const flyouts: DiffScopeFlyout[] = turnRows ? [turnRows.flyout] : []
  if (commits.length > 0)
    flyouts.push({
      kind: 'flyout',
      id: 'commits',
      label: copy.auxWindows.branchSteps.commit,
      scopes: commits.map((entry) => ({
        id: scopeIdOf(entry.selection),
        label: entry.label,
        ...(entry.hint ? { hint: entry.hint } : {}),
      })),
    })
  const flyoutsLabel = !turnRows
    ? copy.auxWindows.branchSteps.commits
    : commits.length > 0
      ? copy.auxWindows.turnScopes.turnsAndCommits
      : copy.auxWindows.turnScopes.turns
  if (flyouts.length > 0) groups.push({ label: flyoutsLabel, items: flyouts })
  return groups
}

/**
 * A branch's steps as a diff source's scopes. `opened` is the step that the
 * viewer opened on, which the filter measures itself against; when the branch
 * has no such step, it is the step that the strip falls back to.
 */
export function branchStepScopes(
  steps: {
    snapshot: BranchStepsSnapshot | null
    selection: BranchStepSelection
    turn: DiffTurnSelection | null
    loading: boolean
    select: (selection: DiffScopeSelection) => void
  },
  opened: DiffScopeSelection,
  showsWorktree: boolean,
  // The chat's turns that changed files, oldest first; none for a diff that belongs to no chat.
  turns: { list: readonly ConversationTurnCheckpoint[]; loading: boolean } = { list: [], loading: false },
): DiffSourceScopes {
  const entries = stripEntriesFrom(steps.snapshot, opened)
  return {
    groups: scopeGroupsFrom(entries, turns.list),
    selected: steps.turn ? turnScopeIdOf(steps.turn) : scopeIdOf(steps.selection),
    initial: isTurnSelection(opened)
      ? turnScopeIdOf(opened)
      : scopeIdOf(steps.snapshot ? selectedEntry(entries, opened).selection : opened),
    select: (id) => {
      const selection = turnSelectionOfScope(id) ?? selectionOfScope(id)
      if (selection) steps.select(selection)
    },
    note: steps.turn ? null : scopeNote(steps.snapshot),
    loading: steps.turn ? turns.loading : steps.loading,
    showsWorktree: steps.turn ? false : showsWorktree,
  }
}
