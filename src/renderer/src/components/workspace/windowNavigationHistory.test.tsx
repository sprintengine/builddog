import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { test, vi } from 'vitest'
import type { Workspace, WorkspaceWindowState } from '../../../../shared/workspace'
import { ownChatKey, ownChatView } from '../../../../shared/chat-views.test-helper'

vi.mock('../../studio/terminals', () => import('../../studio/terminals.double'))

/** A window to render into, with the bits of the preload the store reaches for. */
function installDom(): JSDOM {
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

  return dom
}

test('windowNavigationHistory: Back works through the Extensions page and its catalogue, with the chats beside them', async () => {
  // The bug (owner, 2026-12-03): after opening Extensions, Back returned the
  // main area to the chat but left the sidebar on the Extensions drawer, and
  // the person had to click Home to see their chats. Extensions is a page now
  // and the sidebar keeps the chats beside it, so every step shows them. This
  // drives the window's own recorder, step and restore against the real
  // store, and reads the answer off the real sidebar.

  const dom = installDom()

  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { default: WorkspaceSidebar } = await import('./WorkspaceSidebar')
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  const { selectActiveWorkspaceId, windowChatView } = await import('../../store/windowChatViews')
  const { EXTENSIONS_CATALOGUE_SURFACE_ID, EXTENSIONS_PAGE_SURFACE_ID } = await import('./extensionsPage')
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
    const activeGlobalSurface = useWorkspaceStore((s) => s.activeGlobalSurface)
    const workspaceId = useWorkspaceStore(selectActiveWorkspaceId)
    const location = React.useMemo(
      () =>
        windowNavLocation({
          surfaceId: activeGlobalSurface,
          surfaceView: null,
          newChatOpen: false,
          workspaceId,
        }),
      [activeGlobalSurface, workspaceId],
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
    chats: chatsShowing(),
  })
  const extensions = { page: EXTENSIONS_PAGE_SURFACE_ID, chats: true }
  const catalogue = { page: EXTENSIONS_CATALOGUE_SURFACE_ID, chats: true }
  const chat = (id: string) => ({ page: id, chats: true })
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

    // Extensions, as the rail's glyph opens it: the page, with the chats beside it.
    act(() => store().openGlobalSurface(EXTENSIONS_PAGE_SURFACE_ID))
    await settle()
    assert.deepEqual(where(), extensions, 'Extensions is a page, and the sidebar keeps the chats')

    // The bug as reported: Back returns to the chat, and the chats never left.
    await press(-1)
    assert.deepEqual(where(), chat('w1'), 'Back from Extensions is the chat')
    await press(1)
    assert.deepEqual(where(), extensions, 'Forward brings Extensions back')

    // Browse plugins and skills opens the catalogue in the same main area: a page, not
    // a pop-up, and a stop of its own.
    act(() => store().openGlobalSurface(EXTENSIONS_CATALOGUE_SURFACE_ID))
    await settle()
    assert.deepEqual(where(), catalogue, 'the catalogue fills the main area beside the chats')
    assert.equal(store().activeModalSurface, null, 'and no pop-up opens')

    // Open a chat (as its row does), then walk back through both pages.
    act(() => store().setActiveWorkspaceForWindow('win1', 'w2'))
    await settle()
    assert.deepEqual(where(), chat('w2'), 'opening Bravo shows it')
    await press(-1)
    assert.deepEqual(where(), catalogue, 'Back shows the catalogue again')
    await press(-1)
    assert.deepEqual(where(), extensions, 'Back again shows the Extensions page')
    await press(-1)
    assert.deepEqual(where(), chat('w1'), 'and once more Alpha')
    await press(1)
    await press(1)
    await press(1)
    assert.deepEqual(where(), chat('w2'), 'Forward retraces the same places')
  } finally {
    act(() => root.unmount())
  }
})

test('windowNavigationHistory: Settings opens at a section, and Back walks its sections back to where you were', async () => {
  // Settings and Usage are pages, not pop-ups (owner, 2026-12-03), and both
  // are history entries. Settings' entry names its section, so Back steps
  // through the sections the person visited and then to the page they opened
  // Settings from.
  const dom = installDom()
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  const { SETTINGS_SURFACE_ID, USAGE_SURFACE_ID } = await import('../../store/slices/settingsSlice')
  const { selectActiveWorkspaceId, windowChatView } = await import('../../store/windowChatViews')
  const { EXTENSIONS_PAGE_SURFACE_ID } = await import('./extensionsPage')
  const { settingsPageView } = await import('../settings/settingsSections')
  const {
    navMovesInPlace,
    navSurfaceView,
    showNavLocation,
    surfaceEntryReachable,
    useWindowNavigationHistory,
    windowNavLocation,
  } = await import('./windowNavigationHistory')

  const createdAt = Date.now() - 60 * 60_000
  const workspaces = [
    { id: 'w1', name: 'Alpha', mode: 'standard', folderPath: '/Users/dev/proj', createdAt },
  ] as unknown as Workspace[]
  const windowState: WorkspaceWindowState = {
    id: 'win1',
    kind: 'primary',
    chats: [ownChatKey('w1')],
    activeChat: ownChatKey('w1'),
    bounds: null,
    isMaximized: false,
    displayId: null,
    createdAt: 1,
    lastFocusedAt: 1,
  }
  useWorkspaceStore.setState({
    workspaces,
    chatViews: [windowChatView(ownChatView('w1'))],
    activeChat: ownChatKey('w1'),
    primaryWorkspaceWindowId: 'win1',
    workspaceWindows: [windowState],
    activeGlobalSurface: null,
    activeModalSurface: null,
  })

  const noop = () => {}
  let stepRef: ((direction: -1 | 1) => boolean) | null = null
  // The location exactly as WorkspaceManager derives it.
  function Window() {
    const surfaceId = useWorkspaceStore((s) => s.activeGlobalSurface)
    const settingsSection = useWorkspaceStore((s) => s.settingsOverlay.initialTab)
    const inPlace = useWorkspaceStore(navMovesInPlace)
    const workspaceId = useWorkspaceStore(selectActiveWorkspaceId)
    const location = React.useMemo(
      () =>
        windowNavLocation({
          surfaceId,
          surfaceView: navSurfaceView({ surfaceId, publishedView: null, settingsSection }),
          newChatOpen: false,
          workspaceId,
        }),
      [surfaceId, settingsSection, workspaceId],
    )
    const step = useWindowNavigationHistory(location, { inPlace })
    stepRef = (direction) => {
      // The window's own reachability rule, with no module door registered:
      // the app's pages resolve from the app, so they stay reachable.
      const entry = step(direction, (candidate) =>
        candidate.kind === 'surface'
          ? surfaceEntryReachable(
              candidate.id,
              () => undefined,
              () => true,
            )
          : true,
      )
      if (!entry) return false
      showNavLocation(entry, { windowId: 'win1', openNewChat: noop, parkNewChat: noop })
      return true
    }
    return null
  }

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve()
    act(() => {})
  }
  const store = () => useWorkspaceStore.getState()
  const where = () => {
    const page = store().activeGlobalSurface ?? selectActiveWorkspaceId(store())
    return {
      page,
      ...(page === SETTINGS_SURFACE_ID ? { section: settingsPageView(store().settingsOverlay.initialTab) } : {}),
    }
  }
  const settings = (section: string) => ({ page: SETTINGS_SURFACE_ID, section })
  const press = async (direction: -1 | 1): Promise<void> => {
    let moved = false
    act(() => {
      moved = stepRef!(direction)
    })
    assert.ok(moved, `${direction === -1 ? 'Back' : 'Forward'} has somewhere to go`)
    await settle()
  }

  try {
    act(() => root.render(React.createElement(Window)))
    await settle()
    assert.deepEqual(where(), { page: 'w1' })

    // A deep link (a CLI update's toast, the palette) lands on its section.
    act(() => store().openSettingsOverlay({ initialTab: 'agents' }))
    await settle()
    assert.deepEqual(where(), settings('agents'), 'Settings opens as a page, on the section it was asked for')
    assert.equal(store().activeModalSurface, null, 'and no pop-up opens')

    // Picking a section, as its row in the sidebar does.
    act(() => store().setSettingsSection('appearance'))
    await settle()
    assert.deepEqual(where(), settings('appearance'))

    await press(-1)
    assert.deepEqual(where(), settings('agents'), 'Back returns to the section before')
    await press(-1)
    assert.deepEqual(where(), { page: 'w1' }, 'and then to the chat Settings was opened from')
    await press(1)
    await press(1)
    assert.deepEqual(where(), settings('appearance'), 'Forward retraces the sections')

    // The arrow keys walk the sections with the selection following focus.
    // That moves the Settings entry rather than adding a stop for each
    // section passed (integration review F5).
    for (const section of ['shortcuts', 'browser', 'advanced']) {
      act(() => store().setSettingsSection(section, { inPlace: true }))
      await settle()
    }
    assert.deepEqual(where(), settings('advanced'))
    await press(-1)
    assert.deepEqual(where(), settings('agents'), 'Back skips the sections that the arrows passed')
    await press(1)
    assert.deepEqual(where(), settings('advanced'), 'and Forward returns to where the arrows stopped')

    // Opened from the Extensions page.
    act(() => store().openGlobalSurface(EXTENSIONS_PAGE_SURFACE_ID))
    await settle()
    act(() => store().openSettingsOverlay())
    await settle()
    assert.deepEqual(where(), settings('general'), 'a plain open starts on General')

    // Usage is a page too.
    act(() => store().openGlobalSurface(USAGE_SURFACE_ID))
    await settle()
    assert.deepEqual(where(), { page: USAGE_SURFACE_ID })
    await press(-1)
    assert.deepEqual(where(), settings('general'), 'Back from Usage is Settings again')
    await press(-1)
    assert.deepEqual(
      where(),
      { page: EXTENSIONS_PAGE_SURFACE_ID },
      'and Back from Settings is the page it was opened over',
    )
  } finally {
    act(() => root.unmount())
  }
})

test('windowNavigationHistory: the Extensions page keeps its filter and search through the catalogue and Back', async () => {
  // The bug (integration review, F1): the page held its filter and search in
  // its own state, and it unmounts when the catalogue opens. Back, and the
  // catalogue's back chevron, then brought the page back on All with an empty
  // search. The store holds both now, and the filter is the page's history view.
  const dom = installDom()
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  const { selectActiveWorkspaceId, windowChatView } = await import('../../store/windowChatViews')
  const { EXTENSIONS_CATALOGUE_SURFACE_ID, EXTENSIONS_PAGE_SURFACE_ID } = await import('./extensionsPage')
  const { navMovesInPlace, navSurfaceView, showNavLocation, useWindowNavigationHistory, windowNavLocation } =
    await import('./windowNavigationHistory')

  const workspaces = [
    { id: 'w1', name: 'Alpha', mode: 'standard', folderPath: '/Users/dev/proj', createdAt: 1 },
  ] as unknown as Workspace[]
  useWorkspaceStore.setState({
    workspaces,
    chatViews: [windowChatView(ownChatView('w1'))],
    activeChat: ownChatKey('w1'),
    primaryWorkspaceWindowId: 'win1',
    workspaceWindows: [
      {
        id: 'win1',
        kind: 'primary',
        chats: [ownChatKey('w1')],
        activeChat: ownChatKey('w1'),
        bounds: null,
        isMaximized: false,
        displayId: null,
        createdAt: 1,
        lastFocusedAt: 1,
      },
    ],
    activeGlobalSurface: null,
    activeModalSurface: null,
    extensionsPage: { filter: 'all', query: '' },
  })

  const noop = () => {}
  let stepRef: ((direction: -1 | 1) => boolean) | null = null
  function Window() {
    const surfaceId = useWorkspaceStore((s) => s.activeGlobalSurface)
    const extensionsFilter = useWorkspaceStore((s) => s.extensionsPage.filter)
    const settingsSection = useWorkspaceStore((s) => s.settingsOverlay.initialTab)
    const inPlace = useWorkspaceStore(navMovesInPlace)
    const workspaceId = useWorkspaceStore(selectActiveWorkspaceId)
    const location = React.useMemo(
      () =>
        windowNavLocation({
          surfaceId,
          surfaceView: navSurfaceView({ surfaceId, publishedView: null, settingsSection, extensionsFilter }),
          newChatOpen: false,
          workspaceId,
        }),
      [surfaceId, extensionsFilter, settingsSection, workspaceId],
    )
    const step = useWindowNavigationHistory(location, { inPlace })
    stepRef = (direction) => {
      const entry = step(direction, () => true)
      if (!entry) return false
      showNavLocation(entry, { windowId: 'win1', openNewChat: noop, parkNewChat: noop })
      return true
    }
    return null
  }

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const settle = async (): Promise<void> => {
    for (let i = 0; i < 12; i += 1) await Promise.resolve()
    act(() => {})
  }
  const store = () => useWorkspaceStore.getState()
  const where = () => {
    const page = store().activeGlobalSurface ?? selectActiveWorkspaceId(store())
    return page === EXTENSIONS_PAGE_SURFACE_ID ? { page, ...store().extensionsPage } : { page }
  }
  const extensions = (filter: string, query = '') => ({ page: EXTENSIONS_PAGE_SURFACE_ID, filter, query })
  const press = async (direction: -1 | 1): Promise<void> => {
    let moved = false
    act(() => {
      moved = stepRef!(direction)
    })
    assert.ok(moved, `${direction === -1 ? 'Back' : 'Forward'} has somewhere to go`)
    await settle()
  }

  try {
    act(() => root.render(React.createElement(Window)))
    await settle()

    act(() => store().openExtensionsPage())
    await settle()
    assert.deepEqual(where(), extensions('all'), 'the rail opens the page on All')

    act(() => store().setExtensionsPageFilter('skills'))
    act(() => store().setExtensionsPageQuery('lint'))
    await settle()
    assert.deepEqual(where(), extensions('skills', 'lint'))

    // A skill row opens the catalogue, which unmounts the page.
    act(() => store().openGlobalSurface(EXTENSIONS_CATALOGUE_SURFACE_ID))
    await settle()
    await press(-1)
    assert.deepEqual(where(), extensions('skills', 'lint'), 'Back returns to Skills, with the search still typed')

    // The catalogue's back chevron opens its parent page by id.
    act(() => store().openGlobalSurface(EXTENSIONS_CATALOGUE_SURFACE_ID))
    await settle()
    act(() => store().openGlobalSurface(EXTENSIONS_PAGE_SURFACE_ID))
    await settle()
    assert.deepEqual(where(), extensions('skills', 'lint'), 'the chevron returns to Skills as well')

    // Each filter is a stop of its own, and the search is not.
    act(() => store().setExtensionsPageFilter('mcp'))
    await settle()
    await press(-1)
    assert.equal(store().extensionsPage.filter, 'skills', 'Back steps from MCP servers to Skills')
    await press(1)
    assert.equal(store().extensionsPage.filter, 'mcp', 'and Forward to MCP servers again')

    // A caller that names a filter lands on it with the search cleared.
    act(() => store().setActiveWorkspaceForWindow('win1', 'w1'))
    await settle()
    act(() => store().openExtensionsPage({ filter: 'mcp' }))
    await settle()
    assert.deepEqual(where(), extensions('mcp'), '"Add a server" lands on MCP servers with nothing filtered out')

    // A plain open from somewhere else starts on All, as Settings starts on General.
    act(() => store().setActiveWorkspaceForWindow('win1', 'w1'))
    await settle()
    act(() => store().openExtensionsPage())
    await settle()
    assert.deepEqual(where(), extensions('all'))

    // Arrowing through Settings, then leaving it for this page: the arrows'
    // in-place move belongs to Settings alone, so a filter picked here is a
    // stop of its own (the sign-off review's R2-1).
    act(() => store().openSettingsOverlay({ initialTab: 'general' }))
    await settle()
    act(() => store().setSettingsSection('appearance', { inPlace: true }))
    await settle()
    act(() => store().openExtensionsPage())
    await settle()
    act(() => store().setExtensionsPageFilter('skills'))
    await settle()
    await press(-1)
    assert.deepEqual(where(), extensions('all'), 'Back from Skills is All, not Settings')
  } finally {
    act(() => root.unmount())
  }
})
