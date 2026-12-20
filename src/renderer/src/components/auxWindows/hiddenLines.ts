import type * as Monaco from 'monaco-editor'

// Hides lines in a plain code editor. Monaco has no public way to do that, so
// this reaches the code editor's `setHiddenAreas`, the method that Monaco's
// own diff editor calls on each of its two editors to collapse unchanged
// lines (`hideUnchangedRegionsFeature.js` in monaco-editor 0.58.0). It is
// kept behind this one function, and `hiddenLines.test.ts` runs it against
// the real Monaco, so an update that renames or removes the method fails
// that test rather than the diff viewer.

type HidesLines = { setHiddenAreas(ranges: Monaco.IRange[]): void }

/**
 * Hides each range of lines, given as first and last line, and shows every
 * other line. Returns false, and hides nothing, if this Monaco has no way to
 * hide lines.
 */
export function hideLines(
  editor: Monaco.editor.ICodeEditor,
  ranges: readonly { first: number; last: number }[],
): boolean {
  const target = editor as unknown as Partial<HidesLines>
  if (typeof target.setHiddenAreas !== 'function') return false
  target.setHiddenAreas(
    ranges.map((range) => ({
      startLineNumber: range.first,
      startColumn: 1,
      endLineNumber: range.last,
      endColumn: 1,
    })),
  )
  return true
}
