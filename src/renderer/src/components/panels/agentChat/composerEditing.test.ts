import { JSDOM } from 'jsdom'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { EditorView } from '@codemirror/view'

// What the message box does with a key of its own: a quote or a bracket over
// selected words.

let dom: JSDOM
beforeAll(() => {
  dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost', pretendToBeVisual: true })
  vi.stubGlobal('window', dom.window)
  vi.stubGlobal('document', dom.window.document)
  vi.stubGlobal('navigator', dom.window.navigator)
  vi.stubGlobal('MutationObserver', dom.window.MutationObserver)
  vi.stubGlobal('requestAnimationFrame', dom.window.requestAnimationFrame.bind(dom.window))
  vi.stubGlobal('getComputedStyle', dom.window.getComputedStyle.bind(dom.window))
})
afterAll(() => {
  vi.unstubAllGlobals()
  dom.window.close()
})

/** A field holding `text`, whose selection runs between its two `|`, or sits at its one. */
async function field(text: string) {
  const { EditorState } = await import('@codemirror/state')
  const { EditorView: View } = await import('@codemirror/view')
  const { markdown, markdownLanguage } = await import('@codemirror/lang-markdown')
  const { wrapSelection } = await import('./composerWrapSelection')
  const anchor = text.indexOf('|')
  const doc = text.replaceAll('|', '')
  const head = text.lastIndexOf('|') === anchor ? anchor : text.lastIndexOf('|') - 1
  const view = new View({
    parent: dom.window.document.body,
    state: EditorState.create({
      doc,
      selection: { anchor, head },
      extensions: [markdown({ base: markdownLanguage }), wrapSelection],
    }),
  })
  const type = (char: string) => {
    const { from, to } = view.state.selection.main
    const taken = view.state
      .facet(View.inputHandler)
      .some((handler) => handler(view, from, to, char, () => view.state.update({})))
    if (!taken) view.dispatch(view.state.replaceSelection(char))
  }
  return { view, type }
}

const shown = (view: EditorView) => {
  const { from, to } = view.state.selection.main
  const doc = view.state.doc.toString()
  return from === to
    ? `${doc.slice(0, from)}|${doc.slice(from)}`
    : `${doc.slice(0, from)}|${doc.slice(from, to)}|${doc.slice(to)}`
}

test('a quote, a bracket or a mark typed over selected words goes around them', async () => {
  for (const [open, close] of ['``', '""', "''", '()', '[]', '{}', '**', '__', '~~']) {
    const { view, type } = await field('run |npm test| now')
    type(open)
    expect(shown(view)).toBe(`run ${open}|npm test|${close} now`)
  }
  const { view, type } = await field('|bold|')
  type('*')
  type('*')
  expect(shown(view)).toBe('**|bold|**')
})

test('any other character replaces the selection, and with nothing selected nothing is closed', async () => {
  const over = await field('run |npm test| now')
  over.type('x')
  expect(shown(over.view)).toBe('run x| now')
  const alone = await field('it|')
  alone.type("'")
  expect(shown(alone.view)).toBe("it'|")
})

test('text that an input method is composing is left to it', async () => {
  const { view, type } = await field('|words|')
  Object.defineProperty(view, 'composing', { value: true })
  type('"')
  expect(shown(view)).toBe('"|')
})
