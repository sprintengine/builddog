import { useEffect, useMemo, useState } from 'react'

import type { ConversationCheckpointFile, ConversationTurnCheckpoint } from '../../../../shared/conversation-runtime'
import type { DiffTurnSelection } from '../../../../shared/workspace'
import { turnItemsFrom, turnSpanOf, type TurnCheckpointReader, type TurnDiffItem, type TurnSpan } from './turnScopes'

export type TurnScopesState = {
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
export function useTurnScopes(
  reader: TurnCheckpointReader | null,
  root: string,
  revision: unknown,
  selection: DiffTurnSelection | null,
): TurnScopesState {
  const [listing, setListing] = useState<{
    turns: ConversationTurnCheckpoint[]
    files: ConversationCheckpointFile[]
  } | null>(null)
  useEffect(() => {
    if (!reader) {
      setListing(null)
      return
    }
    let live = true
    void reader
      .conversation()
      .then((read) => (read.ok ? { turns: read.turns, files: read.diff.files } : { turns: NO_TURNS, files: NO_FILES }))
      .catch(() => ({ turns: NO_TURNS, files: NO_FILES }))
      .then((next) => {
        if (live) setListing(next)
      })
    return () => {
      live = false
    }
  }, [reader, revision])

  const turns = listing?.turns ?? NO_TURNS
  const span = useMemo(() => (selection ? turnSpanOf(selection, turns) : null), [selection, turns])
  const spanKey = spanKeyOf(span)

  // One turn's files never change once the turn is over, so they are read
  // again only when another turn is chosen. A turn that is named is read
  // at once, beside the list of turns, rather than after it.
  const [turnFiles, setTurnFiles] = useState<{ key: string; files: ConversationCheckpointFile[] } | null>(null)
  const turnSeq = selection?.kind === 'turn' ? selection.turnSeq : span?.kind === 'turn' ? span.turnSeq : null
  useEffect(() => {
    if (!reader || turnSeq === null) return
    let live = true
    const key = `turn:${turnSeq}`
    void reader
      .turn(turnSeq)
      .then((read) => (read.ok ? read.diff.files : NO_FILES))
      .catch(() => NO_FILES)
      .then((files) => {
        if (live) setTurnFiles({ key, files })
      })
    return () => {
      live = false
    }
  }, [reader, turnSeq])

  const files = useMemo(() => {
    if (!span) return NO_ITEMS
    if (span.kind === 'conversation') return turnItemsFrom(listing?.files ?? NO_FILES, root, span)
    return turnFiles?.key === spanKey ? turnItemsFrom(turnFiles.files, root, span) : NO_ITEMS
  }, [span, spanKey, listing, turnFiles, root])

  const loading = selection !== null && (listing === null || (span?.kind === 'turn' && turnFiles?.key !== spanKey))
  return { turns, gone: listing !== null && selection !== null && span === null, files, loading }
}

function spanKeyOf(span: TurnSpan | null): string {
  if (!span) return ''
  return span.kind === 'turn' ? `turn:${span.turnSeq}` : `conversation:${span.first}-${span.last}`
}
