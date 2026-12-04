import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { test, vi } from 'vitest'
import { terminalsDouble } from '../../studio/terminals.double'

vi.mock('../../studio/terminals', () => import('../../studio/terminals.double'))

// Right-click a chat ▸ Move to project slides the menu to a page of the
// chat's machine's projects (one sliding menu, owner ruling 2026-12-03), the
// one it is in checked; choosing another asks that machine's Studio to move
// it (`conversation.move`), this computer's chats and a paired machine's
// alike. A chat in a worktree stays where it is, and the row says why. Snooze
// slides to its wake times the same way.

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

terminalsDouble.listTerminals = async () => []
terminalsDouble.onTerminalSessionsDelta = () => () => {}
terminalsDouble.closeTerminal = async () => {}

const settle = async (act: (work: () => void) => void): Promise<void> => {
  for (let round = 0; round < 6; round += 1) {
    for (let i = 0; i < 12; i += 1) await Promise.resolve()
    await new Promise((resolve) => setTimeout(resolve, 0))
    act(() => {})
  }
}

/** The rows of the menu's page in view, by their words. */
function rowsInView(): HTMLElement[] {
  const page = dom.window.document.querySelector<HTMLElement>('[data-sliding-menu-page][data-active="true"]')
  assert.ok(page, 'a page is in view')
  return [...page.querySelectorAll<HTMLElement>('[data-menu-item="true"]')].filter(
    (row) => row.closest('[data-sliding-menu-page]') === page && row.dataset.slidingMenuBack !== 'true',
  )
}

const rowNamed = (label: string) => rowsInView().find((row) => (row.textContent ?? '').trim().startsWith(label))

test('Move to project on a chat here slides to this computer’s projects and moves it there', async () => {
  domWindow.api = {
    platform: 'darwin',
    detectProjectLogo: async () => null,
    getWorkspaceChangeSummary: async () => null,
  }
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { default: WorkspaceSidebar } = await import('./WorkspaceSidebar')
  const { serveWindowChats } = await import('../../studio/windowStudioChats.double')
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  useWorkspaceStore.setState({ chatListView: 'projects' })
  type SidebarProps = Parameters<typeof WorkspaceSidebar>[0]
  type Workspace = SidebarProps['workspaces'][number]

  const createdAt = Date.now()
  const workspace = (id: string, name: string, fields: Partial<Workspace> = {}) =>
    ({ id, name, mode: 'standard', folderPath: '/Users/dev/acme', createdAt, ...fields }) as unknown as Workspace
  const workspaces = [
    workspace('w1', 'Alpha'),
    workspace('w2', 'Bravo', {
      folderPath: '/Users/dev/.sprintengine-worktrees/acme/chat-b',
      worktree: { sourcePath: '/Users/dev/acme', branch: 'agent/chat-b' },
    } as Partial<Workspace>),
    workspace('w7', 'Golf', { folderPath: '/Users/dev/site' }),
  ]
  const noop = () => {}
  const props = {
    workspaces,
    workspaceWindowId: 'win1',
    isDetachedWindow: false,
    sidebarCollapsed: false,
    chromeSlot: null,
    residentWorkspaceIds: new Set<string>(),
    activeWorkspaceId: 'w7',
    activityByWorkspaceId: { w1: 'idle', w2: 'idle', w7: 'idle' },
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
    authState: { authenticated: false },
    authMessage: null,
    accountOpen: false,
    setAccountOpen: noop,
    startLogin: noop,
    refreshAuthState: noop,
    logout: noop,
    openSettings: noop,
    settingsOpen: false,
  } as unknown as SidebarProps

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  let windowStudio: ReturnType<typeof serveWindowChats> | null = null
  act(() => {
    windowStudio = serveWindowChats(window.api, props.workspaces)
    root.render(React.createElement(WorkspaceSidebar, props))
  })
  await settle(act)
  const openMenuOn = async (id: string) => {
    const row = container.querySelector<HTMLElement>(`[data-workspace-id="${id}"]`)
    assert.ok(row, `row ${id} is drawn`)
    act(() => {
      row.dispatchEvent(
        new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
      )
    })
    await settle(act)
    assert.ok(dom.window.document.querySelector('[role="menu"]'), 'the menu opens')
  }
  try {
    // ── The row, and its page ──
    await openMenuOn('w1')
    const move = rowNamed('Move to project')
    assert.ok(move, 'the chat’s menu offers Move to project')
    assert.equal(move.getAttribute('aria-haspopup'), 'menu', 'and it slides to a page')
    assert.equal(move.hasAttribute('disabled'), false)
    act(() => move.click())
    await settle(act)
    const page = dom.window.document.querySelector('[data-sliding-menu-page][data-active="true"]')
    assert.equal(page?.getAttribute('role'), 'group')
    assert.equal(page?.getAttribute('aria-label'), 'Move to project', 'the page is named by its title')
    const projects = rowsInView().map((row) => (row.textContent ?? '').trim())
    assert.deepEqual(projects, ['acme', 'site'], 'this computer’s projects, in the sidebar’s order')
    assert.equal(rowNamed('acme')?.getAttribute('aria-checked'), 'true', 'the one it is in is checked')
    assert.equal(rowNamed('site')?.getAttribute('aria-checked'), 'false')
    assert.equal(dom.window.document.activeElement, rowNamed('acme'), 'focus lands on the project it is in')

    // ── Escape goes back a page, to the row that opened it ──
    act(() => {
      dom.window.document.activeElement!.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
      )
    })
    await settle(act)
    assert.ok(dom.window.document.querySelector('[role="menu"]'), 'the menu stays open')
    assert.equal(dom.window.document.activeElement, rowNamed('Move to project'), 'focus is back on the row')

    // ── ArrowRight slides in again; a pick moves it, there ──
    act(() => {
      rowNamed('Move to project')!.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true }),
      )
    })
    await settle(act)
    act(() => rowNamed('site')!.click())
    await settle(act)
    assert.equal(dom.window.document.querySelector('[role="menu"]'), null, 'a choice closes the menu')
    const moved = windowStudio!.writes().filter((write) => write.method === 'conversation.move')
    assert.equal(moved.length, 1, 'the chat’s own Studio is asked once')
    assert.equal(moved[0]!.params.workspaceId, 'w1')
    assert.equal(moved[0]!.params.folder, '/Users/dev/site')

    // ── A chat in a worktree stays with it, and says so ──
    await openMenuOn('w2')
    const off = rowNamed('Move to project')
    assert.ok(off, 'a worktree chat still shows the row')
    assert.equal(off.hasAttribute('disabled'), true, 'off')
    assert.match(off.textContent ?? '', /In a worktree/, 'saying why')
    act(() => {
      dom.window.document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    await settle(act)

    // ── Snooze slides to its wake times, and back ──
    await openMenuOn('w7')
    const snooze = rowNamed('Snooze')
    assert.ok(snooze)
    act(() => snooze.click())
    await settle(act)
    assert.equal(
      dom.window.document.querySelector('[data-sliding-menu-page][data-active="true"]')?.getAttribute('aria-label'),
      'Snooze until',
    )
    assert.ok(rowNamed('In 1 hour'), 'the wake times are the page’s rows')
    const back = dom.window.document.querySelector<HTMLElement>(
      '[data-sliding-menu-page][data-active="true"] [data-sliding-menu-back="true"]',
    )
    assert.ok(back, 'the page has its back arrow')
    act(() => back.click())
    await settle(act)
    assert.ok(rowNamed('Move to project'), 'back on the first page')
  } finally {
    act(() => root.unmount())
    container.remove()
  }
})

test('Move to project on a paired machine’s chat offers that machine’s projects, where it takes the move', async () => {
  const connection = {
    id: 'c1',
    machineName: 'mac-mini',
    endpoint: '100.64.0.9:8471',
    deviceId: 'tnd_1',
    deviceName: 'mini',
    scopes: ['workspace:read', 'conversation:read', 'conversation:operate'],
    pairedAt: '2026-10-08T00:00:00.000Z',
    lastConnectedAt: null,
    pairedVia: 'request',
  }
  const hour = 60 * 60_000
  // One clock read for every chat, and each chat a set distance before it: two
  // reads a millisecond apart on a slow runner made the second chat the newer
  // one and turned the order of the machine's projects around.
  const now = Date.now()
  const chat = (workspaceId: string, chatTitle: string, hoursAgo: number) => ({
    workspaceId,
    chatTitle,
    agentId: `agent-${workspaceId}`,
    title: 'Agent',
    phase: 'completed',
    updatedAt: now - hoursAgo * hour,
    createdAt: now - 5 * hour,
    providerId: 'claude-agent',
    modelId: 'opus',
    turnCount: 2,
    lastSeq: 8,
  })
  const folders: Record<string, string> = { rw1: '/Users/dev/parser', rw2: '/Users/dev/docs' }
  domWindow.api = {
    platform: 'darwin',
    detectProjectLogo: async () => null,
    getGitRepositoryIdentity: async () => null,
    onTailnetEvent: () => () => {},
    onMeshEvent: () => () => {},
    tailnetGetStatus: async () => ({
      enabled: true,
      running: true,
      endpoint: null,
      port: 8471,
      tailnetAddress: '100.64.0.5',
      lastError: null,
      notifications: true,
      devices: [],
      pairing: null,
      pairRequests: [],
    }),
    tailnetGetLiveState: async () => ({ revision: 1, devices: [] }),
    meshListConnections: async () => [connection],
    meshGetLiveState: async () => ({ revision: 1, requests: [], reachability: [] }),
  }
  const { fakePairedStudios, PAIRED_STUDIO_CAPABILITIES } = await import('../../studio/environmentStudio.double')
  const studio = fakePairedStudios(
    domWindow.api as object,
    {
      'conversation.list': () => ({
        conversations: [chat('rw1', 'Review the parser', 2), chat('rw2', 'Write the guide', 3)],
      }),
      'workspaces.list': () => ({
        workspaces: Object.entries(folders).map(([id, folderPath]) => ({
          id,
          name: 'chat',
          mode: 'standard',
          folderPath,
          repository: null,
        })),
      }),
      'conversation.move': (params) => ({ folderPath: params.folder, project: params.folder }),
    },
    { capabilities: [...PAIRED_STUDIO_CAPABILITIES, 'chat-move'] },
  )
  const { followEnvironmentChats } = await import('../../studio/environmentChats')
  followEnvironmentChats([{ route: 'tailnet:c1', name: 'mac-mini' }])

  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { default: WorkspaceSidebar } = await import('./WorkspaceSidebar')
  const { serveWindowChats } = await import('../../studio/windowStudioChats.double')
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  useWorkspaceStore.setState({ chatListView: 'projects' })
  type SidebarProps = Parameters<typeof WorkspaceSidebar>[0]
  const noop = () => {}
  const props = {
    workspaces: [{ id: 'w1', name: 'Alpha', mode: 'standard', folderPath: '/projA' }],
    activeWorkspaceId: 'w1',
    workspaceWindowId: 'win1',
    isDetachedWindow: false,
    sidebarCollapsed: false,
    chromeSlot: null,
    activityByWorkspaceId: {},
    residentWorkspaceIds: new Set<string>(),
    terminalRecencyByWorkspaceId: {},
    onSelectWorkspace: noop,
    onOpenRemoteSession: noop,
    onMoveWorkspaceToNewWindow: noop,
    onMoveWorkspaceToMainWindow: noop,
    onCloseWorkspace: noop,
    onForgetFolder: noop,
    onNewChat: noop,
    onNewChatInFolder: noop,
    onRevealFolder: noop,
    onSetSidebarCollapsed: noop,
    sidebarWidth: 260,
    onSetSidebarWidth: noop,
    authState: { authenticated: false },
    authMessage: null,
    accountOpen: false,
    setAccountOpen: noop,
    startLogin: noop,
    refreshAuthState: noop,
    logout: noop,
    openSettings: noop,
    settingsOpen: false,
  } as unknown as SidebarProps

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  try {
    act(() => {
      serveWindowChats(window.api, props.workspaces)
      root.render(React.createElement(WorkspaceSidebar, props))
    })
    await settle(act)
    const row = [...container.querySelectorAll<HTMLElement>('[data-remote-conversation]')].find((candidate) =>
      (candidate.textContent ?? '').includes('Review the parser'),
    )
    assert.ok(row, 'the paired machine’s chat is drawn')
    act(() => {
      row.dispatchEvent(new dom.window.MouseEvent('contextmenu', { bubbles: true, clientX: 10, clientY: 10 }))
    })
    await settle(act)
    const move = rowNamed('Move to project')
    assert.ok(move, 'a machine that takes the move offers it')
    act(() => move.click())
    await settle(act)
    assert.deepEqual(
      rowsInView().map((entry) => (entry.textContent ?? '').trim()),
      ['parser', 'docs'],
      'that machine’s projects, by the folders there',
    )
    assert.equal(rowNamed('parser')?.getAttribute('aria-checked'), 'true')
    act(() => rowNamed('docs')!.click())
    await settle(act)
    const asked = studio.writes().filter((write) => write.method === 'conversation.move')
    assert.equal(asked.length, 1)
    assert.equal(asked[0]!.connectionId, 'c1', 'asked of that machine, over its pairing')
    assert.equal(asked[0]!.params.workspaceId, 'rw1')
    assert.equal(asked[0]!.params.folder, '/Users/dev/docs')
  } finally {
    act(() => root.unmount())
    container.remove()
    followEnvironmentChats([])
  }
})
