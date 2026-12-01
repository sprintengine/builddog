import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { test } from 'vitest'

test('WorkspaceSidebar.settledInFront', async () => {
  // A settled chat you open (Settings ▸ Settled chats) keeps its row while it
  // is the chat in front, and leaves the rail once you leave it, on whichever
  // environment it lives: this computer, an SSH machine, a paired desktop.
  // Before, only this computer's kept its row; another environment's opened
  // with nothing in front of it on the rail.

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
  const { STUDIO_CHAT_ROWS_CAPABILITY } = await import('../../../../../packages/studio-protocol/src/public')
  const studio = fakePairedStudios(domWindow.api as object)
  // Each environment lists one chat it has settled, and one still going.
  const environment = (settledId: string, settledName: string, goingName: string) => ({
    capabilities: new Set([...PAIRED_STUDIO_CAPABILITIES, STUDIO_CHAT_ROWS_CAPABILITY]),
    answers: {
      'workspaces.list': () => ({
        workspaces: [
          {
            id: settledId,
            name: settledName,
            mode: 'standard',
            folderPath: '/Users/dev/p',
            repository: null,
            settledAt: 1,
          },
          { id: `${settledId}-going`, name: goingName, mode: 'standard', folderPath: '/Users/dev/p', repository: null },
        ],
      }),
      'conversation.list': () => ({ conversations: [] }),
      'session.list': () => ({ ok: true, sessions: [] }),
    },
  })
  studio.served.set('c1', environment('rw1', 'Paired rest', 'Paired going'))
  studio.served.set('ssh:m1', environment('sw1', 'Build box rest', 'Build box going'))
  const { followEnvironmentChats } = await import('../../studio/environmentChats')
  followEnvironmentChats([
    { route: 'tailnet:c1', name: 'mac-mini' },
    { route: 'ssh:m1', name: 'build-box' },
  ])

  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { default: WorkspaceSidebar } = await import('./WorkspaceSidebar')
  const { serveWindowChats } = await import('../../studio/windowStudioChats.double')
  type SidebarProps = Parameters<typeof WorkspaceSidebar>[0]
  type Workspace = SidebarProps['workspaces'][number]
  const noop = () => {}
  const local = [
    { id: 'w1', name: 'Alpha', mode: 'standard', folderPath: '/projA' },
    { id: 'w2', name: 'Local rest', mode: 'standard', folderPath: '/projA', settledAt: 1 },
  ] as unknown as Workspace[]
  // What this window holds of the other two: the SSH machine's copy, and the
  // paired chat attached here. Opening each from Settled chats puts it in front.
  const held = [
    {
      id: 'sw1',
      name: 'Build box rest',
      mode: 'standard',
      folderPath: '/Users/dev/p',
      environment: { kind: 'ssh', id: 'm1', label: 'build-box' },
    },
    {
      id: 'pw1',
      name: 'Paired rest',
      mode: 'standard',
      folderPath: null,
      remoteOrigin: {
        connectionId: 'c1',
        machineName: 'mac-mini',
        workspaceId: 'rw1',
        workspaceRoot: '/Users/dev/p',
        workspaceName: 'p',
      },
    },
  ] as unknown as Workspace[]
  // The chat in front is the window's active view (`windowChatViews.ts`):
  // the store holds a view of each record's chat, the one in front active.
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  const { windowViewsOf } = await import('../../utils/windowViews.test-helper')
  const inFront = (activeWorkspaceId: string) =>
    useWorkspaceStore.setState(
      windowViewsOf([...local, ...held] as Parameters<typeof windowViewsOf>[0], {
        active: activeWorkspaceId,
        windowId: 'win1',
      }),
    )
  const props = (activeWorkspaceId: string) =>
    ({
      workspaces: [...local, ...held],
      activeWorkspaceId,
      workspaceWindowId: 'win1',
      isDetachedWindow: false,
      sidebarCollapsed: false,
      chromeSlot: null,
      activityByWorkspaceId: {},
      residentWorkspaceIds: new Set<string>(),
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
    }) as unknown as SidebarProps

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
  const tree = () => container.querySelector('[role="tree"]')?.textContent ?? container.textContent ?? ''
  const rested = ['Local rest', 'Build box rest', 'Paired rest']
  try {
    act(() => {
      serveWindowChats(window.api, local)
      inFront('w1')
      root.render(React.createElement(WorkspaceSidebar, props('w1')))
    })
    await settle()
    assert.ok(tree().includes('Build box going') && tree().includes('Paired going'), `both machines draw: ${tree()}`)
    for (const name of rested) assert.ok(!tree().includes(name), `${name} rests off the rail`)

    for (const [id, name] of [
      ['w2', 'Local rest'],
      ['sw1', 'Build box rest'],
      ['pw1', 'Paired rest'],
    ] as const) {
      act(() => {
        inFront(id)
        root.render(React.createElement(WorkspaceSidebar, props(id)))
      })
      await settle()
      assert.ok(tree().includes(name), `${name}, opened, keeps its row while it is in front: ${tree()}`)
      for (const other of rested.filter((candidate) => candidate !== name))
        assert.ok(!tree().includes(other), `${other} still rests off the rail`)
    }

    act(() => {
      inFront('w1')
      root.render(React.createElement(WorkspaceSidebar, props('w1')))
    })
    await settle()
    for (const name of rested) assert.ok(!tree().includes(name), `${name} leaves the rail once it is left`)
  } finally {
    act(() => {
      root.unmount()
    })
    followEnvironmentChats([])
  }
})
