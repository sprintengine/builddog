// @vitest-environment jsdom
import { expect, it } from 'vitest'

import { hideLines } from './hiddenLines'
import { blocksFromLineChanges, unchangedFolds, unchangedLineAnchors, type LineMeasure } from './ribbonDiffModel'

// The real Monaco, not a stand-in: these tests exist to fail when an update to
// Monaco takes away the method that `hideLines` reaches for, or changes where
// it says a hidden line is.
async function realMonaco() {
  window.matchMedia ??= ((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  })) as typeof window.matchMedia
  return import('../../../../../node_modules/monaco-editor/esm/vs/editor/editor.api.js')
}

it('hides and shows lines in a real Monaco code editor', async () => {
  const monaco = await realMonaco()
  const model = monaco.editor.createModel(Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join('\n'))
  const editor = monaco.editor.create(document.createElement('div'), { model })
  let changes = 0
  editor.onDidChangeHiddenAreas(() => (changes += 1))
  const lineTop = (line: number) => editor.getTopForLineNumber(line)
  const before = lineTop(12) - lineTop(4)

  expect(hideLines(editor, [{ first: 5, last: 10 }])).toBe(true)
  expect(changes).toBe(1)
  expect(lineTop(12) - lineTop(4)).toBeLessThan(before)

  expect(hideLines(editor, [])).toBe(true)
  expect(changes).toBe(2)
  expect(lineTop(12) - lineTop(4)).toBe(before)

  editor.dispose()
  model.dispose()
}, 20_000)

it('anchors a folded diff by the first line of each fold, exactly as by every line in it', async () => {
  const monaco = await realMonaco()
  const count = 3000
  const editorOf = (lines: number) => {
    const text = Array.from({ length: lines }, (_, i) => `line ${i + 1}`).join('\n')
    return monaco.editor.create(document.createElement('div'), { model: monaco.editor.createModel(text) })
  }
  const original = editorOf(count)
  const modified = editorOf(count + 2)
  // One line changed into three, with a fold above it that starts the file and one below that ends it.
  const blocks = blocksFromLineChanges([
    {
      originalStartLineNumber: 1000,
      originalEndLineNumber: 1000,
      modifiedStartLineNumber: 1000,
      modifiedEndLineNumber: 1002,
    },
  ])
  const folds = unchangedFolds(blocks, count)
  expect(folds).toHaveLength(2)
  hideLines(
    original,
    folds.map((fold) => ({ first: fold.original.start, last: fold.original.end - 1 })),
  )
  hideLines(
    modified,
    folds.map((fold) => ({ first: fold.modified.start, last: fold.modified.end - 1 })),
  )
  let asked = 0
  const measure = (editor: typeof original): LineMeasure => ({
    top: (line) => {
      asked += 1
      return editor.getTopForLineNumber(line)
    },
    bottom: (line) => editor.getBottomForLineNumber(line),
  })
  const anchors = (shown = folds) => unchangedLineAnchors(blocks, count, measure(original), measure(modified), shown)
  const levels = (list: ReturnType<typeof anchors>) => [...new Set(list.map((at) => `${at.original}:${at.modified}`))]
  const everyLine = levels(anchors([]))
  asked = 0
  expect(levels(anchors())).toEqual(everyLine)
  // Three lines of context on each side of the change, and one line for each fold.
  expect(asked).toBe(2 * 8)
  for (const editor of [original, modified]) {
    editor.getModel()?.dispose()
    editor.dispose()
  }
}, 20_000)
