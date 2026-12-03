import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { test, vi } from 'vitest'
import type { Workspace, WorkspaceWindowState } from '../../../../shared/workspace'
import { ownChatKey, ownChatView } from '../../../../shared/chat-views.test-helper'

vi.mock('../../studio/terminals', () => import('../../studio/terminals.double'))

test('windowNavigationHistory: Back restores the sidebar along with the page', async () => {
  // The bug (owner, 2026-12-03): after opening Extensions, Back returned the
  // main area to the chat but left the sidebar on the Extensions drawer, and
  // the person had to click Home to see their chats. A history entry holds the
  // sidebar beside the page now, so each step brings both back. This drives
  // the window's own recorder, step and restore against the real store, and
  // reads the answer off the real sidebar.

  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/?windowId=win1',
    pretendToBeVisual: true,
  })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  const domWindow = dom.window as unknown as Record<string, unknown>
  anyGlobal.window = domWindow
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.HTMLInputElement = dom.window.HTMLInputElement
  anyGlobal.HTMLTextAreaElement = dom.window.HTMLTextAreaElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
  anyGlobal.localStorage = dom.window.localStorage
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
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
  domWindow.api = {
    platform: 'darwin',
    detectProjectLogo: async () => null,
    getWorkspaceChangeSummary: async () => null,
    // The registry's dispatch is refused as an unseeded main refuses it, so
    // an activation stays the local write under test.
    workspaceSyncDispatch: async () => ({ ok: false, reason: 'workspace_not_in_window', message: 'unseeded' }),
    workspaceSyncGetSnapshot: async () => ({
      sequence: 0,
      state: {
        workspaces: [],
        chatViews: [],
        activeChat: null,
        primaryWorkspaceWindowId: 'win1',
        workspaceWindows: [],
      },
    }),
    workspaceSyncGetEventsAfter: async () => [],
    onWorkspaceSyncEvent: () => () => {},
  }

  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { default: WorkspaceSidebar } = await import('./WorkspaceSidebar')
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  const { selectActiveWorkspaceId, windowChatView } = await import('../../store/windowChatViews')
  const { EXTENSIONS_HOME_SURFACE_ID } = await import('./extensionsDrawer')
  const { serveWindowChats } = await import('../../studio/windowStudioChats.double')
  const { showNavLocation, useWindowNavigationHistory, windowNavLocation } = await import('./windowNavigationHistory')
  type SidebarProps = Parameters<typeof WorkspaceSidebar>[0]

  const createdAt = Date.now() - 60 * 60_000
  const workspace = (id: string, name: string) =>
    ({
      id,
      name,
      mode: 'standard',
      folderPath: '/Users/dev/proj',
      createdAt,
      lastUserMessageAt: createdAt,
    }) as unknown as Workspace
  const workspaces = [workspace('w1', 'Alpha'), workspace('w2', 'Bravo')]
  const windowState: WorkspaceWindowState = {
    id: 'win1',
    kind: 'primary',
    chats: workspaces.map((entry) => ownChatKey(entry.id)),
    activeChat: ownChatKey('w1'),
    bounds: null,
    isMaximized: false,
    displayId: null,
    createdAt: 1,
    lastFocusedAt: 1,
  }
  useWorkspaceStore.setState({
    workspaces,
    chatViews: workspaces.map((entry) => windowChatView(ownChatView(entry.id))),
    activeChat: ownChatKey('w1'),
    primaryWorkspaceWindowId: 'win1',
    workspaceWindows: [windowState],
    workspaceRegistryEmptyState: null,
    sidebarSection: 'home',
    activeGlobalSurface: null,
  })

  const noop = () => {}
  const sidebarProps = {
    workspaces,
    newChatOpen: false,
    workspaceWindowId: 'win1',
    isDetachedWindow: false,
    sidebarCollapsed: false,
    chromeSlot: null,
    residentWorkspaceIds: new Set<string>(),
    activityByWorkspaceId: {},
    terminalRecencyByWorkspaceId: {},
    onSelectWorkspace: noop,
    onMoveWorkspaceToNewWindow: noop,
    onMoveWorkspaceToMainWindow: noop,
    onForgetFolder: noop,
    onNewChat: noop,
    onNewChatInFolder: noop,
    onRevealFolder: noop,
    onSetSidebarCollapsed: noop,
    sidebarWidth: 260,
    onSetSidebarWidth: noop,
  }

  // The window's side of history, as WorkspaceManager wires it: the location
  // from the store, the recorder, and a step that restores what it lands on.
  let stepRef: ((direction: -1 | 1) => boolean) | null = null
  function Window() {
    const sidebarSection = useWorkspaceStore((s) => s.sidebarSection)
    const activeGlobalSurface = useWorkspaceStore((s) => s.activeGlobalSurface)
    const workspaceId = useWorkspaceStore(selectActiveWorkspaceId)
    const location = React.useMemo(
      () =>
        windowNavLocation({
          surfaceId: activeGlobalSurface,
          surfaceView: null,
          newChatOpen: false,
          workspaceId,
          sidebar: sidebarSection,
        }),
      [activeGlobalSurface, workspaceId, sidebarSection],
    )
    const step = useWindowNavigationHistory(location)
    stepRef = (direction) => {
      const entry = step(direction, () => true)
      if (!entry) return false
      showNavLocation(entry, { windowId: 'win1', openNewChat: noop, parkNewChat: noop })
      return true
    }
    return React.createElement(WorkspaceSidebar, {
      ...sidebarProps,
      activeWorkspaceId: workspaceId,
    } as unknown as SidebarProps)
  }

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 4; round += 1) {
      for (let i = 0; i < 12; i += 1) await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
      act(() => {})
    }
  }
  const store = () => useWorkspaceStore.getState()
  const chatsShowing = (): boolean => {
    const tree = container.querySelector('[role="tree"]')
    assert.ok(tree, 'the chats tree is mounted')
    return !tree.className.split(/\s+/).includes('hidden')
  }
  const where = () => ({
    page: store().activeGlobalSurface ?? selectActiveWorkspaceId(store()),
    sidebar: store().sidebarSection,
    chats: chatsShowing(),
  })
  const extensions = { page: EXTENSIONS_HOME_SURFACE_ID, sidebar: 'extensions', chats: false }
  const chat = (id: string) => ({ page: id, sidebar: 'home', chats: true })
  const press = async (direction: -1 | 1): Promise<void> => {
    let moved = false
    act(() => {
      moved = stepRef!(direction)
    })
    assert.ok(moved, `${direction === -1 ? 'Back' : 'Forward'} has somewhere to go`)
    await settle()
  }

  try {
    act(() => {
      serveWindowChats(window.api, workspaces)
      root.render(React.createElement(Window))
    })
    await settle()
    assert.deepEqual(where(), chat('w1'), 'the window starts on Alpha beside the chats')

    // Extensions, as the rail's glyph opens it: the drawer beside its page.
    act(() => {
      store().setSidebarSection('extensions')
      store().openGlobalSurface(EXTENSIONS_HOME_SURFACE_ID)
    })
    await settle()
    assert.deepEqual(where(), extensions, 'Extensions shows the drawer beside its page')

    // The bug as reported: Back returns to the chat AND to the chats.
    await press(-1)
    assert.deepEqual(where(), chat('w1'), 'Back from Extensions shows the chats again, not the drawer')
    await press(1)
    assert.deepEqual(where(), extensions, 'Forward brings Extensions back with its drawer')

    // Open a chat (as its row does), then walk back through Extensions.
    act(() => {
      store().setActiveWorkspaceForWindow('win1', 'w2')
      store().setSidebarSection('home')
    })
    await settle()
    assert.deepEqual(where(), chat('w2'), 'opening Bravo shows it beside the chats')
    await press(-1)
    assert.deepEqual(where(), extensions, 'Back shows Extensions again, with its drawer')
    await press(-1)
    assert.deepEqual(where(), chat('w1'), 'Back again shows Alpha beside the chats')
    await press(1)
    await press(1)
    assert.deepEqual(where(), chat('w2'), 'Forward retraces the same places, sidebars and all')

    // Leaving a door (Escape, its back chevron) keeps the drawer beside the
    // chat; Home then shows the chats. That second change is the same place
    // with another sidebar, so it is no Back stop of its own: Back goes
    // straight to Extensions, and once more to the chat with the chats.
    act(() => {
      store().setSidebarSection('extensions')
      store().openGlobalSurface(EXTENSIONS_HOME_SURFACE_ID)
    })
    await settle()
    act(() => store().closeGlobalSurface())
    await settle()
    assert.deepEqual(where(), { page: 'w2', sidebar: 'extensions', chats: false }, 'leaving the door keeps the drawer')
    act(() => store().setSidebarSection('home'))
    await settle()
    assert.deepEqual(where(), chat('w2'), 'Home shows the chats')
    await press(-1)
    assert.deepEqual(where(), extensions, 'Back skips no sidebar-only stop: it is Extensions')
    await press(-1)
    assert.deepEqual(where(), chat('w2'), 'and Back again is Bravo beside the chats')
  } finally {
    act(() => root.unmount())
  }
})
