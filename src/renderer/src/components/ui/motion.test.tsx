import React, { act, useRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { JSDOM } from 'jsdom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { isTopmostContainedOverlay } from './containedOverlay'
import { ContextMenu, MenuItem } from './ContextMenu'
import { CursorErrorPopover } from './CursorErrorPopover'
import { LEAVING_ATTR, useListMotion } from './motion'
import { Modal } from './Modal'
import { SettingCard } from './SettingRow'
import { TerminalPopover } from './TerminalPopover'

// A test's DOM cannot animate, so surfaces are simply gone there. These give it
// an `animate` of its own to see what a window does as one closes.

let dom: JSDOM
let root: Root
let reduced = false
const finishers: Array<() => void> = []
const animate = vi.fn(function (this: Element) {
  const animation = { onfinish: null as null | (() => void), cancel() {} }
  finishers.push(() => animation.onfinish?.())
  return animation
})

beforeEach(() => {
  dom = new JSDOM('<!doctype html><body><button id="opener">Open</button><div id="host"></div></body>', {
    pretendToBeVisual: true,
  })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  for (const name of ['window', 'document', 'HTMLElement', 'Element', 'Node', 'DOMRect']) {
    anyGlobal[name] = name === 'window' ? dom.window : (dom.window as unknown as Record<string, unknown>)[name]
  }
  anyGlobal.cancelAnimationFrame = dom.window.cancelAnimationFrame
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  reduced = false
  finishers.length = 0
  animate.mockClear()
  dom.window.matchMedia = (() => ({ matches: reduced })) as never
  dom.window.Element.prototype.animate = animate as never
  root = createRoot(dom.window.document.getElementById('host')!)
})

afterEach(() => {
  act(() => root.unmount())
  dom.window.close()
})

const leaving = (): HTMLElement | null => dom.window.document.querySelector(`[${LEAVING_ATTR}]`)
const settle = (): Promise<void> => act(async () => {})

function openMenu(): void {
  dom.window.document.getElementById('opener')!.focus()
  act(() =>
    root.render(
      <ContextMenu x={10} y={10} ariaLabel="Row" onClose={() => {}}>
        <MenuItem onClick={() => {}}>Rename</MenuItem>
      </ContextMenu>,
    ),
  )
}

test('a menu its host stops drawing is gone at once, and leaves a picture that cannot be found or pressed', async () => {
  openMenu()
  act(() => root.render(null))
  expect(dom.window.document.querySelector('[role="menu"]')).toBeNull()
  expect(dom.window.document.activeElement?.id).toBe('opener')
  await settle()
  const picture = leaving()!
  expect(picture.textContent).toBe('Rename')
  expect(picture.hasAttribute('inert')).toBe(true)
  expect(picture.getAttribute('aria-hidden')).toBe('true')
  expect(dom.window.document.querySelector('[role^="menu"]')).toBeNull()
  finishers.forEach((finish) => finish())
  expect(leaving()).toBeNull()
})

test('nothing lingers for a person who asked for less motion', async () => {
  reduced = true
  openMenu()
  act(() => root.render(null))
  await settle()
  expect(leaving()).toBeNull()
  expect(animate).not.toHaveBeenCalled()
})

test('a dialog that is told to close leaves the same way, and no longer counts as a question', async () => {
  const dialog = (open: boolean): React.JSX.Element => (
    <Modal open={open} asks label="Delete it?" onClose={() => {}}>
      Delete it?
    </Modal>
  )
  act(() => root.render(dialog(true)))
  act(() => root.render(dialog(false)))
  await settle()
  expect(leaving()?.textContent).toContain('Delete it?')
  expect(dom.window.document.querySelector('[role="dialog"], [data-question-dialog]')).toBeNull()
})

test('a dialog that has left a panel does not count as the overlay above its drawer', async () => {
  const panel = (asking: boolean): React.JSX.Element => (
    <div data-overlay-scope="">
      <div data-contained-overlay="drawer">Drawer</div>
      <Modal open={asking} contained label="Delete it?" onClose={() => {}}>
        Delete it?
      </Modal>
    </div>
  )
  act(() => root.render(panel(true)))
  const drawer = dom.window.document.querySelector('[data-contained-overlay="drawer"]')!
  expect(isTopmostContainedOverlay(drawer)).toBe(false)
  act(() => root.render(panel(false)))
  await settle()
  expect(leaving()?.textContent).toContain('Delete it?')
  expect(isTopmostContainedOverlay(drawer)).toBe(true)
})

function List({ ids }: { ids: string[] }): React.JSX.Element {
  const ref = useRef<HTMLUListElement>(null)
  useListMotion(ref, ids)
  return (
    <ul ref={ref}>
      {ids.map((id) => (
        <li key={id}>{id}</li>
      ))}
    </ul>
  )
}

test('a list fades the row that left and does nothing on a render that changes no row', () => {
  act(() => root.render(<List ids={['a', 'b']} />))
  act(() => root.render(<List ids={['a', 'b']} />))
  expect(animate).not.toHaveBeenCalled()
  act(() => root.render(<List ids={['b']} />))
  expect(leaving()?.textContent).toBe('a')
  finishers.forEach((finish) => finish())
  act(() => root.render(<List ids={['b', 'c']} />))
  expect(leaving()).toBeNull()
  expect(animate.mock.contexts.at(-1)).toHaveProperty('textContent', 'c')
})

test('a render that changes no row reads no place', () => {
  const reads = vi.spyOn(dom.window.HTMLElement.prototype, 'offsetTop', 'get')
  act(() => root.render(<List ids={['a', 'b']} />))
  expect(reads).toHaveBeenCalled()
  reads.mockClear()
  act(() => root.render(<List ids={['a', 'b']} />))
  expect(reads).not.toHaveBeenCalled()
})

test('a row slides from where it stood after the list was last resized', () => {
  let resized = (): void => {}
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.ResizeObserver = class {
    constructor(callback: () => void) {
      resized = callback
    }
    observe(): void {}
    disconnect(): void {}
  }
  try {
    let height = 10
    vi.spyOn(dom.window.HTMLElement.prototype, 'offsetTop', 'get').mockImplementation(function (this: HTMLElement) {
      return this.parentElement ? Array.from(this.parentElement.children).indexOf(this) * height : 0
    })
    act(() => root.render(<List ids={['a', 'b']} />))
    height = 30
    resized()
    act(() => root.render(<List ids={['b']} />))
    expect(animate).toHaveBeenCalledWith([{ transform: 'translateY(30px)' }, { transform: 'none' }], expect.anything())
  } finally {
    delete anyGlobal.ResizeObserver
  }
})

test('the rows of a list card move, past a fragment and a missing row, and those of a card of settings do not', () => {
  const card = (as: 'ul' | 'div', ids: string[]): React.JSX.Element => {
    const Row = as === 'ul' ? 'li' : 'div'
    return (
      <SettingCard as={as}>
        <Row key="first">first</Row>
        <>
          {ids.map((id) => (
            <Row key={id}>{id}</Row>
          ))}
        </>
        {null}
      </SettingCard>
    )
  }
  act(() => root.render(card('ul', ['a', 'b'])))
  act(() => root.render(card('ul', ['b'])))
  expect(leaving()?.textContent).toBe('a')
  finishers.forEach((finish) => finish())
  act(() => root.render(null))
  finishers.forEach((finish) => finish())
  animate.mockClear()
  act(() => root.render(card('div', ['a', 'b'])))
  act(() => root.render(card('div', ['b'])))
  expect(animate).not.toHaveBeenCalled()
})

test('a long list, or a person who asked for less motion, gets no motion', () => {
  const many = Array.from({ length: 80 }, (_, index) => `row-${index}`)
  act(() => root.render(<List ids={many} />))
  act(() => root.render(<List ids={many.slice(1)} />))
  expect(animate).not.toHaveBeenCalled()
  act(() => root.render(null))
  reduced = true
  act(() => root.render(<List ids={['a', 'b']} />))
  act(() => root.render(<List ids={['b']} />))
  expect(animate).not.toHaveBeenCalled()
  expect(leaving()).toBeNull()
})

test('the small terminal and the error box beside the pointer leave the same way', async () => {
  const opener = dom.window.document.getElementById('opener')!
  const surfaces = [
    <TerminalPopover key="terminal" anchor={opener} done={false} onClose={() => {}}>
      output
    </TerminalPopover>,
    <CursorErrorPopover key="error" message="No such file" anchor={{ x: 40, y: 40 }} onDismiss={() => {}} />,
  ]
  for (const [index, text] of ['output', 'No such file'].entries()) {
    act(() => root.render(surfaces[index]))
    act(() => root.render(null))
    await settle()
    expect(leaving()?.textContent).toContain(text)
    finishers.forEach((finish) => finish())
    expect(leaving()).toBeNull()
  }
})
