import { JSDOM } from 'jsdom'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'
import type { EditorView } from '@codemirror/view'

// What the message box does with a key of its own: a quote or a bracket over
// selected words, Tab in a list, and the direction each line runs in.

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
  const { composerLineDirection } = await import('./composerLineDirection')
  const { wrapSelection } = await import('./composerWrapSelection')
  const anchor = text.indexOf('|')
  const doc = text.replaceAll('|', '')
  const head = text.lastIndexOf('|') === anchor ? anchor : text.lastIndexOf('|') - 1
  const view = new View({
    parent: dom.window.document.body,
    state: EditorState.create({
      doc,
      selection: { anchor, head },
      extensions: [markdown({ base: markdownLanguage }), composerLineDirection, wrapSelection],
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

test('Tab puts a list item under the one above, and Shift+Tab takes it back out', async () => {
  const { nestListItem, liftListItem } = await import('./composerListIndent')
  const cases: [string, string][] = [
    ['- a\n- b|\n- c', '- a\n  - b|\n- c'],
    ['1. a\n2. b|\n3. c', '1. a\n   1. b|\n2. c'],
    ['1. a\n   1. b\n2. c|', '1. a\n   1. b\n   2. c|'],
    ['- a\n- b|\n  - under b\n- c', '- a\n  - b|\n    - under b\n- c'],
    ['- a\n- |b\n- c|\n- d', '- a\n  - |b\n  - c|\n- d'],
    // A list that is not the moved item's keeps the number it opens on.
    ['- a\n- b|\n- c\n  3. foo', '- a\n  - b|\n- c\n  3. foo'],
  ]
  for (const [before, after] of cases) {
    const { view } = await field(before)
    expect(nestListItem(view), before).toBe(true)
    expect(shown(view)).toBe(after)
    expect(liftListItem(view)).toBe(true)
    expect(shown(view)).toBe(before)
  }
  // Every item numbered alike is a style, kept.
  const alike = await field('1. a\n1. b\n1. c|\n1. d')
  nestListItem(alike.view)
  expect(shown(alike.view)).toBe('1. a\n1. b\n   1. c|\n1. d')
  const middle = await field('1. a\n1. b|\n1. c')
  nestListItem(middle.view)
  expect(shown(middle.view)).toBe('1. a\n   1. b|\n1. c')
  const under = await field('- a\n- b|\n  5. x\n  6. y')
  nestListItem(under.view)
  expect(shown(under.view)).toBe('- a\n  - b|\n    5. x\n    6. y')
})

test('Tab does nothing to the first item, and is not taken where there is no level or no list', async () => {
  const { nestListItem, liftListItem } = await import('./composerListIndent')
  const first = await field('- a|\n- b')
  expect(nestListItem(first.view)).toBe(true)
  expect(shown(first.view)).toBe('- a|\n- b')
  expect(liftListItem(first.view)).toBe(false)
  const under = await field('- a\n  - b|')
  expect(nestListItem(under.view)).toBe(true)
  expect(shown(under.view)).toBe('- a\n  - b|')
  for (const text of ['plain words|', '- a\n\nafter the list|', '```\n- a\n- b|\n```', '|']) {
    const { view } = await field(text)
    expect(nestListItem(view), text).toBe(false)
    expect(liftListItem(view), text).toBe(false)
  }
})

test('each line runs the way its own words do, and code from the left', async () => {
  const { view } = await field('שלום עולם\nhello\n```\nקוד\n```|')
  expect([...view.dom.querySelectorAll('.cm-line')].map((line) => line.getAttribute('dir'))).toEqual([
    'auto',
    'auto',
    'ltr',
    'ltr',
    'ltr',
  ])
})
