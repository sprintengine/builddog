import { copy } from '../../../shared/copy'

export type GitConflictBlock = {
  index: number
  startOffset: number
  endOffset: number
  ours: string
  theirs: string
}

type MarkerMatch = {
  kind: 'start' | 'base' | 'separator' | 'end'
  start: number
  end: number
}

// `|||||||` opens the common ancestor, which git writes after our side when
// `merge.conflictStyle` is `diff3` or `zdiff3`.
const markerPattern = /^(?:<<<<<<<.*|\|{7}.*|=======[ \t]*|>>>>>>>.*)$/gm

const MARKER_KINDS: Record<string, MarkerMatch['kind']> = { '<': 'start', '|': 'base', '=': 'separator', '>': 'end' }

function findMarkers(content: string): MarkerMatch[] {
  return Array.from(content.matchAll(markerPattern), ({ 0: text, index }) => ({
    kind: MARKER_KINDS[text[0]],
    start: index,
    end: index + text.length,
  }))
}

export function parseGitConflictBlocks(content: string): GitConflictBlock[] {
  const markers = findMarkers(content)
  const blocks: GitConflictBlock[] = []

  for (let index = 0; index < markers.length; index += 1) {
    const start = markers[index]
    const base = markers[index + 1]?.kind === 'base' ? 1 : 0
    const separator = markers[index + base + 1]
    const end = markers[index + base + 2]
    if (start?.kind !== 'start' || separator?.kind !== 'separator' || end?.kind !== 'end') continue

    blocks.push({
      index: blocks.length,
      startOffset: start.start,
      endOffset: end.end,
      ours: content
        .slice(start.end, markers[index + 1].start)
        .replace(/^\r?\n/, '')
        .replace(/\r?\n$/, ''),
      theirs: content
        .slice(separator.end, end.start)
        .replace(/^\r?\n/, '')
        .replace(/\r?\n$/, ''),
    })
    index += base + 2
  }

  return blocks
}

export function hasGitConflictMarkers(content: string): boolean {
  return parseGitConflictBlocks(content).length > 0
}

/**
 * The file with one conflict block replaced. A block runs from the start of its
 * `<<<<<<<` line to the end of its `>>>>>>>` line, short of that line's own
 * break, so the break already there ends the replacement's last line: adding
 * another left a blank line under every resolved block. An empty replacement
 * takes the break with it, so no blank line marks where the block was.
 */
export function replaceGitConflictBlock(content: string, target: GitConflictBlock, replacement: string): string {
  const lineEnding = lineEndingOf(content)
  const before = content.slice(0, target.startOffset)
  let after = content.slice(target.endOffset)
  const ownBreak = /^\r?\n/.exec(after)?.[0] ?? ''
  after = after.slice(ownBreak.length)
  if (replacement === '') return `${before}${after}`
  // A block at the very end of a file with no final newline has no break of its
  // own, and the file keeps ending without one.
  const lineBreak = ownBreak || (after ? lineEnding : '')
  return `${before}${replacement}${lineBreak}${after}`
}

/** Both sides, ours first, joined with the file's own line ending. */
export function combineConflictSides(block: GitConflictBlock, lineEnding: '\n' | '\r\n' = '\n'): string {
  if (!block.ours) return block.theirs
  if (!block.theirs) return block.ours
  return `${block.ours}${lineEnding}${block.theirs}`
}

export function lineEndingOf(content: string): '\n' | '\r\n' {
  return content.includes('\r\n') ? '\r\n' : '\n'
}

/** What the resolver calls the two sides, and its buttons for them. */
export type ConflictSideLabels = {
  ours: string
  theirs: string
  useOurs: string
  useTheirs: string
}

/**
 * The two sides named for the operation that stopped on them. Git's "ours" and
 * "theirs" swap meaning between a merge and a rebase, and a conflict with no
 * operation in progress is a stash being reapplied (a pull that set changes
 * aside, or a pop), which is what the resolver used to call every conflict.
 */
export function conflictSideLabels(operation: GitRepoOperation | null): ConflictSideLabels {
  switch (operation) {
    case 'merge':
      return { ...copy.utils.gitConflictMarkers.mergeSides }
    case 'rebase':
      // A rebase replays your commits onto the other branch: HEAD is that branch.
      return { ...copy.utils.gitConflictMarkers.rebaseSides }
    case 'cherry-pick':
      return { ...copy.utils.gitConflictMarkers.cherryPickSides }
    case 'revert':
      return { ...copy.utils.gitConflictMarkers.revertSides }
    default:
      return { ...copy.utils.gitConflictMarkers.stashSides }
  }
}
