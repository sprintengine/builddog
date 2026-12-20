import { useCallback, useMemo } from 'react'

import type { DiffAcceptAction, DiffSides, DiffSource } from './diffSource'
import type { DiffFileItem } from './diffFileList'

// A diff source whose files are already in hand: their two texts were read
// once, from wherever they came, and are not read again until the source is
// given new ones. It has no checkout behind it, so it offers none of git's
// capabilities. A side that is absent is an empty text, so that a file that is
// only on one side shows as added or removed.

/** One file of a fixed diff: its path under the source's root and its two texts. Null is a side that has no file. */
export type StaticDiffFile = {
  path: string
  original: string | null
  modified: string | null
  /** The file is not text, so its two sides are not shown. */
  binary?: boolean
}

export type StaticDiffSourceInput = {
  /** What the files are kept under. It names no folder. */
  root: string
  /** The files, or null while they are being read. */
  files: readonly StaticDiffFile[] | null
  /** Why the files could not be read, in the words of whatever was asked. */
  failure: string | null
  /** Moves each time the files are read again. */
  revision: number
  /** The names of the two sides. */
  sides: { base: string; current: string }
  /** The window's name. */
  title?: string
  accept?: { left: DiffAcceptAction; right: DiffAcceptAction }
}

const NO_FILES: DiffFileItem[] = []

export function useStaticDiffSource(input: StaticDiffSourceInput): DiffSource {
  const { root, files, failure, revision, title, accept } = input
  const { base, current } = input.sides
  const byPath = useMemo(() => new Map((files ?? []).map((file) => [`${root}/${file.path}`, file])), [files, root])
  const items = useMemo<DiffFileItem[]>(
    () =>
      files
        ? files.map((file) => ({
            path: `${root}/${file.path}`,
            relativePath: file.path,
            status: file.original === null ? 'new' : file.modified === null ? 'deleted' : 'modified',
            kind: 'change',
          }))
        : NO_FILES,
    [files, root],
  )
  // A new set of files is a new place to read from, so the viewer reads the open file again.
  const read = useCallback(
    async (item: DiffFileItem): Promise<DiffSides> => {
      const file = byPath.get(item.path)
      if (!file || file.binary) return { state: 'binary' }
      return { state: 'ready', original: file.original ?? '', modified: file.modified ?? '' }
    },
    [byPath],
  )
  const sides = useCallback(() => ({ base, current }), [base, current])
  return {
    root,
    state: failure !== null ? 'error' : files ? 'ready' : 'loading',
    failure,
    files: items,
    revision,
    read,
    sides,
    ...(title ? { title } : {}),
    ...(accept ? { accept } : {}),
  }
}
