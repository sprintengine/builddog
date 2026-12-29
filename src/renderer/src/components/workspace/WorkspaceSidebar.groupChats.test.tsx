import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { beforeAll, beforeEach, test, vi } from 'vitest'
import { terminalsDouble } from '../../studio/terminals.double'
import { CHAT_ROW_PRESETS } from './sidebar/chatRowLayout'
import { windowProjectOf } from '../projects/projects.double'

vi.mock('../../studio/terminals', () => import('../../studio/terminals.double'))

// How the rail groups its chats: by project, by status, or all together. The
// default is a setting; the menu beside New chat changes it for one window.
// By status lists what waits on the person and folds every working chat into
// a closed Working shelf at the foot of the list.

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
})

type Harness = Awaited<ReturnType<typeof makeHarness>>
let harness: Harness

async function makeHarness() {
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
  dom.window.document.hasFocus = () => true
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
  domWindow.api = {
    platform: 'darwin',
    detectProjectLogo: async () => null,
    getWorkspaceChangeSummary: async () => null,
  }

  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  const { default: WorkspaceSidebar } = await import('./WorkspaceSidebar')
  const { ConfirmDialogProvider } = await import('../ui')
  // This computer's chats are the rows its own Studio lists.
  const { serveWindowChats } = await import('../../studio/windowStudioChats.double')
  type SidebarProps = Parameters<typeof WorkspaceSidebar>[0]
  type Workspace = SidebarProps['workspaces'][number]

  const now = Date.now()
  const workspace = (id: string, name: string, folderPath: string, minutesAgo: number) =>
    ({
      id,
      name,
      mode: 'standard',
      folderPath,
      createdAt: now - 120 * 60_000,
      lastUserMessageAt: now - minutesAgo * 60_000,
    }) as unknown as Workspace
  const noop = () => {}
  const workspaces = [
    workspace('w1', 'Alpha', '/projA', 1),
    workspace('w2', 'Bravo', '/projA', 2),
    workspace('w3', 'Charlie', '/projB', 3),
    workspace('w4', 'Delta', '/projB', 4),
  ]
  const base = {
    workspaces,
    activeWorkspaceId: 'w1',
    workspaceWindowId: 'win1',
    isDetachedWindow: false,
    sidebarCollapsed: false,
    chromeSlot: null,
    residentWorkspaceIds: new Set<string>(),
    activityByWorkspaceId: { w1: 'idle', w2: 'working', w3: 'needs-input', w4: 'working' },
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
  } as unknown as SidebarProps
  useWorkspaceStore.setState({ workspaces } as never)

  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  const settle = async (): Promise<void> => {
    for (let round = 0; round < 6; round += 1) {
      for (let i = 0; i < 12; i += 1) await Promise.resolve()
      await new Promise((resolve) => setTimeout(resolve, 0))
      act(() => {})
    }
  }
  const render = async (props: SidebarProps = base): Promise<void> => {
    act(() => {
      serveWindowChats(window.api, props.workspaces)
      root.render(React.createElement(ConfirmDialogProvider, null, React.createElement(WorkspaceSidebar, props)))
    })
    await settle()
  }
  const idsIn = (scope: Element | null) =>
    [...(scope?.querySelectorAll<HTMLElement>('[role="treeitem"][data-workspace-id]') ?? [])].map(
      (row) => row.dataset.workspaceId,
    )
  const tree = () => container.querySelector('[data-workspace-tree]')
  const byStatus = () => container.querySelector<HTMLElement>('section[aria-label="Chats by status"]')
  const workingShelf = () =>
    byStatus()?.querySelector<HTMLElement>('[role="group"][aria-label="Chats working"]') ?? null
  const workingFold = () =>
    byStatus()?.querySelector<HTMLButtonElement>(`button[aria-controls="${workingShelf()?.id ?? ''}"]`) ?? null
  const trigger = () =>
    container.querySelector<HTMLButtonElement>('button[aria-haspopup="menu"][aria-label^="Group chats"]')
  const option = (label: string) =>
    [...dom.window.document.querySelectorAll<HTMLButtonElement>('[role="menuitemradio"]')].find(
      (item) => item.textContent?.trim() === label,
    ) ?? null
  const reset = () =>
    useWorkspaceStore.setState({
      chatListView: 'all',
      sidebarShows: 'both',
      chatRowLayout: CHAT_ROW_PRESETS.verbose,
      workspaces,
    } as never)

  return {
    container,
    act,
    useWorkspaceStore,
    base,
    render,
    settle,
    tree,
    idsIn,
    byStatus,
    workingShelf,
    workingFold,
    trigger,
    option,
    reset,
  }
}

beforeAll(async () => {
  harness = await makeHarness()
})

beforeEach(() => {
  harness.reset()
})

test('by status leads with what waits on the person and folds working chats away, closed', async () => {
  const { act, useWorkspaceStore, render, settle, tree, idsIn, byStatus, workingShelf, workingFold } = harness
  useWorkspaceStore.setState({ chatListView: 'status' } as never)
  await render()

  assert.ok(byStatus(), 'the stream is drawn as the by-status list')
  assert.deepEqual(
    idsIn(tree()),
    ['w3', 'w1'],
    'the chat waiting on the person leads, ahead of a newer idle one, and the working chats are not in the list while their shelf is shut',
  )
  const fold = workingFold()
  assert.ok(fold, 'a Working shelf sits in the list')
  assert.equal(fold.getAttribute('aria-expanded'), 'false', 'closed until the person opens it')
  assert.match(fold.textContent ?? '', /Working\s*2/u, 'its count says how much is going on')

  act(() => fold.click())
  await settle()
  assert.deepEqual(idsIn(workingShelf()), ['w2', 'w4'], 'opened, newest message first')
  const ids = idsIn(tree())
  assert.ok(ids.indexOf('w3') < ids.indexOf('w2'), 'the shelf sits at the foot of the waiting chats')
})

test('by status sorts the open chat with the rest, and the shelf stands open for it', async () => {
  const { act, useWorkspaceStore, base, render, settle, idsIn, workingShelf, workingFold } = harness
  useWorkspaceStore.setState({ chatListView: 'status' } as never)
  await render({ ...base, activeWorkspaceId: 'w2' })

  assert.ok(idsIn(workingShelf()).includes('w2'), 'a chat at work is in the Working shelf, open or not')
  assert.match(workingFold()?.textContent ?? '', /Working\s*2/u)
  assert.equal(workingFold()?.getAttribute('aria-expanded'), 'true', 'its row is not hidden from the person reading it')

  act(() => workingFold()?.click())
  await settle()
  assert.equal(workingFold()?.getAttribute('aria-expanded'), 'false', 'the person can still fold it')
  act(() => workingFold()?.click())
  await settle()
})

test('by status does not need the Working section switch, and the switch puts nothing at the top', async () => {
  const { useWorkspaceStore, render, tree } = harness
  useWorkspaceStore.setState(
    (state) =>
      ({ chatListView: 'status', appSettings: { ...state.appSettings, sidebarWorkingSection: true } }) as never,
  )
  try {
    await render()
    assert.equal(tree()!.querySelector('section[aria-label="Working"]'), null, 'one Working place, not two')
  } finally {
    useWorkspaceStore.setState(
      (state) => ({ appSettings: { ...state.appSettings, sidebarWorkingSection: false } }) as never,
    )
  }
})

test('a pick from the menu beside New chat regroups the list and is saved as the chat list setting', async () => {
  const { act, useWorkspaceStore, render, settle, tree, byStatus, trigger, option } = harness
  await render()
  assert.ok(tree()!.querySelector('section[aria-label="All chats"]'), 'opens on the saved shape')
  assert.equal(trigger()!.getAttribute('aria-label'), 'Group chats')

  act(() => trigger()!.click())
  await settle()
  for (const label of ['By folder', 'By status', 'By date', 'All chats'])
    assert.ok(option(label), `${label} is offered`)
  assert.equal(option('All chats')!.getAttribute('aria-checked'), 'true', 'the shape in force is checked')

  act(() => option('By status')!.click())
  await settle()
  assert.ok(byStatus(), 'the list regroups at once')
  // The same setting Settings › Appearance writes, which the settings
  // envelope keeps across a closed window and a restart.
  assert.equal(useWorkspaceStore.getState().chatListView, 'status', 'the pick is the saved setting')
  assert.equal(trigger()!.getAttribute('aria-label'), 'Group chats', 'a saved pick is no filter, so nothing tints')

  act(() => option('By date')!.click())
  await settle()
  assert.equal(useWorkspaceStore.getState().chatListView, 'date')

  act(() => option('By folder')!.click())
  await settle()
  assert.equal(byStatus(), null)
  assert.ok(tree()!.querySelector('section header'), 'folders, one header per project')
  assert.equal(useWorkspaceStore.getState().chatListView, 'projects')
})

test('by connection files every chat under the machine it runs on, this computer first', async () => {
  const { useWorkspaceStore, render, tree, idsIn } = harness
  useWorkspaceStore.setState({ chatListView: 'machines' } as never)
  await render()
  const section = tree()!.querySelector('section[aria-label="Chats by connection"]')
  assert.ok(section, 'the stream is drawn as the by-connection list')
  const fold = section.querySelector<HTMLButtonElement>('button[aria-controls^="ws-connection-"]')
  assert.match(fold?.textContent ?? '', /This computer\s*4/u, 'one fold for this computer, with its count')
  assert.deepEqual(idsIn(section), ['w1', 'w2', 'w3', 'w4'], "in the stream's own order, newest message first")
})

test('one line per chat: the pieces before the title as chosen, and no line under it', async () => {
  const { container, useWorkspaceStore, render, settle } = harness
  useWorkspaceStore.setState({ chatRowLayout: { lines: [['icon', 'project', 'title', 'status']] } } as never)
  await render()
  const row = () => container.querySelector<HTMLElement>('[role="treeitem"][data-workspace-id="w1"]')!
  assert.equal(row().querySelectorAll(':scope > div.h-5').length, 0, 'no project line above the title')
  assert.match(row().textContent ?? '', /projA/u, 'the project is said on the title line')

  useWorkspaceStore.setState({ chatRowLayout: CHAT_ROW_PRESETS.condensed } as never)
  await settle()
  assert.doesNotMatch(row().textContent ?? '', /projA/u, 'the title alone, when that is the choice')
  assert.match(row().textContent ?? '', /Alpha/u)
})

test('title first: the project line moves under the title', async () => {
  const { container, useWorkspaceStore, render } = harness
  useWorkspaceStore.setState({
    chatRowLayout: { lines: [['title', 'status'], ['machine', 'icon', 'project'], ['agents']] },
  } as never)
  await render()
  const row = container.querySelector<HTMLElement>('[role="treeitem"][data-workspace-id="w1"]')!
  const lines = [...row.querySelectorAll<HTMLElement>(':scope > div')]
  const titleAt = lines.findIndex((line) => /Alpha/u.test(line.textContent ?? ''))
  const projectAt = lines.findIndex((line) => line.classList.contains('h-5') && /projA/u.test(line.textContent ?? ''))
  assert.ok(titleAt >= 0 && projectAt > titleAt, 'the title, then the project line under it')
})

test('projects are listed above the chats, a project’s chat is not among them, and either list can be left out', async () => {
  const { act, base, container, useWorkspaceStore, render, settle, tree, idsIn, trigger, option } = harness
  const project = windowProjectOf({ chatId: 'w1', work: { state: 'done', working: 0 } })
  await render({ ...base, projects: [project], onOpenProject: () => {} })
  const row = () => container.querySelector<HTMLElement>('[data-project-row="p1"]')
  assert.deepEqual(idsIn(tree()), ['w2', 'w3', 'w4'])
  assert.equal(row()?.getAttribute('aria-current'), 'true', 'its chat is on screen')
  assert.ok(row()!.compareDocumentPosition(tree()!.querySelector('[data-workspace-id="w2"]')!) & 4)

  // A pick leaves the menu open, so an earlier test may have.
  if (!option('Only projects')) act(() => trigger()!.click())
  await settle()
  assert.equal(option('Projects and chats')!.getAttribute('aria-checked'), 'true')
  act(() => option('Only projects')!.click())
  await settle()
  assert.equal(useWorkspaceStore.getState().sidebarShows, 'projects')
  assert.ok(row())
  assert.deepEqual(idsIn(tree()), [])

  act(() => option('Only chats')!.click())
  await settle()
  assert.equal(row(), null)
  assert.deepEqual(idsIn(tree()), ['w2', 'w3', 'w4'])
})
