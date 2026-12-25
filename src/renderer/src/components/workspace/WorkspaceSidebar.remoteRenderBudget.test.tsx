import { JSDOM } from 'jsdom'
import { expect, test, vi } from 'vitest'
import { installRenderCounter } from '../../../../../tests/render-counter'
import { terminalsDouble } from '../../studio/terminals.double'

vi.mock('../../studio/terminals', () => import('../../studio/terminals.double'))

// How many of another machine's rows render for what happens all day there and
// here: one chat of it starting a turn, its session list read again, and the
// clock ticking. This computer's rows are held by the sidebar's own budget.

const ROWS = 40
const HOUR = 3_600_000

// The relative clock's interval, driven by hand so a tick is one step here.
vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] })

test("another machine's rows render only when they read differently", async () => {
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  class NoopResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  Object.assign(dom.window, {
    matchMedia: () => ({ matches: false, addEventListener: () => {}, removeEventListener: () => {} }),
    ResizeObserver: NoopResizeObserver,
  })
  const { window } = dom
  Object.assign(globalThis, {
    window,
    document: window.document,
    navigator: window.navigator,
    HTMLElement: window.HTMLElement,
    HTMLInputElement: window.HTMLInputElement,
    HTMLTextAreaElement: window.HTMLTextAreaElement,
    Element: window.Element,
    Node: window.Node,
    getComputedStyle: window.getComputedStyle,
    localStorage: window.localStorage,
    ResizeObserver: NoopResizeObserver,
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  terminalsDouble.listTerminals = async () => []
  terminalsDouble.onTerminalSessionsDelta = () => () => {}
  const api = {
    platform: 'darwin',
    detectProjectLogo: async () => null,
    getGitRepositoryIdentity: async () => null,
    getWorkspaceChangeSummary: async () => null,
  }
  Object.assign(window, { api })

  const now = Date.now()
  // Half an hour past the hour, so no label moves while the test runs.
  const conversations = Array.from({ length: ROWS }, (_, index) => ({
    workspaceId: `rw${index}`,
    agentId: 'agent-1',
    title: 'Agent one',
    chatTitle: `Chat ${index}`,
    phase: 'completed',
    updatedAt: now - (index + 1.5) * HOUR,
    createdAt: now - 100 * HOUR,
    lastTurnEndedAt: now - (index + 1.5) * HOUR,
    lastVisitedAt: now,
    lastUserMessageAt: now - (index + 1.5) * HOUR,
    recencyAt: now - (index + 1.5) * HOUR,
    providerId: 'claude-agent',
    modelId: 'opus',
    turnCount: 2,
    lastSeq: 8,
  }))
  const sessions: unknown[] = []
  const { fakePairedStudios } = await import('../../studio/environmentStudio.double')
  const studio = fakePairedStudios(api, {
    'conversation.list': () => structuredClone({ conversations }),
    'session.list': () => structuredClone({ ok: true, sessions }),
    'workspaces.list': () => ({
      workspaces: conversations.map(({ workspaceId, chatTitle }) => ({
        id: workspaceId,
        name: chatTitle,
        mode: 'standard',
        folderPath: '/Users/dev/acme',
        repository: null,
      })),
    }),
  })
  const { followEnvironmentChats } = await import('../../studio/environmentChats')
  followEnvironmentChats([{ route: 'ssh:build-box', name: 'build-box' }])

  const counter = installRenderCounter()
  const { act, createElement } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { default: WorkspaceSidebar } = await import('./WorkspaceSidebar')
  const { serveWindowChats } = await import('../../studio/windowStudioChats.double')
  const noop = () => {}
  const props = {
    workspaces: [],
    activeWorkspaceId: null,
    workspaceWindowId: 'win1',
    isDetachedWindow: false,
    sidebarCollapsed: false,
    chromeSlot: null,
    activityByWorkspaceId: {},
    residentWorkspaceIds: new Set<string>(),
    terminalRecencyByWorkspaceId: {},
    onSelectWorkspace: noop,
    onOpenRemoteSession: noop,
    onNewChat: noop,
    onNewChatInFolder: noop,
    onSetSidebarCollapsed: noop,
    onSetSidebarWidth: noop,
    sidebarWidth: 260,
  } as unknown as Parameters<typeof WorkspaceSidebar>[0]
  const container = window.document.createElement('div')
  window.document.body.appendChild(container)
  const root = createRoot(container)
  // Past the source's own settling of a burst, for the sessions and then the rows.
  const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 700)))
  serveWindowChats(api, [])
  await act(async () => root.render(createElement(WorkspaceSidebar, props)))
  await settle()
  const drawn = container.querySelectorAll('[data-remote-conversation]').length
  expect(drawn).toBeGreaterThanOrEqual(ROWS)

  const rendersOf = async (happens: () => void) => {
    counter.reset()
    await act(async () => happens())
    await settle()
    return counter.renders('RemoteConversationRow')
  }
  const event = (type: string) =>
    studio.push('conversation.events', { type, sessionId: 's-1', workspaceId: 'rw3', agentId: 'agent-1' })

  const turn = await rendersOf(() => {
    conversations[3]!.phase = 'running'
    event('turn_started')
    studio.push('conversations.changed', { what: 'conversations' })
  })
  const sessionsOnly = await rendersOf(() => event('session_updated'))
  const browse = await rendersOf(() => studio.push('conversations.changed', { what: 'workspaces' }))
  const tick = await rendersOf(() => vi.advanceTimersByTime(30_000))
  expect({ turn, sessionsOnly, browse, tick }).toEqual({ turn: 1, sessionsOnly: 0, browse: 0, tick: 0 })
  expect(container.querySelector('[data-remote-conversation$="rw3"] .working-mark')).not.toBeNull()

  // A label that did move is drawn.
  const first = () => container.querySelector('[data-remote-conversation$="rw0"]')?.textContent
  expect(first()).toContain('1h')
  vi.spyOn(Date, 'now').mockImplementation(() => now + 2 * HOUR)
  expect(await rendersOf(() => vi.advanceTimersByTime(30_000))).toBeGreaterThan(0)
  expect(first()).toContain('3h')
  vi.mocked(Date.now).mockRestore()

  await act(async () => root.unmount())
  followEnvironmentChats([])
})
