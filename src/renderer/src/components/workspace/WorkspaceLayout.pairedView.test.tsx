import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, test, vi } from 'vitest'
import { chatViewOfWorkspace, windowChatView } from '../../store/windowChatViews'
import { partializeWorkspacePaneState } from '../../store/slices/workspacePaneSlice'
import { chatViewBody, parseChatView } from '../../../../shared/chat-views'
import { farViewOf, windowViewsOf, type SeedRecord } from '../../utils/windowViews.test-helper'

// A paired desktop's chat is opened here by its address (`chat_view.open`):
// its view is a window layer whether or not a record here stands for it. Its
// tabs are its agents, as its machine lists them, never a blank New chat. A
// view from before (a chat that stood in an attached record) holds panes
// following its own chat, which become that chat's agent tabs once.

// What the chat's machine lists of its agents, as the test says it.
const listed = vi.hoisted(() => ({
  agents: [] as { agentId: string; name: string }[],
  titles: [] as { agentId: string; createdAt: number; firstUserText: string }[],
  listeners: new Set<() => void>(),
}))
vi.mock('./otherMachines/listedChatAgents', async () => {
  const React = await import('react')
  const read = () => JSON.stringify(listed.agents)
  const NO_TITLES: typeof listed.titles = []
  return {
    listedAgentsOfChat: () => [...listed.agents],
    useListedAgentsOfChat: (route: string | null) => {
      const key = React.useSyncExternalStore((listener: () => void) => {
        listed.listeners.add(listener)
        return () => listed.listeners.delete(listener)
      }, read)
      return React.useMemo(() => (route ? (JSON.parse(key) as typeof listed.agents) : []), [key, route])
    },
    useListedChatTitle: () => null,
    useListedAgentTitles: (route: string | null) => (route ? listed.titles : NO_TITLES),
  }
})

// The panels that the chat's own machine lists, read off that machine in the app.
vi.mock('../extensions/surfaces/machinePanelRows', () => ({
  useMachineSurfacePanelRows: (environment: { route: string } | null) =>
    environment?.route === 'tailnet:c1' ? MACHINE_PANELS : null,
}))
const MACHINE_PANELS = [{ key: 'local.tasks', panel: 'tasks', title: 'Tasks', Glyph: () => null, elsewhere: true }]

const dom = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
})

type Modules = {
  React: typeof import('react')
  createRoot: typeof import('react-dom/client').createRoot
  WorkspaceLayout: typeof import('./WorkspaceLayout').default
  useWorkspaceStore: typeof import('../../store/workspaceStore').useWorkspaceStore
  modelRegistry: typeof import('../../utils/modelRegistry')
  flexlayout: typeof import('flexlayout-react')
  layoutTabActions: typeof import('./manager/layoutTabActions')
  mesh: typeof import('../../../../shared/tailnet-mesh')
}
let modules: Modules

beforeAll(async () => {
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

  // Nothing the layout asks of main matters here: subscriptions hand back an
  // unsubscribe, every read stays pending.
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
  const { createRoot } = await import('react-dom/client')
  modules = {
    React,
    createRoot,
    WorkspaceLayout: (await import('./WorkspaceLayout')).default,
    useWorkspaceStore: (await import('../../store/workspaceStore')).useWorkspaceStore,
    modelRegistry: await import('../../utils/modelRegistry'),
    flexlayout: await import('flexlayout-react'),
    layoutTabActions: await import('./manager/layoutTabActions'),
    mesh: await import('../../../../shared/tailnet-mesh'),
  }
})

const cleanups: Array<() => void> = []
afterEach(() => {
  while (cleanups.length) cleanups.pop()?.()
})

type JsonTab = { type: 'tab'; id: string; name: string; component: string; config?: Record<string, unknown> }
function layoutOf(tabs: readonly JsonTab[], selected = 0) {
  return {
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: tabs.length ? [{ type: 'tabset', id: 'ts1', selected, children: tabs }] : [],
    },
  }
}

async function mount(options: {
  layoutModel: unknown
  paired: boolean
  /** The paired desktop's chat to mount, when not the one the other tests share. */
  chatId?: string
  agents?: Record<string, unknown>
  /** The view as `chat_view.open` makes it: no window has laid it out yet. */
  neverLaidOut?: boolean
}): Promise<{ newChatOpened: () => number; layerId: string; unmount: () => void }> {
  const { React, createRoot, WorkspaceLayout, useWorkspaceStore, modelRegistry } = modules
  const { act } = React
  const seeded = windowViewsOf([
    {
      id: 'w1',
      name: 'Tidy the release notes',
      mode: 'standard',
      folderPath: null,
      agents: options.agents ?? {},
      layoutModel: options.layoutModel,
    } as SeedRecord,
  ])
  // A paired desktop's chat is held by its address: no record stands for it.
  const far = options.paired
    ? { ...farViewOf('tailnet:c1', options.chatId ?? 'rw1'), layoutModel: options.layoutModel as never }
    : null
  useWorkspaceStore.setState((state) => ({
    ...state,
    ...seeded,
    ...(far
      ? {
          workspaces: [],
          chatViews: [far],
          activeChat: far.key,
          workspaceWindows: seeded.workspaceWindows.map((each) => ({ ...each, chats: [far.key], activeChat: far.key })),
        }
      : {}),
  }))
  if (options.neverLaidOut)
    useWorkspaceStore.setState((state) => ({
      chatViews: state.chatViews.map((view) => ({ ...view, layoutEditedAt: 0 })),
    }))
  const layerId = far ? far.key : 'w1'
  // The "+" as the manager wires it, which the empty-layout floor also calls.
  let opened = 0
  const onNewAgentTab = (hostTabsetId?: string) => {
    opened += 1
    modelRegistry.addNewAgentTab(layerId, 'Cara Doyle', hostTabsetId)
  }
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  act(() => {
    root.render(React.createElement(WorkspaceLayout, { workspaceId: layerId, onNewAgentTab }))
  })
  await settle()
  let mounted = true
  const unmount = () => {
    if (!mounted) return
    mounted = false
    act(() => root.unmount())
    container.remove()
  }
  cleanups.push(unmount)
  return { newChatOpened: () => opened, layerId, unmount }
}

async function settle(): Promise<void> {
  const { act } = modules.React
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
    })
  }
}

/** The tabs of the layout as saved: what the registry holds and the next launch restores. */
function savedTabs(layerId = 'w1'): JsonTab[] {
  const view = chatViewOfWorkspace(modules.useWorkspaceStore.getState(), layerId)
  const tabs: JsonTab[] = []
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return
    const record = node as { type?: unknown; children?: unknown }
    if (record.type === 'tab') tabs.push(node as JsonTab)
    if (Array.isArray(record.children)) record.children.forEach(walk)
  }
  walk((view?.layoutModel as { layout?: unknown } | undefined)?.layout)
  return tabs
}

test('the layer in front offers the tools and panels of its chat\'s machine on a "+", a chat with no record here too', async () => {
  const { React, createRoot, WorkspaceLayout, useWorkspaceStore } = modules
  const { act } = React
  const { document } = dom.window
  const agentTab: JsonTab = {
    type: 'tab',
    id: 'agent-1',
    name: 'Rex',
    component: 'agent',
    config: { agentId: 'agent-1' },
  }
  const strip = async (paired: boolean, props: Record<string, unknown>, mode = 'standard') => {
    const { layerId, unmount } = await mount({ layoutModel: layoutOf([agentTab]), paired })
    unmount()
    useWorkspaceStore.setState((state) => ({
      workspaces: state.workspaces.map((workspace) => ({ ...workspace, mode })) as typeof state.workspaces,
    }))
    const container = document.createElement('div')
    document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(React.createElement(WorkspaceLayout, { workspaceId: layerId, ...props })))
    await settle()
    cleanups.push(() => {
      act(() => root.unmount())
      container.remove()
    })
    assert.ok(container.querySelector('.flexlayout__tab_button'), 'the strip is drawn')
    return { layerId, plus: container.querySelector<HTMLButtonElement>('button[aria-label="Open a tab here"]') }
  }
  const rows = () => [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
  const named = (name: string) => rows().find((row) => row.textContent?.trim().startsWith(name))

  const far = await strip(true, { offersTools: true })
  assert.ok(far.plus, 'another machine\'s chat has its "+"')
  act(() => far.plus!.click())
  assert.ok(!named('New agent'), 'a new agent cannot be started there from here')
  for (const name of ['Browser', 'Terminal', 'Library', 'Tasks']) assert.ok(named(name), name)
  act(() => named('Tasks')!.click())
  await settle()
  assert.deepEqual(
    chatViewOfWorkspace(useWorkspaceStore.getState(), far.layerId)?.paneState?.tabs.map((tab) => tab.extension),
    [{ key: 'local.tasks', panel: 'tasks' }],
  )

  const near = await strip(false, { offersTools: true, onNewAgentTab: () => undefined })
  act(() => near.plus!.click())
  assert.ok(named('New agent'))
  assert.ok(!named('Tasks'), "another machine's panel is not offered here")

  assert.ok(!(await strip(true, {})).plus, 'a layer behind offers nothing')
  // A type that a module owns, with its module there, so that its layout is drawn.
  const host = (await import('../../modules')).getRendererHost()
  const type = vi.spyOn(host, 'getWorkspaceType').mockReturnValue({ moduleId: 'git' } as never)
  cleanups.push(() => type.mockRestore())
  const owned = { offersTools: true, onNewAgentTab: () => undefined }
  assert.ok(!(await strip(false, owned, 'automation')).plus, 'nor does a type that a module owns')
})

test('New agent beside another machine\'s chat opens in the strip whose "+" was pressed and becomes that agent\'s tab', async () => {
  const { React, createRoot, WorkspaceLayout, modelRegistry, layoutTabActions, flexlayout, useWorkspaceStore } = modules
  const { act } = React
  const { document } = dom.window
  listed.titles = [{ agentId: 'agent-1', createdAt: 1, firstUserText: 'Tidy the release notes' }]
  cleanups.push(() => {
    listed.titles = []
  })
  const agentTab = (id: string): JsonTab => ({
    type: 'tab',
    id,
    name: 'Rex',
    component: 'agent',
    config: { agentId: id },
  })
  const twoStrips = {
    global: {},
    borders: [],
    layout: {
      type: 'row',
      children: [
        { type: 'tabset', id: 'left', active: true, children: [agentTab('agent-1')] },
        {
          type: 'tabset',
          id: 'right',
          children: [
            { type: 'tab', id: 'shell', name: 'Terminal', component: 'terminal', config: { terminalId: 't1' } },
          ],
        },
      ],
    },
  }
  const { layerId, unmount } = await mount({ layoutModel: twoStrips, paired: true })
  unmount()
  const container = document.createElement('div')
  document.body.appendChild(container)
  const root = createRoot(container)
  const pressed: Array<string | null> = []
  const onNewAgentTab = (strip?: string) =>
    void pressed.push(modelRegistry.addNewAgentTab(layerId, 'Cara Doyle', strip))
  act(() =>
    root.render(React.createElement(WorkspaceLayout, { workspaceId: layerId, offersTools: true, onNewAgentTab })),
  )
  await settle()
  cleanups.push(() => {
    act(() => root.unmount())
    container.remove()
  })
  assert.equal(pressed.length, 0, 'offering it opens no blank tab')
  const pluses = [...container.querySelectorAll<HTMLButtonElement>('button[aria-label="Open a tab here"]')]
  assert.equal(pluses.length, 2, 'each strip has its "+"')
  act(() => pluses[1]!.click())
  const row = [...document.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')].find((item) =>
    item.textContent?.trim().startsWith('New agent'),
  )
  assert.ok(row, 'New agent is offered')
  act(() => row.click())
  await settle()
  const tabId = pressed[0]!
  const stripOf = (id: string) => modelRegistry.getModel(layerId)!.getNodeById(id)?.getParent()?.getId()
  assert.equal(stripOf(tabId), 'right', 'in the strip that was pressed, not the one in front')

  act(() => layoutTabActions.placeSpawnedAgentTab(layerId, 'agent-codex-new', 'Heron', { tabId }))
  await settle()
  const node = modelRegistry.getModel(layerId)!.getNodeById(tabId) as InstanceType<typeof flexlayout.TabNode>
  assert.equal(node.getComponent(), 'agent')
  assert.deepEqual(node.getConfig(), { agentId: 'agent-codex-new' })
  assert.equal(stripOf(tabId), 'right')
  assert.deepEqual(useWorkspaceStore.getState().workspaces, [], 'no record of the chat is made here')
  const names = () => [...container.querySelectorAll('.flexlayout__tab_button')].map((tab) => tab.textContent ?? '')
  assert.ok(
    names().some((name) => name.includes('New agent')),
    `a second agent does not wear the chat's title: ${names().join(' | ')}`,
  )
})

const paneOnto = (remoteWorkspaceId: string, remoteAgentId: string, title: string): JsonTab => ({
  type: 'tab',
  ...modules.mesh.meshConversationTab({
    connectionId: 'c1',
    machineName: 'mac-mini',
    remoteWorkspaceId,
    remoteAgentId,
    title,
  }),
})

test("a view at a paired address heals a pane following its own chat into that chat's agent tab, once", async () => {
  // A chat of its own: a save of the tools that an earlier test left open in
  // the shared chat comes half a second later, and would stamp this layout.
  const own = paneOnto('rw2', 'agent-1', 'Tidy the release notes')
  const other = paneOnto('rw9', 'agent-9', 'Another chat')
  const first = await mount({ layoutModel: layoutOf([own, other]), paired: true, chatId: 'rw2' })
  const { layerId } = first

  const tabs = savedTabs(layerId)
  assert.deepEqual(
    tabs.map((tab) => [tab.id, tab.component, tab.config]),
    [
      [own.id, 'agent', { agentId: 'agent-1' }],
      [other.id, other.component, other.config],
    ],
    'its own chat is its agent tab, in place; a pane onto another chat stays a pane',
  )
  assert.equal(first.newChatOpened(), 0)

  // The next mount has nothing to heal: the layout and its stamp stay as written.
  const written = chatViewOfWorkspace(modules.useWorkspaceStore.getState(), layerId)!
  first.unmount()
  const { React, createRoot, WorkspaceLayout } = modules
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  React.act(() => root.render(React.createElement(WorkspaceLayout, { workspaceId: layerId })))
  await settle()
  cleanups.push(() => {
    React.act(() => root.unmount())
    container.remove()
  })
  const again = chatViewOfWorkspace(modules.useWorkspaceStore.getState(), layerId)!
  assert.equal(again.layoutEditedAt, written.layoutEditedAt, 'safe twice: not written again')
  assert.deepEqual(again.layoutModel, written.layoutModel)
})

test('the open window shows the healed tabs: a reveal of that agent adds no second tab, and a later change keeps the heal', async () => {
  const own = paneOnto('rw1', 'agent-1', 'Tidy the release notes')
  const other = paneOnto('rw9', 'agent-9', 'Another chat')
  const { layerId } = await mount({ layoutModel: layoutOf([own, other]), paired: true })
  const { modelRegistry, flexlayout, React } = modules
  const liveTabs = () => {
    const tabs: { id: string; component: string | undefined; agentId: unknown }[] = []
    modelRegistry.getModel(layerId)!.visitNodes((node) => {
      if (node instanceof flexlayout.TabNode)
        tabs.push({
          id: node.getId(),
          component: node.getComponent(),
          agentId: (node.getConfig() as { agentId?: unknown })?.agentId,
        })
    })
    return tabs
  }
  assert.deepEqual(
    liveTabs().map((tab) => [tab.id, tab.component]),
    [
      [own.id, 'agent'],
      [other.id, other.component],
    ],
    'the live model is the healed one',
  )
  // Bringing the chat's agent forward finds its healed tab.
  React.act(() => {
    modelRegistry.focusOrAddAgentTab(layerId, 'agent-1', 'Tidy the release notes')
  })
  await settle()
  assert.equal(liveTabs().filter((tab) => tab.agentId === 'agent-1').length, 1, 'no second tab for the agent')
  // A change in the window (selecting the other tab) writes the live layout: the heal stays.
  React.act(() => {
    modelRegistry.getModel(layerId)!.doAction(flexlayout.Actions.selectTab(other.id))
  })
  await settle()
  assert.deepEqual(
    savedTabs(layerId).map((tab) => [tab.id, tab.component]),
    [
      [own.id, 'agent'],
      [other.id, other.component],
    ],
  )
})

test("a paired desktop's chat no record stands for opens on the agents its machine lists", async () => {
  listed.agents = [
    { agentId: 'agent-1', name: 'Otter' },
    { agentId: 'agent-2', name: 'Heron' },
  ]
  cleanups.push(() => {
    listed.agents = []
  })
  const { newChatOpened, layerId } = await mount({
    layoutModel: layoutOf([]),
    paired: true,
    neverLaidOut: true,
  })
  assert.match(layerId, /^waiting:tailnet:c1\|rw1$/)
  assert.deepEqual(
    savedTabs(layerId).map((tab) => [tab.component, tab.config?.agentId, tab.name]),
    [
      ['agent', 'agent-1', 'Otter'],
      ['agent', 'agent-2', 'Heron'],
    ],
  )
  assert.equal(newChatOpened(), 0, 'never a blank New chat over a chat with a conversation')
})

test('a chat its machine lists only after it is drawn takes its agents then, never a blank New chat', async () => {
  const { newChatOpened, layerId } = await mount({
    layoutModel: layoutOf([]),
    paired: true,
    neverLaidOut: true,
  })
  assert.deepEqual(savedTabs(layerId), [])
  assert.equal(newChatOpened(), 0, 'no New chat while its machine has not listed it')

  const { act } = modules.React
  act(() => {
    listed.agents = [{ agentId: 'agent-1', name: 'Otter' }]
    for (const listener of listed.listeners) listener()
  })
  cleanups.push(() => {
    listed.agents = []
  })
  await settle()
  assert.deepEqual(
    savedTabs(layerId).map((tab) => [tab.component, tab.config?.agentId]),
    [['agent', 'agent-1']],
  )
  assert.equal(newChatOpened(), 0)
})

test("closing the last tab of another machine's chat brings its listed agent's tab back; with none listed, a New chat door", async () => {
  listed.agents = [{ agentId: 'agent-1', name: 'Otter' }]
  cleanups.push(() => {
    listed.agents = []
  })
  const { newChatOpened, layerId } = await mount({
    layoutModel: layoutOf([]),
    paired: true,
    neverLaidOut: true,
  })
  const { modelRegistry, flexlayout, React } = modules
  const [tab] = savedTabs(layerId)
  assert.ok(tab)
  React.act(() => {
    modelRegistry.getModel(layerId)!.doAction(flexlayout.Actions.deleteTab(tab.id))
  })
  await settle()
  assert.deepEqual(
    savedTabs(layerId).map((each) => [each.component, each.config?.agentId]),
    [['agent', 'agent-1']],
    'its agent is back, not a blank layer',
  )
  // Its machine lists no agent now: closing the tab leaves a door to New chat, not nothing.
  React.act(() => {
    listed.agents = []
    for (const listener of listed.listeners) listener()
  })
  await settle()
  const [again] = savedTabs(layerId)
  React.act(() => {
    modelRegistry.getModel(layerId)!.doAction(flexlayout.Actions.deleteTab(again!.id))
  })
  await settle()
  assert.ok(dom.window.document.querySelector('[data-listed-floor-door]'), 'the New chat door')
  assert.equal(newChatOpened(), 0, 'no blank New chat tab over it')
})

test("closing every tab of another machine's chat brings back one, not every agent closed", async () => {
  listed.agents = [
    { agentId: 'agent-1', name: 'Otter' },
    { agentId: 'agent-2', name: 'Heron' },
  ]
  cleanups.push(() => {
    listed.agents = []
  })
  const { layerId } = await mount({
    layoutModel: layoutOf([]),
    paired: true,
    neverLaidOut: true,
  })
  const { modelRegistry, flexlayout, React } = modules
  assert.equal(savedTabs(layerId).length, 2, 'first opened on every listed agent')
  for (const tab of savedTabs(layerId)) {
    React.act(() => {
      modelRegistry.getModel(layerId)!.doAction(flexlayout.Actions.deleteTab(tab.id))
    })
    await settle()
  }
  const back = savedTabs(layerId)
  assert.equal(back.length, 1, `one tab back: ${JSON.stringify(back)}`)
})

test('a local workspace still lands on New chat when it is empty', async () => {
  const { newChatOpened } = await mount({ layoutModel: layoutOf([]), paired: false })

  assert.equal(newChatOpened(), 1)
  assert.deepEqual(
    savedTabs().map((tab) => tab.component),
    ['new-agent'],
  )
})

test('a chat whose view has no layout yet opens on its agents, not on New chat', async () => {
  // A chat opened here for the first time: its view was made with an empty
  // layout, and its record already has a conversation.
  const { newChatOpened } = await mount({
    layoutModel: layoutOf([]),
    paired: false,
    neverLaidOut: true,
    agents: {
      'agent-7': {
        id: 'agent-7',
        name: 'Rory Byrne',
        status: 'idle',
        runtimeKind: 'conversation',
        execution: { mode: 'current_workspace', worktreeId: null, cwd: null },
        messages: [],
        streamBuffer: '',
      },
    },
  })
  const tabs = savedTabs()
  assert.deepEqual(
    tabs.map((tab) => [tab.component, tab.config?.agentId, tab.name]),
    [['agent', 'agent-7', 'Rory Byrne']],
    'its agent’s tab, written back once',
  )
  assert.equal(newChatOpened(), 0, 'no New chat over it')
})

test('a chat whose tabs a window closed keeps the New chat floor, agents or not', async () => {
  const { newChatOpened } = await mount({
    layoutModel: layoutOf([]),
    paired: false,
    agents: {
      'agent-7': {
        id: 'agent-7',
        name: 'Rory Byrne',
        status: 'idle',
        runtimeKind: 'conversation',
        execution: { mode: 'current_workspace', worktreeId: null, cwd: null },
        messages: [],
        streamBuffer: '',
      },
    },
  })
  assert.equal(newChatOpened(), 1)
})

test('the tools docked beside a chat come back with it after a restart, a paired chat too', async () => {
  const { React, createRoot, WorkspaceLayout, useWorkspaceStore } = modules
  const { act } = React
  const agent: JsonTab = { type: 'tab', id: 'agent-1', name: 'Rex', component: 'agent', config: { agentId: 'agent-1' } }
  for (const paired of [false, true]) {
    const { layerId, unmount } = await mount({ layoutModel: layoutOf([agent]), paired })
    act(() => {
      useWorkspaceStore.getState().openPaneTab(layerId, { kind: 'library' })
    })
    await settle()
    const docked = savedTabs(layerId).map((tab) => tab.id)
    assert.equal(docked.length, 2, 'the tool is docked')
    const view = chatViewOfWorkspace(useWorkspaceStore.getState(), layerId)!
    unmount()

    // The row as the registry keeps it, read back as a start reads it.
    const row = chatViewBody({ ...view, paneState: partializeWorkspacePaneState(view.paneState) })
    const back = windowChatView(parseChatView(JSON.parse(row), view.key)!)
    useWorkspaceStore.setState((state) => ({
      chatViews: state.chatViews.map((each) => (each.key === view.key ? back : each)),
    }))
    const container = dom.window.document.createElement('div')
    dom.window.document.body.appendChild(container)
    const root = createRoot(container)
    act(() => root.render(React.createElement(WorkspaceLayout, { workspaceId: layerId, onNewAgentTab: () => {} })))
    await settle()
    cleanups.push(() => {
      act(() => root.unmount())
      container.remove()
    })
    assert.deepEqual(
      savedTabs(layerId).map((tab) => tab.id),
      docked,
    )
    assert.equal(container.querySelectorAll('.flexlayout__tab_button').length, 2, 'both tabs are drawn')
  }
})
