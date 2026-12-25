import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { afterAll, beforeAll, test, vi } from 'vitest'
import { windowViewsOf, type SeedRecord } from '../../utils/windowViews.test-helper'

import type { ChatExportInput } from '../../../../shared/chat-export'
import type { ConversationSessionSummary } from '../../../../shared/conversation-runtime'

// The window's Studio, as far as an export reads it: one page, the chat asked for.
const studioAsked = vi.hoisted(() => [] as Array<{ key: unknown; offset: number }>)
// The file of a tab with unsaved edits, as the editor reads and saves it.
const studioFiles = vi.hoisted(() => ({
  disk: 'as on disk',
  refuse: false,
  written: [] as Array<{ path: string; text: string }>,
}))
vi.mock('../../studio/windowStudioClient', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  windowStudioClient: async () => ({
    supports: () => true,
    state: 'open',
    // The strip's chats and terminals follow their topics; none of them sends anything.
    subscribe: () => () => {},
    // Everything else the strip asks of its Studio stays pending.
    request: async (method: string, params: { key: unknown; offset: number }) => {
      if (method !== 'conversation.exportPage') return new Promise(() => {})
      studioAsked.push(params)
      return {
        chat: {
          title: 'Release notes',
          project: null,
          providerId: 'claude-agent',
          modelId: null,
          workspaceRoot: '/Users/dev/app',
        },
        events: [],
        attachments: {},
        nextOffset: null,
      }
    },
  }),
}))

vi.mock('../../utils/serverDocuments', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  editorFilesApi: () => ({
    readfile: async () => studioFiles.disk,
    pathExists: async () => true,
    writefile: async (path: string, text: string) => {
      if (studioFiles.refuse) throw Object.assign(new Error('A save hook refused it'), { code: 'refused_by_extension' })
      studioFiles.written.push({ path, text })
      studioFiles.disk = text
      return {}
    },
  }),
}))

// A chat tab's right-click menu carries Export chat beside Replay
// conversation: a flyout of the two copies and the three files. A terminal's
// menu does not, and a chat with no message yet has it off, saying why. One
// strip is drawn for the file; each test opens the menu it is about.

async function setup() {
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

  // What the menu asks of this shell: the export's writing, answered as a copy that landed.
  // Everything else the strip asks stays pending.
  const exports: ChatExportInput[] = []
  const auxWindows: Array<{ kind: string; params: Record<string, string> }> = []
  const windowUnderDrop: { current: unknown } = { current: null }
  domWindow.api = new Proxy(
    {
      platform: 'darwin',
      saveChatExport: async (input: ChatExportInput) => {
        exports.push(input)
        return { ok: true, kind: 'copied' }
      },
      openAuxWindow: async (input: { kind: string; params: Record<string, string> }) => {
        auxWindows.push(input)
      },
      // The window of the app under a dropped tab, as main would answer.
      windowAtPoint: async () => windowUnderDrop.current,
    },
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
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  const { useToastStore } = await import('../../store/toastStore')

  const chat = (id: string, name: string) => ({
    id,
    name,
    status: 'idle',
    runtimeKind: 'conversation',
    conversation: { providerId: 'claude-agent', modelId: 'default' },
    execution: { mode: 'current_workspace', worktreeId: null, cwd: null },
    messages: [],
    streamBuffer: '',
  })
  const tab = (id: string, name: string, component: string) => ({
    type: 'tab',
    id,
    name,
    component,
    config: { agentId: id },
  })
  useWorkspaceStore.setState((state) => ({
    ...state,
    ...windowViewsOf([
      {
        id: 'w1',
        name: 'acme-app',
        mode: 'standard',
        folderPath: '/Users/dev/acme-app',
        agents: { 'chat-1': chat('chat-1', 'Release notes'), 'chat-2': chat('chat-2', 'New chat') },
        layoutModel: {
          global: {},
          borders: [],
          layout: {
            type: 'row',
            children: [
              {
                type: 'tabset',
                id: 'ts1',
                // Selected elsewhere, so no pane mounts: this is about the tabs.
                selected: 3,
                children: [
                  tab('chat-1', 'Release notes', 'agent'),
                  tab('chat-2', 'New chat', 'agent'),
                  { type: 'tab', id: 'term-1', name: 'zsh', component: 'terminal' },
                  { type: 'tab', id: 'notes', name: 'Notes', component: 'not-a-panel' },
                  // A chat followed from a paired machine, by its agent id there.
                  {
                    type: 'tab',
                    id: 'mesh-conversation:c1:rw1:agent-there',
                    name: 'Parser review',
                    component: 'mesh-conversation',
                    config: { connectionId: 'c1', remoteWorkspaceId: 'rw1', remoteAgentId: 'agent-there' },
                  },
                  {
                    type: 'tab',
                    id: 'file-1',
                    name: 'notes.md',
                    component: 'file-editor',
                    config: { filePath: '/Users/dev/acme-app/notes.md' },
                  },
                  {
                    type: 'tab',
                    id: 'file-2',
                    name: 'draft.md',
                    component: 'file-editor',
                    config: { filePath: '/Users/dev/acme-app/draft.md' },
                  },
                  {
                    type: 'tab',
                    id: 'file-far',
                    name: 'far.md',
                    component: 'file-editor',
                    config: { filePath: '/home/dev/app/far.md' },
                  },
                ],
              },
            ],
          },
        },
      },
    ] as SeedRecord[]),
  }))
  // Main lists both chats' sessions: the first has been written to, the second not yet.
  const session = (agentId: string, extra: Partial<ConversationSessionSummary>): ConversationSessionSummary => ({
    sessionId: `session-${agentId}`,
    workspaceId: 'w1',
    agentId,
    providerId: 'claude-agent',
    modelId: 'default',
    status: 'ready',
    createdAt: 1,
    updatedAt: 1,
    ...extra,
  })
  const sessions = [session('chat-1', { firstUserText: 'Write the release notes' }), session('chat-2', {})]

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
  // A chat's tab says its chat's title, which two chats of one workspace
  // share, so a tab is found by its own id.
  const tabButton = (tabId: string): Element => {
    const button = container.querySelector(`[id="flexlayout-tabbutton-${tabId}"]`)
    assert.ok(button, `${tabId} has a tab`)
    return button
  }
  const openMenu = async (tabId: string): Promise<HTMLElement> => {
    act(() => {
      tabButton(tabId).dispatchEvent(
        new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 40, clientY: 20 }),
      )
    })
    await settle()
    const menu = dom.window.document.querySelector<HTMLElement>(`[role="menu"][aria-label^="Tab actions: "]`)
    assert.ok(menu, `${tabId}'s menu opens`)
    return menu
  }
  const closeMenu = async (): Promise<void> => {
    act(() => {
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await settle()
  }
  const rows = (menu: Element): string[] =>
    [...menu.querySelectorAll('[data-menu-item="true"]')]
      .filter((row) => row.closest('[role="menu"]') === menu)
      .map((row) => (row.textContent ?? '').trim())
  const exportRow = (menu: Element) =>
    [...menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"][aria-haspopup="menu"]')].find((row) =>
      (row.textContent ?? '').startsWith('Export chat'),
    )

  // The sidebar's Move to New Window, as the main window hands it to the strip.
  const movedToNewWindow: Array<[string, string | null]> = []
  const onMoveToWindow = (layerId: string, windowId: string | null) => movedToNewWindow.push([layerId, windowId])

  act(() => {
    root.render(
      React.createElement(WorkspaceLayout, {
        workspaceId: 'w1',
        conversationSessions: sessions,
        onMoveToWindow,
        offerMoveToNewWindow: true,
      }),
    )
  })
  await settle()
  return {
    dom,
    act,
    root,
    container,
    settle,
    openMenu,
    closeMenu,
    rows,
    exportRow,
    exports,
    auxWindows,
    movedToNewWindow,
    windowUnderDrop,
    useToastStore,
  }
}

let strip: Awaited<ReturnType<typeof setup>>

beforeAll(async () => {
  strip = await setup()
})

afterAll(() => {
  strip.act(() => strip.root.unmount())
})

test('a chat’s menu has Export chat right after Replay conversation, and it opens its flyout from the keyboard', async () => {
  const { dom, act, settle, openMenu, closeMenu, rows, exportRow } = strip
  const menu = await openMenu('chat-1')
  const order = rows(menu)
  assert.equal(order[order.indexOf('Replay conversation') + 1], 'Export chat', order.join(' | '))
  const row = exportRow(menu)
  assert.ok(row && !row.disabled, 'Export chat is on for a chat with messages')
  assert.equal(row.getAttribute('aria-expanded'), 'false')
  act(() => {
    row.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  })
  await settle()
  const flyout = dom.window.document.querySelector<HTMLElement>('[role="menu"][aria-label="Export chat"]')
  assert.ok(flyout, 'the flyout opens')
  assert.deepEqual(rows(flyout), ['Copy chat', 'Copy chat as Markdown', 'PDF…', 'Word document…', 'Markdown…'])
  assert.equal(flyout.querySelectorAll('[role="separator"]').length, 1, 'the copies and the files are apart')
  await closeMenu()
})

test('choosing a row closes the menu, reads that chat from its Studio and asks the shell for that export', async () => {
  const { dom, act, settle, openMenu, exportRow, exports, useToastStore } = strip
  const menu = await openMenu('chat-1')
  act(() => exportRow(menu)!.click())
  await settle()
  const flyout = dom.window.document.querySelector<HTMLElement>('[role="menu"][aria-label="Export chat"]')!
  const copy = [...flyout.querySelectorAll<HTMLButtonElement>('[data-menu-item="true"]')].find(
    (candidate) => candidate.textContent === 'Copy chat',
  )!
  act(() => copy.click())
  await settle()
  assert.deepEqual(
    studioAsked.map(({ key, offset }) => [key, offset]),
    [[{ workspaceId: 'w1', agentId: 'chat-1' }, 0]],
  )
  assert.equal(exports.length, 1)
  assert.equal(exports[0]!.action, 'copy')
  assert.equal(exports[0]!.source.title, 'Release notes')
  assert.equal(dom.window.document.querySelector('[role="menu"]'), null, 'the menu closed')
  assert.ok(useToastStore.getState().toasts.some((toast) => toast.title === 'Chat copied'))
})

test('a chat with no message yet has the row, off, saying why', async () => {
  const { openMenu, closeMenu, exportRow } = strip
  const menu = await openMenu('chat-2')
  const off = exportRow(menu)
  assert.ok(off?.disabled, 'Export chat is off for an empty chat')
  assert.match(off.textContent ?? '', /No messages yet/u)
  await closeMenu()
})

test('a terminal has no conversation to export', async () => {
  const { openMenu, closeMenu, rows, exportRow } = strip
  const menu = await openMenu('term-1')
  assert.equal(exportRow(menu), undefined)
  assert.ok(!rows(menu).some((label) => label.startsWith('Export')))
  await closeMenu()
})

test('a paired machine’s chat replays and exports from its tab, through its pane', async () => {
  const { dom, act, settle, openMenu, closeMenu, rows, exportRow, exports } = strip
  const { registerMountedChatView } = await import('../panels/agentChat/mountedChatViews')
  const asked: string[] = []
  // Its pane, drawn: it reads the transcript from that machine and hands it on.
  const unregister = registerMountedChatView({
    workspaceId: 'w1',
    agentId: 'agent-there',
    isFocused: () => false,
    toggleModelPicker: () => {},
    hasMessages: () => true,
    exportChat: (action) => asked.push(action),
  })
  try {
    const menu = await openMenu('mesh-conversation:c1:rw1:agent-there')
    const order = rows(menu)
    assert.ok(order.includes('Replay conversation'), order.join(' | '))
    const row = exportRow(menu)
    assert.ok(row && !row.disabled, 'Export chat is on')
    const hide = [...menu.querySelectorAll<HTMLButtonElement>('[data-menu-item="true"]')].find(
      (candidate) => candidate.textContent === 'Hide tab',
    )
    assert.ok(hide?.disabled, 'Hide tab stays off: nothing here would bring the tab back')
    assert.ok(!order.some((label) => label.startsWith('Continue in terminal')))
    act(() => row.click())
    await settle()
    const flyout = dom.window.document.querySelector<HTMLElement>('[role="menu"][aria-label="Export chat"]')!
    const copy = [...flyout.querySelectorAll<HTMLButtonElement>('[data-menu-item="true"]')].find(
      (candidate) => candidate.textContent === 'Copy chat as Markdown',
    )!
    const before = exports.length
    act(() => copy.click())
    await settle()
    assert.deepEqual(asked, ['copy-markdown'], 'the pane carried it out')
    assert.equal(exports.length, before, 'the menu itself read and wrote nothing: the pane reads it from that machine')
  } finally {
    unregister()
    await closeMenu()
  }
})

// A tab that can live in a window of its own says so on its menu: a chat
// moves to a new window as its sidebar row does, and an open file pops out
// into the editor window, as dragging it out of the window does.

const menuRow = (menu: Element, label: string): HTMLButtonElement | undefined =>
  [...menu.querySelectorAll<HTMLButtonElement>('[data-menu-item="true"]')].find(
    (candidate) => candidate.textContent === label,
  )

test('a chat’s tab, local or followed from a paired machine, moves its chat to a new window', async () => {
  const { act, settle, openMenu, closeMenu, movedToNewWindow } = strip
  for (const tabId of ['chat-1', 'mesh-conversation:c1:rw1:agent-there']) {
    const menu = await openMenu(tabId)
    const row = menuRow(menu, 'Move to new window')
    assert.ok(row, `${tabId} offers it`)
    assert.equal(menuRow(menu, 'Pop out'), undefined)
    act(() => row.click())
    await settle()
    await closeMenu()
  }
  assert.deepEqual(
    movedToNewWindow,
    [
      ['w1', null],
      ['w1', null],
    ],
    'the layer the chat is in moves to a new window, as its sidebar row would',
  )
})

test('a terminal has no window of its own to go to', async () => {
  const { openMenu, closeMenu } = strip
  const menu = await openMenu('term-1')
  assert.equal(menuRow(menu, 'Move to new window'), undefined)
  assert.equal(menuRow(menu, 'Pop out'), undefined)
  await closeMenu()
})

test('an open file pops out into the editor window, leaves the strip, and files open in the window from now on', async () => {
  const { act, settle, container, openMenu, auxWindows } = strip
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  useWorkspaceStore.getState().setOpenFilesInExternalWindow(false)
  const menu = await openMenu('file-1')
  assert.equal(menuRow(menu, 'Move to new window'), undefined)
  const row = menuRow(menu, 'Pop out')
  assert.ok(row, 'an open file offers Pop out')
  act(() => row.click())
  await settle()
  assert.equal(auxWindows.length, 1)
  assert.equal(auxWindows[0]!.kind, 'file')
  assert.equal(auxWindows[0]!.params.filePath, '/Users/dev/acme-app/notes.md')
  assert.equal(container.querySelector('[id="flexlayout-tabbutton-file-1"]'), null, 'its tab is gone')
  assert.equal(useWorkspaceStore.getState().openFilesInExternalWindow, true)
})

test('a file that an agent opened on the chat’s own machine never goes to the editor window', async () => {
  const { dom, act, settle, container, openMenu, closeMenu, rows, auxWindows } = strip
  const { registerServerDocument } = await import('../../utils/serverDocuments')
  registerServerDocument('w1', '/home/dev/app/far.md', {
    read: async () => ({ text: 'far', hash: 'h1' }),
    write: async () => ({ ok: true, hash: 'h2' }),
  })
  const opened = auxWindows.length

  const menu = await openMenu('file-far')
  assert.ok(!rows(menu).includes('Pop out'), 'that window reads this computer’s disk')
  await closeMenu()

  const button = container.querySelector('[id="flexlayout-tabbutton-file-far"]')!
  act(() => {
    button.dispatchEvent(
      new dom.window.MouseEvent('dragend', { bubbles: true, screenX: dom.window.outerWidth + 500, screenY: 10 }),
    )
  })
  await settle()
  assert.equal(auxWindows.length, opened, 'nor does dragging it out open it there')
  assert.ok(Boolean(container.querySelector('[id="flexlayout-tabbutton-file-far"]')), 'and its tab stays')
})

test('a chat’s tab let go over another workspace window moves the chat there, and one let go inside stays', async () => {
  const { dom, act, settle, container, movedToNewWindow, windowUnderDrop } = strip
  const before = movedToNewWindow.length
  windowUnderDrop.current = { kind: 'workspace', windowId: 'workspace-b' }
  const dragEnd = (screenX: number) => {
    const button = container.querySelector('[id="flexlayout-tabbutton-chat-2"]')!
    act(() => {
      button.dispatchEvent(new dom.window.MouseEvent('dragend', { bubbles: true, screenX, screenY: 10 }))
    })
  }
  // Inside the window, FlexLayout has it.
  dragEnd(10)
  await settle()
  assert.equal(movedToNewWindow.length, before)
  dragEnd(dom.window.outerWidth + 500)
  await settle()
  assert.deepEqual(movedToNewWindow.slice(before), [['w1', 'workspace-b']])
  windowUnderDrop.current = null
})

test('an open file with unsaved edits is saved before it pops out, and stays when the save fails', async () => {
  const { act, settle, container, openMenu, auxWindows, useToastStore } = strip
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  const path = '/Users/dev/acme-app/draft.md'
  useWorkspaceStore.getState().openFile('w1', path, 'draft.md', 'as on disk')
  useWorkspaceStore.getState().updateFileContent('w1', path, 'typed here')
  const popOut = async () => {
    const menu = await openMenu('file-2')
    act(() => menuRow(menu, 'Pop out')!.click())
    await settle()
  }
  const opened = auxWindows.length

  // A save hook refuses the write: the edits are not thrown away.
  studioFiles.refuse = true
  await popOut()
  assert.ok(container.querySelector('[id="flexlayout-tabbutton-file-2"]'), 'the tab stays')
  assert.equal(auxWindows.length, opened, 'no window opened on the version on disk')
  assert.ok(useToastStore.getState().toasts.some((toast) => toast.title === '“draft.md” wasn’t saved'))

  studioFiles.refuse = false
  await popOut()
  assert.deepEqual(studioFiles.written, [{ path, text: 'typed here' }], 'the edits were written first')
  assert.equal(auxWindows.at(-1)?.params.filePath, path)
  assert.equal(container.querySelector('[id="flexlayout-tabbutton-file-2"]'), null, 'and then the tab left')
})
