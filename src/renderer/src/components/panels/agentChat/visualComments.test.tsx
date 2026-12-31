// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { collectQuotes, quoteToken, visualKey } from '../../../../../shared/chat-quotes'
import type { VisualPick } from '../../../../../shared/visual-pick'
import { createVisualCommentStore, VisualCommentsProvider, type VisualComments } from './visualCommentStore'
import { drawnVisual, useVisualComments, type PickOnVisual } from './visualComments'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const button: VisualPick = {
  selector: '#pay',
  tagName: 'button',
  text: 'Pay now',
  attributes: { id: 'pay' },
  outerHtml: '<button id="pay">Pay now</button>',
  rect: { x: 20, y: 10, width: 40, height: 20 },
}

let container: HTMLDivElement
let root: Root
let draft = ''
let store: ReturnType<typeof createVisualCommentStore>
let chat: VisualComments
const onClose = vi.fn()

beforeEach(() => {
  draft = ''
  onClose.mockReset()
  store = createVisualCommentStore()
  chat = {
    subscribe: store.subscribe,
    read: store.read,
    // As the composer does: the comment is a quote in the draft.
    comment: vi.fn((citation) => {
      draft += `${quoteToken({ ...citation, n: collectQuotes(draft).length + 1, comment: '' })} `
      store.setDraft(draft)
    }),
    edit: vi.fn(),
    send: vi.fn(() => {
      store.noteSent()
      return true
    }),
    notePicture: store.notePicture,
  }
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
  // A visual of 200 by 100, at the corner of the window.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
  // jsdom lays nothing out, so the drawing is what is under every point.
  document.elementsFromPoint = () => [...container.querySelectorAll('[data-drawing] *')].reverse()
})

afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.restoreAllMocks()
})

function Viewer({ content, pick, words }: { content: string; pick?: PickOnVisual; words?: boolean }) {
  const [visual] = useState({ content, name: 'Checkout', kind: 'drawing' as const, turnId: 'turn-3' })
  const { actions, layer } = useVisualComments(visual, onClose, pick, !words)
  return (
    <>
      {actions}
      <div>
        <div data-drawing="" dangerouslySetInnerHTML={{ __html: content }} />
        {layer}
      </div>
    </>
  )
}

function render(options: { content?: string; pick?: PickOnVisual; inChat?: boolean; words?: boolean } = {}) {
  const viewer = (
    <Viewer
      content={options.content ?? '<button>'}
      {...(options.pick ? { pick: options.pick } : {})}
      words={options.words ?? false}
    />
  )
  act(() =>
    root.render(
      options.inChat === false ? viewer : <VisualCommentsProvider value={chat}>{viewer}</VisualCommentsProvider>,
    ),
  )
}

const named = (name: string) =>
  [...container.querySelectorAll('button')].find(
    (each) => each.getAttribute('aria-label') === name || each.textContent === name,
  )
const cover = () => named('Comment on the whole of this')

async function clickAt(x: number, y: number, detail = 1) {
  await act(async () => {
    cover()!.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y, detail }))
    await Promise.resolve()
  })
}

test('outside a chat a viewer offers no comments', () => {
  render({ inChat: false })
  expect(container.querySelector('button[aria-label]')).toBeNull()
  expect(rightClick(50, 25)).toBe(false)
  expect(menuItems()).toEqual([])
})

test('the visual takes its own clicks until Comment is on', () => {
  render()
  expect(cover()).toBeUndefined()
  act(() => named('Comment')!.click())
  expect(cover()).toBeDefined()
})

test('a click names the element under it and where it was', async () => {
  const pick = vi.fn(async () => ({ pick: button, size: { width: 200, height: 100 } }))
  render({ pick })
  act(() => named('Comment')!.click())
  await clickAt(50, 25)
  expect(pick).toHaveBeenCalledWith({ x: 0.25, y: 0.25 }, { x: 50, y: 25 })
  expect(collectQuotes(draft)[0]).toMatchObject({
    turnId: 'turn-3',
    quote: 'Pay now',
    visual: { name: 'Checkout', kind: 'drawing', spot: { x: 25, y: 25 }, element: { selector: '#pay', tag: 'button' } },
  })
})

test('a comment stays on the visual as its number, which opens it again', async () => {
  render()
  act(() => named('Comment')!.click())
  await clickAt(100, 40)
  const pin = named('Edit comment 1: Checkout')!
  expect(pin.style.left).toBe('50%')
  expect(pin.style.top).toBe('40%')
  act(() => pin.click())
  expect(chat.edit).toHaveBeenCalledWith(collectQuotes(draft)[0]!.token, pin)
})

test('from the keyboard the comment is on the whole, with no pin', async () => {
  render()
  act(() => named('Comment')!.click())
  await clickAt(0, 0, 0)
  expect(collectQuotes(draft)[0]?.visual?.spot).toBeUndefined()
  expect(named('Send comment')).toBeDefined()
})

test('comments on another visual of the chat are not shown here', async () => {
  render({ content: 'one' })
  act(() => named('Comment')!.click())
  await clickAt(10, 10)
  expect(named('Send comment')).toBeDefined()
  act(() => root.unmount())
  root = createRoot(container)
  render({ content: 'two' })
  expect(named('Send comment')).toBeUndefined()
})

test('sending closes the viewer, wherever it was sent from', async () => {
  render()
  act(() => named('Comment')!.click())
  await clickAt(10, 10)
  await clickAt(90, 90)
  expect(onClose).not.toHaveBeenCalled()
  act(() => named('Send 2 comments')!.click())
  expect(chat.send).toHaveBeenCalledOnce()
  expect(onClose).toHaveBeenCalledOnce()
})

test('Escape turns commenting off and leaves the viewer open', () => {
  render()
  act(() => named('Comment')!.click())
  const escape = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  act(() => void document.body.dispatchEvent(escape))
  expect(escape.defaultPrevented).toBe(true)
  expect(cover()).toBeUndefined()
})

test('a double click makes one comment, and so does a second click before the first is answered', async () => {
  let answer: (found: null) => void = () => undefined
  render({ pick: () => new Promise<null>((resolve) => (answer = resolve)) })
  act(() => named('Comment')!.click())
  await clickAt(10, 10)
  await clickAt(10, 10, 2)
  await clickAt(60, 60)
  await act(async () => answer(null))
  expect(collectQuotes(draft)).toHaveLength(1)
  // Answered before the second press, which closed the editor: it opens again.
  await clickAt(10, 10, 2)
  expect(chat.edit).toHaveBeenCalledOnce()
  expect(collectQuotes(draft)).toHaveLength(1)
  await clickAt(60, 60)
  await act(async () => answer(null))
  expect(collectQuotes(draft)).toHaveLength(2)
})

test('the visual that a comment is on is found where the transcript draws it', () => {
  const picture = 'data:image/png;base64,AAAA'
  container.innerHTML = `<button data-visual-source="${visualKey('<b>one</b>')}"></button><img data-chat-picture="a" src="${picture}">`
  expect(drawnVisual(container, visualKey('<b>one</b>'))).toBe(container.querySelector('button'))
  expect(drawnVisual(container, visualKey(picture))).toBe(container.querySelector('img'))
  expect(drawnVisual(container, visualKey('gone'))).toBeNull()
})

function rightClick(x: number, y: number, on: string | Element = '[data-drawing] > *', init: MouseEventInit = {}) {
  const event = new MouseEvent('contextmenu', {
    bubbles: true,
    cancelable: true,
    clientX: x,
    clientY: y,
    button: 2,
    ...init,
  })
  const target = typeof on === 'string' ? container.querySelector(on)! : on
  act(() => void target.dispatchEvent(event))
  return event.defaultPrevented
}
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [role="menuitem"]')]
const choose = (label: string) =>
  act(async () => {
    menuItems()
      .find((each) => each.textContent === label)!
      .click()
    await Promise.resolve()
  })

test('a right-click comments on the part that was under it, and does not leave Comment on', async () => {
  const pick = vi.fn(async () => ({ pick: button, size: { width: 200, height: 100 } }))
  render({ pick })
  expect(rightClick(50, 25)).toBe(true)
  // Asked at the right-click, and not where or when the item is chosen.
  expect(pick).toHaveBeenCalledExactlyOnceWith({ x: 0.25, y: 0.25 }, { x: 50, y: 25 })
  expect(menuItems().map((each) => each.textContent)).toEqual(['Leave a comment'])
  expect(draft).toBe('')
  await choose('Leave a comment')
  expect(pick).toHaveBeenCalledOnce()
  expect(collectQuotes(draft)[0]).toMatchObject({
    quote: 'Pay now',
    visual: { spot: { x: 25, y: 25 }, element: { selector: '#pay' } },
  })
  expect(chat.comment).toHaveBeenCalledWith(expect.anything(), { left: 50, right: 50, top: 5, bottom: 25 })
  expect(named('Edit comment 1: Pay now')).toBeDefined()
  expect(cover()).toBeUndefined()
})

test('with Comment on a right-click opens the same menu, and Escape closes the menu first', async () => {
  render()
  act(() => named('Comment')!.click())
  rightClick(100, 40, cover()!)
  expect(menuItems().map((each) => each.textContent)).toEqual(['Leave a comment'])
  const escape = () => new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  act(() => void document.body.dispatchEvent(escape()))
  expect(menuItems()).toEqual([])
  expect(cover()).toBeDefined()
  rightClick(100, 40, cover()!)
  await choose('Leave a comment')
  expect(collectQuotes(draft)[0]?.visual?.spot).toEqual({ x: 50, y: 40 })
})

test('after a right-click in a frame, closing the menu gives the keyboard to the dialog, which hears the next Escape', () => {
  const dialog = document.createElement('div')
  dialog.setAttribute('role', 'dialog')
  dialog.tabIndex = -1
  container.replaceWith(dialog)
  dialog.append(container)
  let inFrame: ReturnType<typeof useVisualComments>['onRightClick']
  function Framed() {
    const comments = useVisualComments({ content: '<p>', name: 'Checkout', kind: 'drawing', turnId: null }, onClose)
    inFrame = comments.onRightClick
    return (
      <div>
        <iframe title="Checkout" />
        {comments.layer}
      </div>
    )
  }
  act(() =>
    root.render(
      <VisualCommentsProvider value={chat}>
        <Framed />
      </VisualCommentsProvider>,
    ),
  )
  // The press leaves the keyboard in the frame, whose keys never reach this page.
  container.querySelector('iframe')!.focus()
  expect(document.activeElement?.tagName).toBe('IFRAME')
  act(() => inFrame!({ x: 50, y: 25 }))
  expect(menuItems()).toHaveLength(1)
  act(
    () =>
      void document.activeElement!.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      ),
  )
  expect(menuItems()).toEqual([])
  expect(document.activeElement).toBe(dialog)
  dialog.replaceWith(container)
})

test('what a right-click could copy is in the menu, and one that was answered already is left alone', async () => {
  render({ content: '<p>Read <a href="https://example.com/a">the source</a></p>' })
  rightClick(10, 10, 'a')
  expect(menuItems().map((each) => each.textContent)).toEqual(['Leave a comment', 'Copy link'])
  act(() => void document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })))

  document.getSelection()!.selectAllChildren(container.querySelector('p')!)
  rightClick(10, 10, 'p')
  expect(menuItems().map((each) => each.textContent)).toEqual(['Leave a comment', 'Copy link', 'Copy'])
  act(() => void document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })))
  document.getSelection()!.removeAllRanges()

  container.querySelector('p')!.addEventListener('contextmenu', (event) => event.preventDefault())
  rightClick(10, 10, 'a')
  expect(menuItems()).toEqual([])
})

test('a picture can be copied from the menu, and one that only the window can copy keeps its menu', () => {
  render({ content: '<img src="data:image/png;base64,AAAA">' })
  rightClick(10, 10)
  expect(menuItems().map((each) => each.textContent)).toEqual(['Leave a comment', 'Copy image'])
  act(() => root.unmount())
  root = createRoot(container)
  render({ content: '<img src="https://example.com/a.png">' })
  expect(rightClick(10, 10)).toBe(false)
  expect(menuItems()).toEqual([])
})

test('from the keyboard, on the viewer around the visual, the comment is on the whole', async () => {
  render()
  // A pointer beside the visual is not on it.
  expect(rightClick(300, 300, container)).toBe(false)
  expect(rightClick(0, 0, container, { button: 0 })).toBe(true)
  await choose('Leave a comment')
  expect(collectQuotes(draft)[0]?.visual?.spot).toBeUndefined()
})

async function doubleClick(on: string, x = 50, y = 25) {
  const event = new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: x, clientY: y, detail: 2 })
  await act(async () => {
    container.querySelector(on)!.dispatchEvent(event)
    await Promise.resolve()
  })
  return event.defaultPrevented
}

test('a double-click starts a comment on the part under it, without Comment on, and an empty one goes', async () => {
  const pick = vi.fn(async () => ({ pick: button, size: { width: 200, height: 100 } }))
  render({ pick, content: '<p>Pay now</p>' })
  document.getSelection()!.selectAllChildren(container.querySelector('p')!)
  expect(await doubleClick('p')).toBe(true)
  expect(pick).toHaveBeenCalledExactlyOnceWith({ x: 0.25, y: 0.25 }, { x: 50, y: 25 })
  expect(collectQuotes(draft)).toHaveLength(1)
  expect(collectQuotes(draft)[0]).toMatchObject({
    quote: 'Pay now',
    visual: { spot: { x: 25, y: 25 }, element: { selector: '#pay' } },
  })
  expect(chat.comment).toHaveBeenCalledWith(
    expect.anything(),
    { left: 50, right: 50, top: 5, bottom: 25 },
    { emptyGoes: true },
  )
  expect(cover()).toBeUndefined()
  expect(menuItems()).toEqual([])
  expect(document.getSelection()!.isCollapsed, 'the word under it is not left selected').toBe(true)
})

test('a double-click is a word’s in a document, and a link’s, a pin’s and the comment layer’s own', async () => {
  render({ words: true, content: '<p>Pay now</p>' })
  expect(await doubleClick('p')).toBe(false)
  render({ content: '<p><a href="https://example.com">the source</a></p>' })
  expect(await doubleClick('a')).toBe(false)
  act(() => named('Comment')!.click())
  await clickAt(100, 40)
  expect(await doubleClick('[data-visual-pin]')).toBe(false)
  expect(await doubleClick('[aria-label="Comment on the whole of this"]')).toBe(false)
  expect(collectQuotes(draft)).toHaveLength(1)
  render({ inChat: false, content: '<p>Pay now</p>' })
  expect(await doubleClick('p')).toBe(false)
})
