import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { afterEach, beforeAll, test, vi } from 'vitest'
import { chatViewOfWorkspace } from '../../store/windowChatViews'
import { windowViewsOf, type SeedRecord } from '../../utils/windowViews.test-helper'

// A paired desktop's chat is opened here by its address (`chat_view.open`):
// its view is a window layer whether or not a record here stands for it. Its
// tabs are its agents, as its machine lists them, never a blank New chat. A
// view from before (a chat that stood in an attached record) holds panes
// following its own chat, which become that chat's agent tabs once.

// What the chat's machine lists of its agents, as the test says it.
const listed = vi.hoisted(() => ({
  agents: [] as { agentId: string; name: string }[],
  listeners: new Set<() => void>(),
}))
vi.mock('./remoteBand/listedChatAgents', async () => {
  const React = await import('react')
  const read = () => JSON.stringify(listed.agents)
  return {
    listedAgentsOfChat: () => [...listed.agents],
    useListedAgentsOfChat: (route: string | null) => {
      const key = React.useSyncExternalStore((listener: () => void) => {
        listed.listeners.add(listener)
        return () => listed.listeners.delete(listener)
      }, read)
      return React.useMemo(() => (route ? (JSON.parse(key) as typeof listed.agents) : []), [key, route])
    },
  }
})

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

const SESSION_ID = 'conversation:rw1:agent-1'
const origin = (sessionId: string | null = SESSION_ID) => ({
  connectionId: 'c1',
  machineName: 'mac-mini',
  // The project's seat, as rows started from New chat were stamped: the chat
  // itself is the one the session id names.
  workspaceId: 'seat',
  workspaceName: 'Tidy the release notes',
  workspaceRoot: null,
  ...(sessionId ? { sessionId } : {}),
  checkout: { mode: 'current' as const, branch: null, worktreePath: null },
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
  remoteOrigin: ReturnType<typeof origin> | null
  agents?: Record<string, unknown>
  environment?: unknown
  /** The view as `chat_view.open` makes it: no window has laid it out yet. */
  neverLaidOut?: boolean
  /** No record here stands for the chat: the layer is its view's key. */
  recordless?: boolean
}): Promise<{ newChatOpened: () => number; layerId: string; unmount: () => void }> {
  const { React, createRoot, WorkspaceLayout, useWorkspaceStore, modelRegistry } = modules
  const { act } = React
  useWorkspaceStore.setState((state) => ({
    ...state,
    ...windowViewsOf([
      {
        id: 'w1',
        name: 'Tidy the release notes',
        mode: 'standard',
        folderPath: null,
        agents: options.agents ?? {},
        ...(options.environment ? { environment: options.environment } : {}),
        layoutModel: options.layoutModel,
        ...(options.remoteOrigin ? { remoteOrigin: options.remoteOrigin } : {}),
      } as SeedRecord,
    ]),
  }))
  if (options.neverLaidOut)
    useWorkspaceStore.setState((state) => ({
      chatViews: state.chatViews.map((view) => ({ ...view, layoutEditedAt: 0 })),
    }))
  const layerId = options.recordless ? useWorkspaceStore.getState().chatViews[0]!.key : 'w1'
  if (options.recordless) useWorkspaceStore.setState({ workspaces: [] })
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
  const own = paneOnto('rw1', 'agent-1', 'Tidy the release notes')
  const other = paneOnto('rw9', 'agent-9', 'Another chat')
  const first = await mount({ layoutModel: layoutOf([own, other]), remoteOrigin: origin() })

  const tabs = savedTabs()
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
  const written = chatViewOfWorkspace(modules.useWorkspaceStore.getState(), 'w1')!
  first.unmount()
  const { React, createRoot, WorkspaceLayout } = modules
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  React.act(() => root.render(React.createElement(WorkspaceLayout, { workspaceId: 'w1' })))
  await settle()
  cleanups.push(() => {
    React.act(() => root.unmount())
    container.remove()
  })
  const again = chatViewOfWorkspace(modules.useWorkspaceStore.getState(), 'w1')!
  assert.equal(again.layoutEditedAt, written.layoutEditedAt, 'safe twice: not written again')
  assert.deepEqual(again.layoutModel, written.layoutModel)
})

test('the open window shows the healed tabs: a reveal of that agent adds no second tab, and a later change keeps the heal', async () => {
  const own = paneOnto('rw1', 'agent-1', 'Tidy the release notes')
  const other = paneOnto('rw9', 'agent-9', 'Another chat')
  await mount({ layoutModel: layoutOf([own, other]), remoteOrigin: origin() })
  const { modelRegistry, flexlayout, React } = modules
  const liveTabs = () => {
    const tabs: { id: string; component: string | undefined; agentId: unknown }[] = []
    modelRegistry.getModel('w1')!.visitNodes((node) => {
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
    modelRegistry.focusOrAddAgentTab('w1', 'agent-1', 'Tidy the release notes')
  })
  await settle()
  assert.equal(liveTabs().filter((tab) => tab.agentId === 'agent-1').length, 1, 'no second tab for the agent')
  // A change in the window (selecting the other tab) writes the live layout: the heal stays.
  React.act(() => {
    modelRegistry.getModel('w1')!.doAction(flexlayout.Actions.selectTab(other.id))
  })
  await settle()
  assert.deepEqual(
    savedTabs().map((tab) => [tab.id, tab.component]),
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
    remoteOrigin: origin(),
    neverLaidOut: true,
    recordless: true,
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
    remoteOrigin: origin(),
    neverLaidOut: true,
    recordless: true,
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
    remoteOrigin: origin(),
    neverLaidOut: true,
    recordless: true,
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
    remoteOrigin: origin(),
    neverLaidOut: true,
    recordless: true,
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
  const { newChatOpened } = await mount({ layoutModel: layoutOf([]), remoteOrigin: null })

  assert.equal(newChatOpened(), 1)
  assert.deepEqual(
    savedTabs().map((tab) => tab.component),
    ['new-agent'],
  )
})

test('R2-1: a chat whose view has no layout yet opens on its agents, not on New chat', async () => {
  // An SSH machine's chat opened here for the first time: its view was made
  // with an empty layout, and its record already has a conversation.
  const { newChatOpened } = await mount({
    layoutModel: layoutOf([]),
    remoteOrigin: null,
    neverLaidOut: true,
    environment: { kind: 'ssh', id: 'box1', label: 'build-box' },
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

test('R2-1: a chat whose tabs a window closed keeps the New chat floor, agents or not', async () => {
  const { newChatOpened } = await mount({
    layoutModel: layoutOf([]),
    remoteOrigin: null,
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
