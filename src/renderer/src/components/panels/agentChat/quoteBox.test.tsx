// @vitest-environment jsdom
import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { QuoteSelectionBox, type QuoteBoxHandle } from './quoteBox'
import { QUOTE_SOURCE_ATTRIBUTE } from './quoteAnchors'

// The comment box under selected words: it opens without the keyboard and the
// selection, takes what is typed, and goes without a trace while it is empty.

let root: Root
let host: HTMLElement
let log: HTMLElement
let composer: HTMLTextAreaElement
const onQuote = vi.fn((..._said: unknown[]) => true)
const boxRef = createRef<QuoteBoxHandle>()

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 40))))
const draw = (enabled = true) =>
  act(async () =>
    root.render(<QuoteSelectionBox rootRef={{ current: log }} boxRef={boxRef} enabled={enabled} onQuote={onQuote} />),
  )
const field = () => document.querySelector<HTMLTextAreaElement>('[data-quote-box] textarea')
const pointer = (type: string, target: Element, init: MouseEventInit = {}) =>
  target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, ...init }))
async function select(element: Element) {
  await act(async () => {
    pointer('pointerdown', element)
    document.getSelection()!.selectAllChildren(element)
    pointer('pointerup', element)
  })
  await settle()
}
const press = async (key: string, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...init })
  await act(async () => void (document.activeElement ?? document.body).dispatchEvent(event))
  return event
}
const type = (text: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), text)
    field()!.dispatchEvent(new Event('input', { bubbles: true }))
  })

beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  Object.assign(window, { api: { platform: 'darwin' } })
  const box = new DOMRect(40, 100, 200, 20)
  Range.prototype.getClientRects = () => [box] as unknown as DOMRectList
  Range.prototype.getBoundingClientRect = () => box
  host = document.body.appendChild(document.createElement('div'))
  host.innerHTML = `<div id="log"><div ${QUOTE_SOURCE_ATTRIBUTE}="t1"><p>Keep the cache warm.</p></div><p id="own">My own words</p></div><textarea>half a thought</textarea><div id="app"></div>`
  log = host.querySelector('#log')!
  composer = host.querySelector('textarea')!
  composer.setSelectionRange(4, 4)
  onQuote.mockClear()
  onQuote.mockReturnValue(true)
  root = createRoot(host.querySelector('#app')!)
  await draw()
})
afterEach(async () => {
  await act(async () => root.unmount())
  document.getSelection()?.removeAllRanges()
  host.remove()
  vi.unstubAllGlobals()
})

test('it opens once the selection is finished, and copying still copies the words', async () => {
  const words = log.querySelector('p')!
  await act(async () => {
    pointer('pointerdown', words)
    document.getSelection()!.selectAllChildren(words)
    document.dispatchEvent(new Event('selectionchange'))
  })
  await settle()
  expect(field(), 'not while a drag goes on').toBeNull()
  await act(async () => void pointer('pointerup', words))
  await settle()
  expect(field()).not.toBeNull()
  expect(document.activeElement).toBe(document.body)
  expect(document.getSelection()!.toString()).toBe('Keep the cache warm.')
  for (const chord of ['c', 'a']) expect((await press(chord, { metaKey: true })).defaultPrevented).toBe(false)
  expect((await press('ArrowRight', { shiftKey: true })).defaultPrevented).toBe(false)
  await act(async () => void pointer('pointerdown', words, { button: 2 }))
  expect(field(), 'a right-click is for the words').not.toBeNull()
  expect(document.getSelection()!.toString()).toBe('Keep the cache warm.')
})

test('the first character that is typed is in the box, with the keyboard after it', async () => {
  await select(log.querySelector('p')!)
  const event = await press('W')
  // It is written by the box, and not a second time by the browser.
  expect(event.defaultPrevented).toBe(true)
  expect(field()!.value).toBe('W')
  expect(document.activeElement).toBe(field())
  expect(field()!.selectionStart).toBe(1)
  await type('Why?')
  await press('Enter')
  expect(onQuote).toHaveBeenCalledOnce()
  const [quote, comment, send] = onQuote.mock.calls[0]!
  expect(quote).toMatchObject({ kind: 'cite', citation: { turnId: 't1', exact: 'Keep the cache warm.' } })
  expect([comment, send]).toEqual(['Why?', false])
  expect(field()).toBeNull()
})

test.each([
  ['a click elsewhere', () => act(async () => void pointer('pointerdown', composer))],
  ['the reader scrolling on', () => act(async () => void log.dispatchEvent(new Event('wheel', { bubbles: true })))],
  ['Escape', () => press('Escape')],
])('an empty box goes with %s and leaves no trace', async (_name, leave) => {
  await select(log.querySelector('p')!)
  await leave()
  await settle()
  expect(field()).toBeNull()
  expect(onQuote).not.toHaveBeenCalled()
  expect(composer.value).toBe('half a thought')
  expect(composer.selectionStart).toBe(4)
})

test('clicking into it and away again without a word leaves no trace either', async () => {
  await select(log.querySelector('p')!)
  await act(async () => {
    pointer('pointerdown', field()!)
    field()!.focus()
    document.getSelection()!.removeAllRanges()
    document.dispatchEvent(new Event('selectionchange'))
  })
  await settle()
  expect(field(), 'it stays though the selection ended').not.toBeNull()
  await act(async () => void pointer('pointerdown', composer))
  expect(field()).toBeNull()
  expect(onQuote).not.toHaveBeenCalled()
})

test('with a comment in it a click elsewhere keeps the quote, and so does its chat going out of view', async () => {
  for (const leave of [() => act(async () => void pointer('pointerdown', composer)), () => draw(false)]) {
    onQuote.mockClear()
    await draw()
    await select(log.querySelector('p')!)
    await press('N')
    await act(async () => void log.dispatchEvent(new Event('wheel', { bubbles: true })))
    expect(field(), 'a scroll takes no words').not.toBeNull()
    await leave()
    expect(onQuote.mock.calls.map(([, comment]) => comment)).toEqual(['N'])
    expect(field()).toBeNull()
  }
})

test('Enter in the empty box quotes without a comment', async () => {
  await select(log.querySelector('p')!)
  await press('Enter')
  expect(onQuote).toHaveBeenCalledWith(expect.objectContaining({ kind: 'cite' }), '', false)
  expect(document.getSelection()!.isCollapsed).toBe(true)
})

test('a new selection moves the empty box to it, and words of your own become a blockquote', async () => {
  await select(log.querySelector('p')!)
  await select(log.querySelector('#own')!)
  expect(document.querySelectorAll('[data-quote-box]')).toHaveLength(1)
  await press('Enter', { metaKey: false })
  expect(onQuote).toHaveBeenCalledWith({ kind: 'quote', markdown: '> My own words' }, '', false)
})

test('a quote that could not be made keeps what was written', async () => {
  onQuote.mockReturnValue(false)
  await select(log.querySelector('p')!)
  await press('N')
  await press('Enter')
  expect(field()!.value).toBe('N')
})
