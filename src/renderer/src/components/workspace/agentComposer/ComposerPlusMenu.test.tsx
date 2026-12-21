import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, test, vi } from 'vitest'

// The composer's "+" on the sliding menu (design-system/components/sliding-menu):
// its rows are the menu's first page, the arrows walk them, a row applies and
// closes with focus back on the "+", and Escape on the first page closes the
// menu. Rendered for real, popover and all, because the keyboard contract is
// shared between the popover (Escape at the first page, the outside press) and
// the sliding menu (everything inside).

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
})

let React: typeof import('react')
let createRoot: typeof import('react-dom/client').createRoot
let ComposerPlusMenu: typeof import('./ComposerPlusMenu').ComposerPlusMenu
let ConfirmDialogProvider: typeof import('../../ui/ConfirmDialog').ConfirmDialogProvider
let useWorkspaceStore: typeof import('../../../store/workspaceStore').useWorkspaceStore

beforeAll(async () => {
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  React = await import('react')
  ;({ createRoot } = await import('react-dom/client'))
  ;({ ComposerPlusMenu } = await import('./ComposerPlusMenu'))
  ;({ ConfirmDialogProvider } = await import('../../ui/ConfirmDialog'))
  ;({ useWorkspaceStore } = await import('../../../store/workspaceStore'))
})

const unmounts: Array<() => void> = []
afterEach(() => {
  while (unmounts.length) unmounts.pop()?.()
})

function mount({ layoutTemplates = false }: { layoutTemplates?: boolean } = {}) {
  const onAttach = vi.fn()
  const onAsk = vi.fn()
  const onStartAs = vi.fn()
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  React.act(() => {
    root.render(
      <ConfirmDialogProvider>
        <ComposerPlusMenu
          placement="top-start"
          startAs={{ kind: 'conversation', offered: new Set(['conversation', 'general', 'terminal']), onStartAs }}
          onAttach={onAttach}
          sideQuestion={{ onAsk }}
          schedule={{
            target: 'message',
            disabled: null,
            current: null,
            timezone: 'UTC',
            onPick: () => undefined,
          }}
          layoutTemplates={layoutTemplates}
        />
      </ConfirmDialogProvider>,
    )
  })
  unmounts.push(() => {
    React.act(() => root.unmount())
    host.remove()
  })
  const plus = host.querySelector<HTMLButtonElement>('[data-composer-options="true"]')
  assert.ok(plus)
  const menu = () => document.querySelector<HTMLElement>('[role="menu"][aria-label="Options"]')
  const key = (name: string) => {
    const event = new dom.window.KeyboardEvent('keydown', { key: name, bubbles: true, cancelable: true })
    React.act(() => {
      ;(document.activeElement ?? document.body).dispatchEvent(event)
    })
  }
  const open = () => React.act(() => plus.click())
  return { plus, menu, key, open, onAttach, onAsk, onStartAs }
}

test('the "+" opens its rows as the sliding menu’s first page, focused on the value in force', () => {
  const m = mount()
  m.open()
  const surface = m.menu()
  assert.ok(surface, 'the menu is open')
  assert.equal(m.plus.getAttribute('aria-haspopup'), 'menu')
  assert.equal(m.plus.getAttribute('aria-expanded'), 'true')
  const viewport = surface.querySelector<HTMLElement>('[data-sliding-menu="true"]')
  assert.ok(viewport, 'the rows sit on the sliding menu')
  assert.equal(viewport.dataset.depth, '1')
  const page = surface.querySelector<HTMLElement>('[data-sliding-menu-page="root"][data-active="true"]')
  assert.ok(page?.querySelector('[data-composer-side-question="true"]'), 'the rows are on the first page')
  // The first page has no head: the surface's own name is its name.
  assert.equal(surface.querySelector('[data-sliding-menu-head]'), null)
  assert.equal(document.activeElement?.getAttribute('data-start-as'), 'conversation')
})

test('the arrows walk the page, tiles and rows alike', () => {
  const m = mount()
  m.open()
  const walk: string[] = []
  for (let step = 0; step < 6; step += 1) {
    m.key('ArrowDown')
    const active = document.activeElement as HTMLElement | null
    walk.push(active?.dataset.startAs ?? active?.textContent?.trim() ?? '')
  }
  assert.deepEqual(walk, ['general', 'terminal', 'Attach files', 'Side question', 'Schedule', 'conversation'])
  m.key('End')
  assert.equal(document.activeElement?.textContent?.trim(), 'Schedule')
})

test('a row applies and closes, and focus goes back to the "+"', () => {
  const m = mount()
  m.open()
  const attach = Array.from(m.menu()!.querySelectorAll<HTMLButtonElement>('[data-menu-item="true"]')).find(
    (row) => row.textContent?.trim() === 'Attach files',
  )
  assert.ok(attach)
  React.act(() => attach.click())
  assert.equal(m.onAttach.mock.calls.length, 1)
  assert.equal(m.menu(), null)
  assert.equal(document.activeElement, m.plus)
})

test('Escape on the first page closes the menu and hands focus to the "+"', () => {
  const m = mount()
  m.open()
  m.key('Escape')
  assert.equal(m.menu(), null)
  assert.equal(document.activeElement, m.plus)
})

test('a host that offers no layout draws no Layout row', () => {
  const m = mount()
  m.open()
  assert.equal(m.menu()!.querySelector('[data-composer-layout-template="true"]'), null)
})

test('Layout slides to the templates, marks the one in force, and a pick is remembered and closes the menu', () => {
  useWorkspaceStore.getState().setLastLayoutTemplate('files-left')
  const m = mount({ layoutTemplates: true })
  m.open()
  const row = m.menu()!.querySelector<HTMLElement>('[data-composer-layout-template="true"]')
  assert.ok(row, 'the first page has the Layout row')
  assert.equal(row.textContent?.includes('Files on the left'), true, 'the row names the template in force')
  React.act(() => row.click())
  const page = m.menu()!.querySelector<HTMLElement>('[data-sliding-menu-page="layout-template"][data-active="true"]')
  assert.ok(page, 'the row slides to the templates')
  const options = Array.from(page.querySelectorAll<HTMLElement>('[data-layout-template-option]'))
  assert.deepEqual(
    options.map((option) => [option.dataset.layoutTemplateOption, option.getAttribute('aria-checked')]),
    [
      ['conversation-only', 'false'],
      ['files-left', 'true'],
      ['files-terminal', 'false'],
      ['files-browser-terminal', 'false'],
    ],
  )
  React.act(() => options[2]!.click())
  assert.equal(useWorkspaceStore.getState().appSettings.lastLayoutTemplateId, 'files-terminal')
  assert.equal(m.menu(), null)
  assert.equal(document.activeElement, m.plus)
  useWorkspaceStore.getState().setLastLayoutTemplate('conversation-only')
})

test("a saved template's right click on the Layout page offers Delete, which outlives the menu it came from", async () => {
  const store = useWorkspaceStore.getState()
  store.addLayoutTemplate({
    id: 'tpl-plus',
    name: 'Mine',
    layout: { type: 'row', children: [{ type: 'tabset', chats: true, tools: [] }] },
  })
  const m = mount({ layoutTemplates: true })
  m.open()
  React.act(() => m.menu()!.querySelector<HTMLElement>('[data-composer-layout-template="true"]')!.click())
  // The templates that ship with the app have no actions.
  const prebuilt = document.querySelector<HTMLElement>('[data-layout-template-option="files-left"]')!
  React.act(() => {
    prebuilt.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true }))
  })
  assert.equal(document.querySelector('[aria-label="Template actions: Files on the left"]'), null)
  const mine = document.querySelector<HTMLElement>('[data-layout-template-option="tpl-plus"]')!
  React.act(() => {
    mine.dispatchEvent(
      new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 20, clientY: 20 }),
    )
  })
  const actions = document.querySelector<HTMLElement>('[aria-label="Template actions: Mine"]')
  assert.ok(actions, 'the right click opens the actions')
  const remove = Array.from(actions.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (item) => item.textContent?.trim() === 'Delete',
  )
  assert.ok(remove)
  // The press lands outside the "+" menu, which closes on it, as a real one does.
  React.act(() => {
    remove.dispatchEvent(new dom.window.MouseEvent('mousedown', { bubbles: true, cancelable: true }))
  })
  assert.equal(m.menu(), null)
  React.act(() => remove.click())
  await React.act(async () => undefined)
  const confirm = Array.from(
    document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, [role="alertdialog"] button'),
  ).find((button) => button.textContent?.trim() === 'Delete')
  assert.ok(confirm, 'Delete asks first')
  React.act(() => confirm.click())
  await React.act(async () => undefined)
  assert.equal(
    useWorkspaceStore.getState().appSettings.layoutTemplates.some((template) => template.id === 'tpl-plus'),
    false,
  )
})
