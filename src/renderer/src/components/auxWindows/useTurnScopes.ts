import { useEffect, useMemo, useState } from 'react'

import type { ConversationCheckpointFile, ConversationTurnCheckpoint } from '../../../../shared/conversation-runtime'
import type { DiffScopeSelection, DiffTurnSelection } from '../../../../shared/workspace'
import { branchStepScopes, UNCOMMITTED_STEP, type BranchDiffItem } from './branchSteps'
import type { DiffSourceScopes } from './diffSource'
import type { BranchStepsState } from './useBranchSteps'
import { turnItemsFrom, turnSpanKeyOf, turnSpanOf, type TurnCheckpointReader, type TurnDiffItem } from './turnScopes'

type TurnScopesState = {
  /** The chat's turns that changed files, oldest first. None for a chat without checkpoints. */
  turns: ConversationTurnCheckpoint[]
  /** The chosen turn scope has nothing to read: the turns were read, and it is not among them. */
  gone: boolean
  /** The files of the chosen turn scope; none while no turn scope is chosen. */
  files: TurnDiffItem[]
  loading: boolean
}

const NO_TURNS: ConversationTurnCheckpoint[] = []
const NO_FILES: ConversationCheckpointFile[] = []
const NO_ITEMS: TurnDiffItem[] = []

/**
 * A chat's turns, read again whenever `revision` moves, and the files of the
 * turn scope that is chosen. A chat whose checkpoints cannot be read (a folder
 * that is not a repository, a machine that does not offer them) has no turns,
 * and its diff offers none.
 */
function useTurnScopes(
  reader: TurnCheckpointReader | null,
  root: string,
  revision: unknown,
  selection: DiffTurnSelection | null,
): TurnScopesState {
  // Each answer is kept with the reader that read it. Another chat's reader
  // has none until its own listing arrives, so a turn that was asked of it is
  // never looked for among the previous chat's turns.
  const [read, setRead] = useState<{
    reader: TurnCheckpointReader
    turns: ConversationTurnCheckpoint[]
    files: ConversationCheckpointFile[]
  } | null>(null)
  useEffect(() => {
    if (!reader) return
    let live = true
    void reader
      .conversation()
      .then((answer) =>
        answer.ok ? { turns: answer.turns, files: answer.diff.files } : { turns: NO_TURNS, files: NO_FILES },
      )
      .catch(() => ({ turns: NO_TURNS, files: NO_FILES }))
      .then((next) => {
        if (live) setRead({ reader, ...next })
      })
    return () => {
      live = false
    }
  }, [reader, revision])
  const listing = read && read.reader === reader ? read : null

  const turns = listing?.turns ?? NO_TURNS
  const span = useMemo(() => (selection ? turnSpanOf(selection, turns) : null), [selection, turns])
  const spanKey = turnSpanKeyOf(span)

  // One turn's files never change once the turn is over, so they are read
  // again only when another turn is chosen. A turn that is named is read
  // at once, beside the list of turns, rather than after it.
  const [turnRead, setTurnRead] = useState<{
    reader: TurnCheckpointReader
    key: string
    files: ConversationCheckpointFile[]
  } | null>(null)
  const turnSeq = selection?.kind === 'turn' ? selection.turnSeq : span?.kind === 'turn' ? span.turnSeq : null
  useEffect(() => {
    if (!reader || turnSeq === null) return
    let live = true
    const key = `turn:${turnSeq}`
    void reader
      .turn(turnSeq)
      .then((answer) => (answer.ok ? answer.diff.files : NO_FILES))
      .catch(() => NO_FILES)
      .then((files) => {
        if (live) setTurnRead({ reader, key, files })
      })
    return () => {
      live = false
    }
  }, [reader, turnSeq])
  const turnFiles = turnRead && turnRead.reader === reader ? turnRead : null

  const files = useMemo(() => {
    if (!span) return NO_ITEMS
    if (span.kind === 'conversation') return turnItemsFrom(listing?.files ?? NO_FILES, root, span)
    return turnFiles?.key === spanKey ? turnItemsFrom(turnFiles.files, root, span) : NO_ITEMS
  }, [span, spanKey, listing, turnFiles, root])

  const loading = selection !== null && (listing === null || (span?.kind === 'turn' && turnFiles?.key !== spanKey))
  return { turns, gone: listing !== null && selection !== null && span === null, files, loading }
}

/**
 * What a checkout's diff may be compared over, here or on another machine: the
 * branch's steps, and the turns of the chat that the checkout belongs to.
 * `turnFiles` are the files of the turn that is shown, or null while a step is.
 */
export function useCheckoutScopes(input: {
  steps: BranchStepsState
  branchSteps: boolean
  /** The files of the step that is chosen, before any narrowing. */
  stepItems: readonly BranchDiffItem[]
  turnReader: TurnCheckpointReader | null
  root: string
  revision: unknown
  /** The step or turn that the viewer was opened on, if one was asked for. */
  opened: DiffScopeSelection | null
}): { turnFiles: TurnDiffItem[] | null; scopes: DiffSourceScopes | undefined } {
  const { steps, branchSteps, stepItems, turnReader } = input
  const { turn, select } = steps
  const chatTurns = useTurnScopes(turnReader, input.root, input.revision, branchSteps ? turn : null)
  // A turn that was asked for goes back to Uncommitted when the chat has no
  // such turn, or when the diff belongs to no chat.
  const turnGone = turn !== null && (!turnReader || chatTurns.gone)
  useEffect(() => {
    if (turnGone) select(UNCOMMITTED_STEP)
  }, [turnGone, select])
  if (!branchSteps) return { turnFiles: null, scopes: undefined }
  return {
    turnFiles: turn !== null && !turnGone ? chatTurns.files : null,
    scopes: branchStepScopes(
      steps,
      input.opened ?? UNCOMMITTED_STEP,
      stepItems.some((item) => item.modifiedRev === 'worktree'),
      { list: chatTurns.turns, loading: chatTurns.loading },
    ),
  }
}
