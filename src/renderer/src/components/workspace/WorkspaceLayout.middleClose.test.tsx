import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { test } from 'vitest'
import { copy } from '../../../../shared/copy'
import { windowViewsOf, type SeedRecord } from '../../utils/windowViews.test-helper'

/** Mounts a chat whose one strip holds `tabs`, and answers what a test does to it. */
async function mountStrip(tabs: { id: string; name: string; component: string; config?: object }[]) {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  const domWindow = dom.window as unknown as Record<string, unknown>
  anyGlobal.window = domWindow
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.Element = dom.window.Element
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
  anyGlobal.localStorage = dom.window.localStorage
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  anyGlobal.requestAnimationFrame = (callback: FrameRequestCallback) =>
    dom.window.setTimeout(() => callback(Date.now()), 0)
  anyGlobal.cancelAnimationFrame = (id: number) => dom.window.clearTimeout(id)
  dom.window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof dom.window.matchMedia
  class NoopResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  anyGlobal.ResizeObserver = NoopResizeObserver
  dom.window.ResizeObserver = NoopResizeObserver as unknown as typeof dom.window.ResizeObserver

  // Nothing the tab strip asks of main matters here: subscriptions hand back
  // an unsubscribe, every read stays pending.
  domWindow.api = new Proxy(
    { platform: 'darwin' },
    {
      get: (target, name) =>
        name in target
          ? (target as Record<string | symbol, unknown>)[name]
          : typeof name === 'string' && name.startsWith('on')
            ? () => () => {}
            : () => new Promise(() => {}),
    },
  )

  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { default: WorkspaceLayout } = await import('./WorkspaceLayout')
  const { ConfirmDialogProvider, useConfirmDialog } = await import('../ui/ConfirmDialog')
  const { useWorkspaceStore } = await import('../../store/workspaceStore')

  useWorkspaceStore.setState((state) => ({
    ...state,
    ...windowViewsOf([
      {
        id: 'w1',
        name: 'Alpha',
        mode: 'standard',
        folderPath: '/Users/dev/alpha',
        layoutModel: {
          global: {},
          borders: [],
          layout: {
            type: 'row',
            children: [
              { type: 'tabset', id: 'ts1', selected: 0, children: tabs.map((tab) => ({ type: 'tab', ...tab })) },
            ],
          },
        },
      },
    ] as SeedRecord[]),
  }))

  let dialog: ReturnType<typeof useConfirmDialog> | null = null
  const Dialog = () => {
    dialog = useConfirmDialog()
    return null
  }
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
      })
    }
  }
  const tabButton = (name: string): Element | undefined =>
    [...container.querySelectorAll('.flexlayout__tab_button')].find((candidate) =>
      (candidate.textContent ?? '').includes(name),
    )
  const mouse = (target: Element, type: string, button: number): MouseEvent => {
    const event = new dom.window.MouseEvent(type, { button, bubbles: true, cancelable: true })
    act(() => {
      target.dispatchEvent(event)
    })
    return event
  }

  const menuItem = (label: string): Element | undefined =>
    [...dom.window.document.querySelectorAll('[role="menuitem"]')].find((item) => item.textContent === label)

  act(() => {
    root.render(
      React.createElement(
        ConfirmDialogProvider,
        null,
        React.createElement(Dialog),
        React.createElement(WorkspaceLayout, { workspaceId: 'w1' }),
      ),
    )
  })
  await settle()
  /** Gives an open file text that is not on disk, as typing in its editor does. */
  const type = (path: string, name: string) =>
    act(() => {
      const store = useWorkspaceStore.getState()
      store.openFile('w1', path, name, 'saved\n')
      store.updateFileContent('w1', path, 'typed\n')
    })
  const question = () => dom.window.document.querySelector('[role="dialog"], [role="alertdialog"]')?.textContent ?? null
  const answer = async (label: string): Promise<void> => {
    const found = [...dom.window.document.querySelectorAll('button')].find((button) => button.textContent === label)
    assert.ok(found, `a "${label}" button`)
    act(() => found.click())
    await settle()
  }
  return {
    container,
    settle,
    tabButton,
    mouse,
    menuItem,
    type,
    question,
    answer,
    dialog: () => dialog,
    unmount: () => act(() => root.unmount()),
  }
}

// No tab is a real panel: this is about the strip, not what it shows.
const plain = (id: string, name: string) => ({ id, name, component: 'not-a-panel' })

test('closing a tab with a middle-click does not paste the primary selection', async () => {
  // A middle-click on a tab closes it, on the auxclick that follows the
  // release. Chromium on Linux pastes the primary selection into the focused
  // field on a middle release nobody cancelled, so closing a tab this way could
  // type the last highlighted text into the composer.
  const strip = await mountStrip([plain('a', 'Notes'), plain('b', 'Draft')])
  const { container, settle, tabButton, mouse } = strip
  try {
    const draft = tabButton('Draft')
    assert.ok(draft, `the strip has the tab: ${container.innerHTML.slice(0, 400)}`)

    assert.equal(mouse(draft, 'mouseup', 0).defaultPrevented, false, 'a left release on a tab is left alone')
    assert.equal(mouse(draft, 'mouseup', 2).defaultPrevented, false, 'and a right one')

    // A tab gone at the press would leave the release to land off the strip,
    // where nothing cancels it.
    assert.equal(mouse(draft, 'mousedown', 1).defaultPrevented, true, 'a middle press does not start a scroll')
    await settle()
    assert.ok(tabButton('Draft'), 'and the tab stays until the button comes back up')
    assert.equal(mouse(draft, 'mouseup', 1).defaultPrevented, true, 'a middle release on a tab does not paste')
    mouse(draft, 'auxclick', 1)
    await settle()
    assert.equal(Boolean(tabButton('Draft')), false, 'and the middle-click still closes the tab')

    const outside = container.querySelector('.flexlayout__tabset_content') ?? container
    assert.equal(mouse(outside, 'mouseup', 1).defaultPrevented, false, 'a middle release off the strip can paste')
  } finally {
    strip.unmount()
  }
})

test('Close other tabs closes every other tab of the strip', async () => {
  const strip = await mountStrip(['One', 'Two', 'Three', 'Four', 'Five'].map((name) => plain(name, name)))
  const { settle, tabButton, mouse, menuItem } = strip
  try {
    mouse(tabButton('Three')!, 'contextmenu', 2)
    await settle()
    mouse(menuItem(copy.workspace.workspaceLayout.closeOtherTabs)!, 'click', 0)
    await settle()
    const left = ['One', 'Two', 'Three', 'Four', 'Five'].filter((name) => tabButton(name))
    assert.deepEqual(left, ['Three'])
  } finally {
    strip.unmount()
  }
})

test('a file closed with a middle-click can be reopened', async () => {
  const { resetClosedTabs, takeLastClosedTab } = await import('../../utils/recentlyClosedTabs')
  resetClosedTabs()
  const filePath = '/Users/dev/alpha/notes.md'
  const strip = await mountStrip([
    plain('a', 'Draft'),
    { id: 'f', name: 'notes.md', component: 'file-editor', config: { filePath } },
  ])
  try {
    strip.mouse(strip.tabButton('notes.md')!, 'auxclick', 1)
    await strip.settle()
    assert.deepEqual(takeLastClosedTab('w1'), {
      where: 'layout',
      workspaceId: 'w1',
      kind: 'file',
      filePath,
      name: 'notes.md',
    })
    assert.equal(takeLastClosedTab('w1'), null, 'and it is remembered once')
  } finally {
    strip.unmount()
  }
})

const words = copy.extensions.extensionEditorView
const fileTab = (name: string) => ({
  id: name,
  name,
  component: 'file-editor',
  config: { filePath: `/Users/dev/alpha/${name}` },
})

test('a file with unsaved edits asks before a middle-click or its shortcut closes it', async () => {
  const { getEditorBuffer } = await import('../../utils/editorBuffers')
  const { closeActiveLayoutTab } = await import('./manager/layoutTabActions')
  const path = '/Users/dev/alpha/notes.md'
  const strip = await mountStrip([fileTab('notes.md'), plain('a', 'Draft')])
  try {
    strip.type(path, 'notes.md')
    strip.mouse(strip.tabButton('notes.md')!, 'auxclick', 1)
    await strip.settle()
    assert.ok(strip.question()?.includes(words.unsavedTitle('notes.md')))
    await strip.answer(words.stay)
    assert.ok(strip.tabButton('notes.md'), 'the tab stays')
    assert.equal(getEditorBuffer('w1', path), 'typed\n', 'with its edits')

    const { act } = await import('react')
    act(() => void closeActiveLayoutTab('w1', [], strip.dialog()))
    await strip.settle()
    assert.ok(strip.question()?.includes(words.unsavedTitle('notes.md')))
    await strip.answer(words.discard)
    assert.equal(Boolean(strip.tabButton('notes.md')), false)
    assert.equal(getEditorBuffer('w1', path), '', 'the edits went with the tab')
  } finally {
    strip.unmount()
  }
})

test('Close other tabs asks about one unsaved file at a time, and Cancel keeps the rest', async () => {
  const strip = await mountStrip([plain('a', 'Draft'), fileTab('one.md'), fileTab('two.md'), plain('b', 'Other')])
  try {
    strip.type('/Users/dev/alpha/one.md', 'one.md')
    strip.type('/Users/dev/alpha/two.md', 'two.md')
    strip.mouse(strip.tabButton('Draft')!, 'contextmenu', 2)
    await strip.settle()
    strip.mouse(strip.menuItem(copy.workspace.workspaceLayout.closeOtherTabs)!, 'click', 0)
    await strip.settle()
    assert.equal(Boolean(strip.tabButton('Other')), false, 'a tab with nothing to lose closes at once')
    assert.ok(strip.question()?.includes(words.unsavedTitle('one.md')))
    await strip.answer(words.discard)
    assert.equal(Boolean(strip.tabButton('one.md')), false)
    assert.ok(strip.question()?.includes(words.unsavedTitle('two.md')))
    await strip.answer(words.stay)
    assert.ok(strip.tabButton('two.md'))
    assert.equal(strip.question(), null)
  } finally {
    strip.unmount()
  }
})

test('the close button of a file with unsaved edits asks first, and closes it once they are discarded', async () => {
  const strip = await mountStrip([fileTab('notes.md'), plain('a', 'Draft')])
  const press = async () => {
    const button = strip.tabButton('notes.md')!.querySelector('.flexlayout__tab_button_trailing')
    assert.ok(button, 'the tab has a close button')
    strip.mouse(button, 'click', 0)
    await strip.settle()
    assert.ok(strip.question()?.includes(words.unsavedTitle('notes.md')))
  }
  try {
    strip.type('/Users/dev/alpha/notes.md', 'notes.md')
    await press()
    await strip.answer(words.stay)
    assert.ok(strip.tabButton('notes.md'), 'Cancel keeps the tab')
    await press()
    await strip.answer(words.discard)
    assert.equal(Boolean(strip.tabButton('notes.md')), false)
  } finally {
    strip.unmount()
  }
})
