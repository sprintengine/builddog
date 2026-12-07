// @vitest-environment jsdom
// A components panel's Dialog: the app's modal over the panel, closed by the
// person at once and kept closed until the panel has handled it, with focus
// handed back once to what opened it.

import { act } from 'react'
import { afterEach, expect, test } from 'vitest'

import { cb, click, draw, key, n, settle, type Drawn } from './componentsTestKit'

let drawn: Drawn | null = null
afterEach(() => {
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
