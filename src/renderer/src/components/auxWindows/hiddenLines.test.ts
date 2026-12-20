// @vitest-environment jsdom
import { expect, it } from 'vitest'

import { hideLines } from './hiddenLines'

// The real Monaco, not a stand-in: this test exists to fail when an update to
// Monaco takes away the method that `hideLines` reaches for.
it('hides and shows lines in a real Monaco code editor', async () => {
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
  const monaco = await import('../../../../../node_modules/monaco-editor/esm/vs/editor/editor.api.js')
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
