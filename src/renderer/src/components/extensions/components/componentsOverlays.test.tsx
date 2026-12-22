// @vitest-environment jsdom
// A surface panel's Dialog: the app's modal over the panel, closed by the
// person at once and kept closed until the panel has handled it, with focus
// handed back once to what opened it.

import { act } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import { MODAL_SURFACE_SELECTOR } from '../../ui/Modal'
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

test('the cancel button and the close button close it', async () => {
  drawn = draw(dialog({ open: true, $edit: 0, cancelLabel: 'Keep it' }))
  click(buttonNamed('Keep it'))
  expect(drawn.sent).toEqual([{ callback: 'close', args: [], edit: 1 }])
})

test('a panel cannot make a dialog that the person cannot leave: one with no onClose is not drawn', () => {
  drawn = draw(dialog({ open: true, onClose: undefined }))
  expect(shown()).toBeNull()
  expect(document.body.textContent).not.toContain('The branch is deleted too.')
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

/**
 * A panel's host as SurfacePanelView lays it out: the panel's content with a
 * control in it, and the overlay layer beside the content.
 */
function panelHost() {
  const host = document.createElement('div')
  host.setAttribute('data-overlay-scope', '')
  const content = document.createElement('div')
  content.setAttribute('data-overlay-covered', '')
  const inPanel = document.createElement('button')
  inPanel.textContent = 'In the panel'
  content.append(inPanel)
  const layer = document.createElement('div')
  host.append(content, layer)
  const elsewhere = document.createElement('button')
  elsewhere.textContent = 'Elsewhere in the app'
  document.body.append(host, elsewhere)
  return { layer, content, inPanel, elsewhere }
}

test('a contained dialog is modal for its panel only: no aria-modal, and not a window-wide modal surface', async () => {
  const { layer } = panelHost()
  drawn = draw(dialog({ open: true, $edit: 0 }), { overlayRoot: layer })
  const surface = layer.querySelector('[role="dialog"]')!
  expect(surface.hasAttribute('aria-modal')).toBe(false)
  expect(document.querySelector(MODAL_SURFACE_SELECTOR)).toBeNull()
})

test('a contained dialog never takes focus from elsewhere in the window, and gives none back when it does not hold it', async () => {
  const { layer, elsewhere } = panelHost()
  elsewhere.focus()
  drawn = draw(dialog({ open: false, $edit: 0 }), { overlayRoot: layer })
  drawn.draw(dialog({ open: true, $edit: 0, confirmLabel: 'Delete', onConfirm: cb('confirm') }))
  await frame()
  expect(document.activeElement).toBe(elsewhere)
  drawn.draw(dialog({ open: false, $edit: 0 }))
  expect(document.activeElement).toBe(elsewhere)
})

test('it takes focus when the person was in the panel, and the trap holds only while focus is inside it', async () => {
  const { layer, inPanel, elsewhere } = panelHost()
  inPanel.focus()
  drawn = draw(dialog({ open: false, $edit: 0 }), { overlayRoot: layer })
  drawn.draw(dialog({ open: true, $edit: 0, confirmLabel: 'Delete', onConfirm: cb('confirm') }))
  await frame()
  expect(document.activeElement).toBe(buttonNamed('Delete'))
  // The rest of the window stays reachable: nothing pulls focus back into the dialog.
  elsewhere.focus()
  await frame()
  expect(document.activeElement).toBe(elsewhere)
  // Back inside, closing it hands focus back to what opened it, once.
  buttonNamed('Delete').focus()
  drawn.draw(dialog({ open: false, $edit: 0 }))
  expect(document.activeElement).toBe(inPanel)
})

test('it takes focus when it opens right after a press in the panel', async () => {
  const { layer, elsewhere } = panelHost()
  elsewhere.focus()
  drawn = draw(n('Stack', {}, [n('Button', { onPress: cb('open') }, ['Delete…']), dialog({ open: false, $edit: 0 })]), {
    overlayRoot: layer,
  })
  act(() => {
    drawn!.host.querySelector('button')!.dispatchEvent(new Event('pointerdown', { bubbles: true }))
  })
  drawn.draw(
    n('Stack', {}, [
      n('Button', { onPress: cb('open') }, ['Delete…']),
      dialog({ open: true, $edit: 0, confirmLabel: 'Delete', onConfirm: cb('confirm') }),
    ]),
  )
  await frame()
  expect(document.activeElement).toBe(buttonNamed('Delete'))
})

test('a contained drawer claims no window-wide modality and takes no focus from elsewhere', async () => {
  const { layer, elsewhere } = panelHost()
  elsewhere.focus()
  drawn = draw(drawer({ open: false, $edit: 0 }), { overlayRoot: layer })
  drawn.draw(drawer({ open: true, $edit: 0 }))
  await frame()
  await frame()
  await frame()
  const surface = layer.querySelector('[role="dialog"]')!
  expect(surface.hasAttribute('aria-modal')).toBe(false)
  expect(document.querySelector(MODAL_SURFACE_SELECTOR)).toBeNull()
  expect(document.activeElement).toBe(elsewhere)
})

/** An Escape pressed on an element, and whether something consumed it. */
function escapeOn(element: Element): boolean {
  const event = new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })
  act(() => {
    element.dispatchEvent(event)
  })
  return event.defaultPrevented
}

test('a contained dialog hears Escape only when it is pressed inside it, and consumes it there', async () => {
  const { layer, elsewhere } = panelHost()
  drawn = draw(dialog({ open: true, $edit: 0, confirmLabel: 'Delete', onConfirm: cb('confirm') }), {
    overlayRoot: layer,
  })
  // Pressed anywhere else in the app, the key is not the panel's.
  expect(escapeOn(elsewhere)).toBe(false)
  expect(layer.querySelector('[role="dialog"]')).not.toBeNull()
  expect(drawn.sent).toEqual([])
  expect(escapeOn(buttonNamed('Delete'))).toBe(true)
  expect(layer.querySelector('[role="dialog"]')).toBeNull()
  expect(drawn.sent).toEqual([{ callback: 'close', args: [], edit: 1 }])
})

test('one Escape closes only the topmost overlay of the panel it was pressed in', async () => {
  const first = panelHost()
  const second = panelHost()
  const other = draw(dialog({ open: true, $edit: 0, onClose: cb('other') }), { overlayRoot: second.layer })
  // A drawer with a dialog over it, in one panel.
  drawn = draw(
    n('Stack', {}, [
      drawer({ open: true, $edit: 0, onClose: cb('drawer') }),
      dialog({ open: true, $edit: 0, confirmLabel: 'Delete', onConfirm: cb('confirm') }),
    ]),
    { overlayRoot: first.layer },
  )
  await frame()
  const drawerSurface = first.layer.querySelector('[role="dialog"][aria-labelledby]')!
  // Pressed in the drawer under the dialog, the drawer is not topmost and does not close.
  const inDrawer = Array.from(first.layer.querySelectorAll('[role="dialog"]')).find((each) =>
    each.textContent?.includes('Opened by the nightly run.'),
  )!
  expect(escapeOn(inDrawer)).toBe(false)
  expect(drawn.sent).toEqual([])
  // Pressed in the dialog, only the dialog closes: not the drawer, not the other panel's dialog.
  const deleteButton = Array.from(first.layer.querySelectorAll('button')).find((each) => each.textContent === 'Delete')!
  expect(escapeOn(deleteButton)).toBe(true)
  expect(drawn.sent).toEqual([{ callback: 'close', args: [], edit: 1 }])
  expect(other.sent).toEqual([])
  expect(drawerSurface.isConnected).toBe(true)
  other.unmount()
})

test('a dialog that comes before an open drawer in the tree still paints above it, so it hears Escape', async () => {
  const { layer } = panelHost()
  drawn = draw(
    n('Stack', {}, [
      dialog({ open: true, $edit: 0, confirmLabel: 'Delete', onConfirm: cb('confirm') }),
      drawer({ open: true, $edit: 0, onClose: cb('drawer') }),
    ]),
    { overlayRoot: layer },
  )
  await frame()
  const inDrawer = Array.from(layer.querySelectorAll('[role="dialog"]')).find((each) =>
    each.textContent?.includes('Opened by the nightly run.'),
  )!
  // The drawer is under the dialog, so Escape pressed in it is not its own.
  expect(escapeOn(inDrawer)).toBe(false)
  const deleteButton = Array.from(layer.querySelectorAll('button')).find((each) => each.textContent === 'Delete')!
  expect(escapeOn(deleteButton)).toBe(true)
  expect(drawn.sent).toEqual([{ callback: 'close', args: [], edit: 1 }])
})

test('while any of its overlays is open the panel’s content is inert, even when the overlay took no focus', async () => {
  const { layer, content, elsewhere } = panelHost()
  elsewhere.focus()
  const both = (dialogOpen: boolean, drawerOpen: boolean) =>
    n('Stack', {}, [drawer({ open: drawerOpen, $edit: 0 }), dialog({ open: dialogOpen, $edit: 0 })])
  drawn = draw(both(false, false), { overlayRoot: layer })
  expect(content.hasAttribute('inert')).toBe(false)
  drawn.draw(both(true, false))
  await frame()
  // The dialog took no focus, and the controls that its scrim hides cannot be reached either.
  expect(document.activeElement).toBe(elsewhere)
  expect(content.hasAttribute('inert')).toBe(true)
  expect(elsewhere.hasAttribute('inert')).toBe(false)
  drawn.draw(both(true, true))
  await frame()
  // The content wakes only when the panel's last overlay closes.
  drawn.draw(both(false, true))
  expect(content.hasAttribute('inert')).toBe(true)
  drawn.draw(both(false, false))
  expect(content.hasAttribute('inert')).toBe(false)
})

test('a contained drawer does not swallow Escape from the rest of the app', async () => {
  const { layer, elsewhere } = panelHost()
  drawn = draw(drawer({ open: true, $edit: 0 }), { overlayRoot: layer })
  await frame()
  expect(escapeOn(elsewhere)).toBe(false)
  expect(drawn.sent).toEqual([])
})

test('a Drawer placed beside is a column of the page, and a drawer again where there is no room', () => {
  const scope = document.createElement('div')
  scope.setAttribute('data-overlay-scope', '')
  const layer = scope.appendChild(document.createElement('div'))
  const besideRoot = scope.appendChild(document.createElement('div'))
  document.body.appendChild(scope)
  const node = (open: boolean) =>
    n('Drawer', { title: 'Task', open, placement: 'beside', onClose: cb('close') }, [n('Text', {}, ['The words'])])
  const wide = draw(node(true), { overlayRoot: layer, besideRoot })
  const pane = besideRoot.querySelector('aside')!
  expect(pane.textContent).toContain('The words')
  expect(document.getElementById(pane.getAttribute('aria-labelledby')!)?.textContent).toBe('Task')
  // It covers nothing: no dialog, no scrim.
  expect(scope.querySelector('[role="dialog"]')).toBeNull()
  // A control that takes Escape for itself, such as an open picker, keeps the pane open.
  const picker = wide.host.appendChild(document.createElement('button'))
  scope.appendChild(wide.host)
  picker.addEventListener('keydown', (event) => event.preventDefault(), { once: true })
  key(picker, 'Escape')
  expect(besideRoot.querySelector('aside')).not.toBeNull()
  // Nor does the key close it from outside the panel.
  key(document.body, 'Escape')
  expect(besideRoot.querySelector('aside')).not.toBeNull()
  // Escape closes it from the content beside it.
  key(layer, 'Escape')
  expect(wide.sent.map(({ callback }) => callback)).toEqual(['close'])
  expect(besideRoot.querySelector('aside')).toBeNull()
  wide.unmount()
  const narrow = draw(node(true), { overlayRoot: layer })
  expect(layer.querySelector('[role="dialog"]')).not.toBeNull()
  narrow.unmount()
  scope.remove()
})
