import { useCallback, useMemo } from 'react'

import type { ConversationChangedFileSide } from '../../../../../packages/conversation-protocol/src/checkoutChanges'
import type { DiffScopeSelection } from '../../../../shared/workspace'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { branchItemsFrom, type BranchDiffItem } from './branchSteps'
import type { DiffSides, DiffSource } from './diffSource'
import type { DiffFileItem } from './diffFileList'
import { useDiffSourceReading, type DiffViewerSource } from './diffViewerSource'
import { useBranchSteps } from './useBranchSteps'
import { checkoutSideNames, isTurnItem, readTurnSides, turnProbe } from './turnScopes'
import { useCheckoutScopes } from './useTurnScopes'

// A chat's checkout on a paired machine as a diff source: the branch's steps,
// a step's files and each file's two sides, read from that machine
// (`createPairedDiffSource`). It steps through the branch and keeps viewed
// marks as a checkout here does. It has no folder here, so what opens one
// (Open in editor, the tree's menu, a separate window) and what belongs to this
// computer's checkout (tours, changelists, the next commit) are not offered.

const NUL = '\u0000'
const NO_FILES: DiffFileItem[] = []

type PairedDiffSourceInput = {
  /** Step through the branch's commits; without them the source has no files. */
  branchSteps: boolean
  focusStep: DiffScopeSelection | null
  revealKey: string | null
  keptStep: { step: DiffScopeSelection; afterReveal: string | null } | null
  onKeepStep?: (kept: { step: DiffScopeSelection; afterReveal: string | null }) => void
}

export function usePairedDiffSource(paired: DiffViewerSource, input: PairedDiffSourceInput): DiffSource {
  const { branchSteps, focusStep, revealKey, keptStep, onKeepStep } = input
  // The machine's word on how the checkout stands takes the place of `git
  // status`, and its tick that of the tree revision.
  const far = useDiffSourceReading(paired)
  const snapshot = far.reading.state === 'ready' ? far.reading.snapshot : null
  const steps = useBranchSteps(
    paired.root,
    branchSteps,
    far.tick,
    focusStep && revealKey ? { selection: focusStep, key: revealKey } : null,
    keptStep,
    onKeepStep,
    { source: paired, snapshot },
  )
  const branchItems = useMemo(
    () => branchItemsFrom(steps.diff, steps.selection, steps.snapshot, paired.root, true),
    [steps.diff, steps.selection, steps.snapshot, paired.root],
  )

  // The chat's turns, read from its checkpoints on its machine, as a chat here reads its own.
  const turnReader = paired.turns ?? null
  const { turnFiles, scopes } = useCheckoutScopes({
    steps,
    branchSteps,
    stepItems: branchItems,
    turnReader,
    root: paired.root,
    revision: far.tick,
    opened: focusStep && revealKey ? focusStep : null,
  })

  const read = useCallback(
    (file: DiffFileItem) =>
      isTurnItem(file) && turnReader ? readTurnSides(turnReader, file) : readPairedSides(paired, file),
    [paired, turnReader],
  )
  // A file on another machine is read again whenever its machine says the
  // checkout moved; a commit step's sides never do.
  const tick = far.tick
  const probe = useCallback(
    (file: DiffFileItem) =>
      Promise.resolve(
        isTurnItem(file)
          ? turnProbe(file)
          : (file as BranchDiffItem).modifiedRev === 'worktree'
            ? `far:${tick}`
            : 'revisions',
      ),
    [tick],
  )

  return {
    root: paired.root,
    state: far.reading.state,
    failure: far.reading.state === 'error' ? far.reading.message : null,
    files: turnFiles ?? (branchSteps ? branchItems : NO_FILES),
    revision: tick,
    read,
    sides: checkoutSideNames,
    chatAgentId: paired.chatAgentId,
    scopes,
    viewed: { probe, complete: !branchSteps },
  }
}

/** One side of a file as a source on another machine sent it, as this computer's reads say it. */
function farSide(side: ConversationChangedFileSide): { content: string; binary: boolean; tooLarge: boolean } {
  if (side.kind === 'too-large') return { content: '', binary: false, tooLarge: true }
  if (side.kind === 'absent') return { content: '', binary: false, tooLarge: false }
  return { content: side.content, binary: side.content.includes(NUL), tooLarge: false }
}

// Its machine reads both sides of the file, at the revisions it works out from
// the step, which is all it lets be read.
async function readPairedSides(paired: DiffViewerSource, item: DiffFileItem): Promise<DiffSides> {
  const selection = item.kind === 'branch' ? (item as BranchDiffItem).selection : undefined
  if (!selection) return { state: 'error', message: copy.auxWindows.diffViewer.thisFileCannotBeRead }
  try {
    const sides = await paired.file(selection, item.relativePath)
    const original = farSide(sides.original)
    const modified = farSide(sides.modified)
    if (original.tooLarge || modified.tooLarge) return { state: 'too-large' }
    if (original.binary || modified.binary) return { state: 'binary' }
    return { state: 'ready', original: original.content, modified: modified.content }
  } catch (failure) {
    return { state: 'error', message: errorMessage(failure) }
  }
}
