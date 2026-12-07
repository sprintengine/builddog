// @vitest-environment jsdom
// A components panel's Dialog: the app's modal over the panel, closed by the
// person at once and kept closed until the panel has handled it, with focus
// handed back once to what opened it.

import { act } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import { cb, click, draw, key, n, settle, type Drawn } from './componentsTestKit'

let drawn: Drawn | null = null
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  drawn?.unmount()
  drawn = null
  document.body.innerHTML = ''
})

const dialog = (props: Record<string, unknown>, body: unknown[] = [n('Text', {}, ['The branch is deleted too.'])]) =>
  n('Dialog', { title: 'Delete this task?', onClose: cb('close'), ...props }, body)

const shown = () => document.body.querySelector<HTMLElement>('[role="dialog"]')
const buttonNamed = (name: string) =>
  Array.from(shown()?.querySelectorAll('button') ?? []).find((button) => button.textContent === name)!

const frame = () => act(async () => new Promise((done) => requestAnimationFrame(() => done(undefined))))

test('a closed Dialog draws nothing; an open one is the app’s modal with its title, body and two actions', async () => {
  drawn = draw(n('Stack', {}, [dialog({ open: false, $edit: 0 })]))
  expect(shown()).toBeNull()
  drawn.draw(
    n('Stack', {}, [
      dialog({
        open: true,
        $edit: 0,
        confirmLabel: 'Delete',
        confirmTone: 'danger',
        onConfirm: cb('confirm'),
        cancelLabel: 'Keep it',
      }),
    ]),
  )
  await settle()
  const surface = shown()!
  expect(surface.getAttribute('aria-modal')).toBe('true')
  expect(document.getElementById(surface.getAttribute('aria-labelledby')!)?.textContent).toBe('Delete this task?')
  expect(surface.textContent).toContain('The branch is deleted too.')
  // The confirm button takes focus, so Enter answers the question.
  expect(document.activeElement).toBe(buttonNamed('Delete'))
  click(buttonNamed('Delete'))
  expect(drawn.sent).toEqual([{ callback: 'confirm', args: [] }])
  expect(drawn.grants).toBe(0)
})

test('Escape closes it at once, numbered; an echo keeps it closed, and focus goes back to the opener once', async () => {
  drawn = draw(n('Stack', {}, [n('Button', { onPress: cb('open') }, ['Delete…']), dialog({ open: false, $edit: 0 })]))
  const opener = drawn.host.querySelector('button')!
  opener.focus()
  drawn.draw(n('Stack', {}, [n('Button', { onPress: cb('open') }, ['Delete…']), dialog({ open: true, $edit: 0 })]))
  await frame()
  expect(shown()).not.toBeNull()
  expect(shown()!.contains(document.activeElement)).toBe(true)
  key(document.body, 'Escape')
  expect(shown()).toBeNull()
  expect(drawn.sent).toEqual([{ callback: 'close', args: [], edit: 1 }])
  expect(document.activeElement).toBe(opener)
  // A render that has not handled the close leaves it closed.
  drawn.draw(n('Stack', {}, [n('Button', { onPress: cb('open') }, ['Delete…']), dialog({ open: true, $edit: 0 })]))
  expect(shown()).toBeNull()
  // One that has is the panel's word, so the panel can open it again.
  drawn.draw(n('Stack', {}, [n('Button', { onPress: cb('open') }, ['Delete…']), dialog({ open: true, $edit: 1 })]))
  expect(shown()).not.toBeNull()
})

test('the cancel button and the close button close it; with no onClose the person cannot', async () => {
  drawn = draw(dialog({ open: true, $edit: 0, cancelLabel: 'Keep it' }))
  click(buttonNamed('Keep it'))
  expect(drawn.sent).toEqual([{ callback: 'close', args: [], edit: 1 }])
  drawn.unmount()
  drawn = draw(dialog({ open: true, onClose: undefined, cancelLabel: 'Keep it' }))
  expect(shown()!.querySelectorAll('button')).toHaveLength(0)
  key(document.body, 'Escape')
  expect(shown()).not.toBeNull()
  expect(drawn.sent).toEqual([])
})

test('with the panel’s overlay layer it is drawn there, bounded by the panel, and inert with the view', () => {
  const layer = document.createElement('div')
  document.body.appendChild(layer)
  drawn = draw(dialog({ open: true, $edit: 0, confirmLabel: 'Delete', onConfirm: cb('confirm') }), {
    overlayRoot: layer,
  })
  const surface = layer.querySelector('[role="dialog"]')!
  expect(surface).not.toBeNull()
  expect(surface.parentElement?.closest('.absolute')).not.toBeNull()
  drawn.draw(dialog({ open: true, $edit: 0, confirmLabel: 'Delete', onConfirm: cb('confirm') }), { inert: true })
  expect(layer.querySelector('[inert]')).not.toBeNull()
  expect(buttonNamed('Delete').disabled).toBe(true)
})

const drawer = (props: Record<string, unknown>, body: unknown[] = [n('Text', {}, ['Opened by the nightly run.'])]) =>
  n(
    'Drawer',
    {
      title: 'Fix the flaky upload test that fails on the second retry when the cache is cold',
      onClose: cb('close'),
      ...props,
    },
    body,
  )

// jsdom has no matchMedia: under reduced motion the drawer closes without its slide.
const reduceMotion = () =>
  vi.stubGlobal(
    'matchMedia',
    (query: string) => ({ matches: query.includes('reduce'), media: query }) as unknown as MediaQueryList,
  )

test('a Drawer is the app’s drawer, its title wrapping whole, its body under it', async () => {
  drawn = draw(drawer({ open: true, $edit: 0 }))
  await frame()
  const surface = shown()!
  const title = document.getElementById(surface.getAttribute('aria-labelledby')!)!
  expect(title.tagName).toBe('H2')
  expect(title.textContent).toBe('Fix the flaky upload test that fails on the second retry when the cache is cold')
  // A wrapping title is the words themselves, never a truncated one-line label.
  expect(title.className).toContain('overflow-wrap')
  expect(title.className).not.toContain('truncate')
  expect(surface.textContent).toContain('Opened by the nightly run.')
})

test('Escape closes it at once, numbered, and focus goes back to the opener once the slide ends', async () => {
  reduceMotion()
  const opener = (open: boolean, edit: number) =>
    n('Stack', {}, [n('Button', { onPress: cb('open') }, ['Details']), drawer({ open, $edit: edit })])
  drawn = draw(opener(false, 0))
  const button = drawn.host.querySelector('button')!
  button.focus()
  drawn.draw(opener(true, 0))
  // Two frames to land open, and one more to take focus.
  await frame()
  await frame()
  await frame()
  expect(shown()!.contains(document.activeElement)).toBe(true)
  key(document.body, 'Escape')
  await settle()
  expect(drawn.sent).toEqual([{ callback: 'close', args: [], edit: 1 }])
  expect(shown()).toBeNull()
  expect(document.activeElement).toBe(button)
  // An echo that has not handled the close leaves it closed.
  drawn.draw(opener(true, 0))
  await settle()
  expect(shown()).toBeNull()
})

test('in the panel’s overlay layer it covers the panel alone and leaves the window’s scroll alone', async () => {
  const layer = document.createElement('div')
  document.body.appendChild(layer)
  drawn = draw(drawer({ open: true, $edit: 0 }), { overlayRoot: layer })
  await frame()
  const surface = layer.querySelector('[role="dialog"]')!
  expect(surface.parentElement?.closest('.absolute.inset-0')).not.toBeNull()
  expect(document.body.style.overflow).toBe('')
})
