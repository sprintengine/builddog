import type { TranscriptToolEntry } from './conversationProjection.js'
import { presentedToolKind, type PresentableTool } from './protocol.js'
import { toolPresentationInput } from './stepOutcome.js'

// How many lines a step's file change added and removed, read from what the
// step was called with: an edit's text before and after, several such edits,
// a whole file's new contents, or a patch. A run of folded steps shows the sum
// beside its summary on the desktop and on the phone, so both read it here,
// and so does the server, which counts a change from its whole input before
// it cuts the change's text short for the wire.

/** The lines that a change added and the lines that it removed. */
export type LineCounts = { added: number; removed: number }

/** A step as its counts are read: the shared presentation's input, and what its event said about its input. */
export type LineCountedStep = Pick<PresentableTool, 'kind' | 'name' | 'input' | 'status'> & {
  /** The input crossed the wire with its change's text cut short, so it cannot be counted again. */
  inputTruncated?: boolean
  /** The counts that the step's event carried, read when its input cannot be counted. */
  addedLines?: number
  removedLines?: number
}

// The most cells that lining up one change's lines may fill. Past it, the
// lines between the shared head and the shared tail count as all removed and
// all added, which is never fewer than the real figure.
const MAX_ALIGNED_CELLS = 1_000_000
const PATCH_START = /^\*\*\* Begin Patch/u
const PATCH_FILE = /^\*\*\* (?:Add|Update|Delete) File: /u
const HUNK_HEADER = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/u

function fieldsOf(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
}

// A text's lines. A final newline ends the last line rather than starting an
// empty one, so "a\nb\n" is two lines.
function linesOf(text: string): string[] {
  if (!text) return []
  const lines = text.replace(/\r\n/gu, '\n').split('\n')
  if (lines.at(-1) === '') lines.pop()
  return lines
}

// How many lines `a` and `b` both keep in the same order (their longest
// common subsequence), one row of the table at a time.
function linesInCommon(a: readonly string[], b: readonly string[]): number {
  if (!a.length || !b.length) return 0
  let previous = new Uint32Array(b.length + 1)
  let current = new Uint32Array(b.length + 1)
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++)
      current[j] = a[i - 1] === b[j - 1] ? previous[j - 1] + 1 : Math.max(previous[j], current[j - 1])
    ;[previous, current] = [current, previous]
  }
  return previous[b.length]
}

/**
 * The lines that differ between `before` and `after`. The lines that both
 * share at the start and at the end are left out, and the lines between are
 * lined up so that a line kept in place is not counted, as a diff view shows
 * them.
 */
export function countChangedLines(before: string, after: string): LineCounts {
  const a = linesOf(before)
  const b = linesOf(after)
  let head = 0
  while (head < a.length && head < b.length && a[head] === b[head]) head++
  let tail = 0
  while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail++
  const removed = a.slice(head, a.length - tail)
  const added = b.slice(head, b.length - tail)
  const kept = removed.length * added.length > MAX_ALIGNED_CELLS ? 0 : linesInCommon(removed, added)
  return { added: added.length - kept, removed: removed.length - kept }
}

/**
 * The lines that a patch adds and removes: a unified diff, or the patch
 * format that the Codex CLI writes (`*** Begin Patch`). Undefined when the
 * text is neither.
 */
export function countPatchLines(patch: string): LineCounts | undefined {
  const lines = patch.replace(/\r\n/gu, '\n').split('\n')
  let added = 0
  let removed = 0
  if (lines.some((line) => PATCH_START.test(line) || PATCH_FILE.test(line))) {
    // Each file sits under a header that starts with `***`, and every line
    // inside a change is marked by its first character.
    for (const line of lines) {
      if (line.startsWith('***')) continue
      if (line.startsWith('+')) added++
      else if (line.startsWith('-')) removed++
    }
    return { added, removed }
  }
  // In a unified diff, lines count only inside a hunk, and only for as many
  // lines as its header says it holds. That way a removed line whose own text
  // begins with `-- ` is not taken for the next file's header.
  let hunks = 0
  let oldLeft = 0
  let newLeft = 0
  for (const line of lines) {
    if (oldLeft > 0 || newLeft > 0) {
      if (line.startsWith('+')) {
        added++
        newLeft--
      } else if (line.startsWith('-')) {
        removed++
        oldLeft--
      } else if (!line.startsWith('\\')) {
        oldLeft--
        newLeft--
      }
      continue
    }
    const header = HUNK_HEADER.exec(line)
    if (!header) continue
    hunks++
    oldLeft = header[1] === undefined ? 1 : Number(header[1])
    newLeft = header[2] === undefined ? 1 : Number(header[2])
  }
  return hunks ? { added, removed } : undefined
}

/**
 * The lines that a file change adds and removes, read from the input that the
 * step was called with. An edit's `old_string` and `new_string` (or `oldText`
 * and `newText`) are compared; `replace_all` does not change the count, which
 * is of the text and not of its places in the file. A write's `content` is all
 * added, because nothing says what the file held before. `edits` are summed,
 * and a patch is read as a patch. Undefined when the input is none of these.
 */
export function countEditLines(input: unknown): LineCounts | undefined {
  const fields = fieldsOf(input)
  if (!fields) return undefined
  if (Array.isArray(fields.edits)) {
    if (!fields.edits.length) return undefined
    let added = 0
    let removed = 0
    for (const edit of fields.edits) {
      const counts = countEditLines(edit)
      if (!counts) return undefined
      added += counts.added
      removed += counts.removed
    }
    return { added, removed }
  }
  if (typeof fields.patch === 'string') return countPatchLines(fields.patch)
  if (typeof fields.input === 'string' && PATCH_START.test(fields.input)) return countPatchLines(fields.input)
  const before = fields.old_string ?? fields.oldText
  const after = fields.new_string ?? fields.newText ?? fields.content
  if (typeof after !== 'string') return undefined
  if (typeof before === 'string') return countChangedLines(before, after)
  return before === undefined ? { added: linesOf(after).length, removed: 0 } : undefined
}

// Counted once for each input: a chat's rows are drawn again on every change,
// and an input that has not changed is the same object each time.
const countedInputs = new WeakMap<object, LineCounts | null>()

function countInputOnce(input: unknown): LineCounts | undefined {
  if (!input || typeof input !== 'object') return undefined
  const known = countedInputs.get(input)
  if (known !== undefined) return known ?? undefined
  const counts = countEditLines(input)
  countedInputs.set(input, counts ?? null)
  return counts
}

/**
 * What one step's file change added and removed, or undefined for a step that
 * is not a file edit or write, one that went wrong, was declined or was
 * stopped (none of which changed the file), or one whose input cannot be
 * counted. A whole input is counted. An input that was cut short for the
 * wire falls back to the counts that its event carried, which the server made
 * from the whole input.
 */
export function stepLineCounts(step: LineCountedStep): LineCounts | undefined {
  const kind = presentedToolKind(step)
  if (kind !== 'file_edit' && kind !== 'file_write') return undefined
  if (step.status === 'error' || step.status === 'declined' || step.status === 'stopped') return undefined
  const counted = step.inputTruncated ? undefined : countInputOnce(step.input)
  if (counted) return counted
  if (typeof step.addedLines !== 'number' && typeof step.removedLines !== 'number') return undefined
  return { added: step.addedLines ?? 0, removed: step.removedLines ?? 0 }
}

/**
 * The lines that a run of steps added and removed, summed over the steps
 * whose counts can be worked out. Undefined when none of them can, so a run
 * without a file change shows no counts at all.
 */
export function stepsLineCounts(steps: readonly LineCountedStep[]): LineCounts | undefined {
  let total: LineCounts | undefined
  for (const step of steps) {
    const counts = stepLineCounts(step)
    if (!counts) continue
    total = { added: (total?.added ?? 0) + counts.added, removed: (total?.removed ?? 0) + counts.removed }
  }
  return total
}

/** A transcript's step as its counts are read. */
export function lineCountedStep(tool: TranscriptToolEntry): LineCountedStep {
  return {
    ...toolPresentationInput(tool),
    ...(tool.inputTruncated ? { inputTruncated: true } : {}),
    ...(tool.addedLines !== undefined ? { addedLines: tool.addedLines } : {}),
    ...(tool.removedLines !== undefined ? { removedLines: tool.removedLines } : {}),
  }
}
