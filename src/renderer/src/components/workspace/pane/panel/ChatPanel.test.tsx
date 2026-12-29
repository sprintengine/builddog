// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { publishChatPanelFacts } from '../../../panels/agentChat/chatPanelStore'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import type { Workspace } from '../../../../../../shared/workspace'
import { ChatPanel } from './ChatPanel'
import { ChatWorkRows } from './ChatWorkRows'
import { panelFacts } from './panelFactsFixture'
import { publishRemoteChat } from '../../../panels/agentChat/remoteChatRegistry'
import type { ChatBinding } from '../../../panels/agentChat/chatBinding'
import type { ConversationTransport } from '../../../panels/agentChat/conversationTransport'
import { chatViewOfWorkspace } from '../../../../store/windowChatViews'
import { farViewOf, windowViewsOf, type SeedRecord } from '../../../../utils/windowViews.test-helper'

// The panel's own reading of the checkout, for a tab with no chat to say.
const checkout = vi.hoisted(() => ({
  facts: { branch: null as string | null, changes: null as null | object },
}))
vi.mock('./useWorkspaceCheckoutFacts', () => ({ useWorkspaceCheckoutFacts: () => checkout.facts }))

const WS = 'ws-panel'
const AGENT = 'agent-1'
const MACHINE = { id: 'mac-mini', kind: 'laptop', colour: 'blue', overridden: false } as never

let root: Root | null = null
let host: HTMLElement

function seed(workspace: Partial<Workspace> = {}) {
  useWorkspaceStore.setState({
    ...windowViewsOf([
      { id: WS, name: 'demo-app', folderPath: '/Users/dev/demo-app', agents: {}, ...workspace },
    ] as SeedRecord[]),
    focusedAgentByWorkspaceId: {},
  })
}

/** Another machine's chat, held by its address with no record: its layer is its view's key. */
function seedFar(route: string, chatId: string): string {
  const view = farViewOf(route, chatId)
  const seeded = windowViewsOf([])
  useWorkspaceStore.setState({
    ...seeded,
    chatViews: [view],
    activeChat: view.key,
    workspaceWindows: seeded.workspaceWindows.map((each) => ({ ...each, chats: [view.key], activeChat: view.key })),
    focusedAgentByWorkspaceId: {},
  })
  return view.key
}

const rendered = new Set<string>()

function render(workspaceId = WS, agentId: string | null = AGENT) {
  rendered.add(workspaceId)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(<ChatPanel workspaceId={workspaceId} agentId={agentId} />))
  return host
}

const row = (name: string) =>
  [...host.querySelectorAll<HTMLElement>('[data-panel-row]')].find((item) => item.textContent?.startsWith(name))

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  checkout.facts = { branch: null, changes: null }
  Object.assign(window, { api: { ...window.api, platform: 'darwin' } })
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.remove()
  for (const workspaceId of rendered) publishChatPanelFacts(workspaceId, AGENT, null)
  rendered.clear()
})

test('the head says what the chat is and how it runs', () => {
  seed({
    agents: { [AGENT]: { id: AGENT, name: 'Calendar', conversation: { providerId: 'x', modelId: 'y' } } },
  } as never)
  render()
  act(() => publishChatPanelFacts(WS, AGENT, panelFacts({ name: 'Calendar', modelLabel: 'Opus 5.5' })))
  expect(host.querySelector('h2')?.textContent).toBe('Calendar')
  expect(host.textContent).toContain('Claude Code · Opus 5.5')
  expect(host.querySelector('[data-panel-machine]')).toBeNull()
})

test('a chat on a paired machine names the machine and its project there, not an address', () => {
  // The record says nothing of the project: the chat publishes it, read off its address.
  seed({ folderPath: null } as never)
  render()
  act(() =>
    publishChatPanelFacts(
      WS,
      AGENT,
      panelFacts({
        environmentLabel: 'mac-mini.tail1234.ts.net',
        project: 'demo-app',
        machine: { name: 'mac-mini.tail1234.ts.net', identity: MACHINE },
      }),
    ),
  )
  expect(host.querySelector('[data-panel-machine]')?.textContent).toContain('mac-mini')
  expect(host.textContent).not.toContain('ts.net')
  expect(host.querySelector('header')?.textContent).toContain('demo-app')
})

test("an SSH machine's chat names its project there as a paired one does, and this computer's names none", () => {
  seed()
  render()
  act(() =>
    publishChatPanelFacts(
      WS,
      AGENT,
      panelFacts({ environmentLabel: 'build-box', project: 'api', machine: { name: 'build-box', identity: MACHINE } }),
    ),
  )
  expect(host.querySelector('header')?.textContent).toContain('api')
  act(() => publishChatPanelFacts(WS, AGENT, panelFacts({ project: null })))
  expect(host.querySelector('header')?.textContent).not.toContain('demo-app')
})

// A paired chat, held by its address on that machine.
const PAIRED = ['tailnet:connection-1', 'far-workspace'] as const

test('a paired machine’s chat opens its Changes and Branch there, as an SSH machine’s does', () => {
  const layer = seedFar(...PAIRED)
  render(layer)
  act(() =>
    publishChatPanelFacts(
      layer,
      AGENT,
      panelFacts({
        environmentLabel: 'mac-mini',
        machine: { name: 'mac-mini', identity: MACHINE },
        branch: { name: 'agent/calendar', worktree: false, onOpen: null },
        changes: { added: 3, removed: 1, phrase: '3 files added, 1 removed' },
      }),
    ),
  )
  // Its changes and its Git are asked of that machine's own server.
  for (const name of ['Changes', 'Branch']) expect(row(name)?.getAttribute('data-panel-row'), name).toBe('action')
  expect(row('Branch')?.textContent).toContain('agent/calendar')
  act(() => row('Branch')!.click())
  const tabs = chatViewOfWorkspace(useWorkspaceStore.getState(), layer)?.paneState?.tabs ?? []
  expect(tabs.map((tab) => tab.kind)).toEqual(['git'])
})

// A chat on a paired machine as its pane publishes it here, with whether that
// machine reads the chat's changes for this window (`conversation-changes`).
function publishPaired(layer: string, hostChanges: boolean) {
  return publishRemoteChat(layer, {
    agentId: AGENT,
    key: { connectionId: 'connection-1', workspaceId: 'far-workspace', agentId: AGENT },
    machineName: 'mac-mini',
    hostChanges,
    transport: {} as ConversationTransport,
    binding: {} as ChatBinding,
    subagents: [],
    subagentTransport: () => ({}) as ConversationTransport,
  })
}

test('on a paired machine that reads them, Changes opens the chat’s changes from there', () => {
  const layer = seedFar(...PAIRED)
  const take = publishPaired(layer, true)
  try {
    render(layer)
    act(() =>
      publishChatPanelFacts(
        layer,
        AGENT,
        panelFacts({ environmentLabel: 'mac-mini', machine: { name: 'mac-mini', identity: MACHINE }, changes: null }),
      ),
    )
    // Shown with no count to say, as a chat here shows it: the tab says what there is.
    expect(row('Changes')?.getAttribute('data-panel-row')).toBe('action')
    act(() => row('Changes')!.click())
    const tabs = chatViewOfWorkspace(useWorkspaceStore.getState(), layer)?.paneState?.tabs ?? []
    expect(tabs.map((tab) => [tab.kind, tab.diff?.paired])).toEqual([
      ['diff', { connectionId: 'connection-1', workspaceId: 'far-workspace', agentId: AGENT, machineName: 'mac-mini' }],
    ])
  } finally {
    act(() => take())
  }
})

test('on a paired machine that does not read them, Changes opens its checkout’s diff, asked of that machine', () => {
  const layer = seedFar(...PAIRED)
  const take = publishPaired(layer, false)
  try {
    render(layer)
    act(() =>
      publishChatPanelFacts(
        layer,
        AGENT,
        panelFacts({
          environmentLabel: 'mac-mini',
          machine: { name: 'mac-mini', identity: MACHINE },
          changes: { added: 3, removed: 1, phrase: '3 files added, 1 removed' },
        }),
      ),
    )
    expect(row('Changes')?.getAttribute('data-panel-row')).toBe('action')
    expect(row('Changes')?.textContent).toContain('+3')
    act(() => row('Changes')!.click())
    const tabs = chatViewOfWorkspace(useWorkspaceStore.getState(), layer)?.paneState?.tabs ?? []
    expect(tabs.map((tab) => [tab.kind, tab.diff?.paired])).toEqual([['diff', undefined]])
  } finally {
    act(() => take())
  }
})

test('an SSH machine’s chat opens its Changes and Branch there', () => {
  const layer = seedFar('ssh:build-box', 'far-workspace')
  render(layer)
  act(() =>
    publishChatPanelFacts(
      layer,
      AGENT,
      panelFacts({
        environmentLabel: 'dev@build-box',
        machine: { name: 'dev@build-box', identity: MACHINE },
        branch: { name: 'agent/calendar', worktree: false, onOpen: null },
        changes: { added: 3, removed: 1, phrase: '3 files added, 1 removed' },
      }),
    ),
  )
  for (const name of ['Changes', 'Branch']) expect(row(name)?.getAttribute('data-panel-row'), name).toBe('action')
  act(() => row('Changes')!.click())
  const tabs = chatViewOfWorkspace(useWorkspaceStore.getState(), layer)?.paneState?.tabs ?? []
  expect(tabs.map((tab) => tab.kind)).toEqual(['diff'])
  expect(tabs[0]?.diff?.paired).toBeUndefined()
})

test('an SSH machine’s chat kept by its address alone opens its changes from that machine, over its route', () => {
  const layer = seedFar('ssh:build-box', 'far-workspace')
  const take = publishRemoteChat(layer, {
    agentId: AGENT,
    key: { connectionId: 'ssh:build-box', workspaceId: 'far-workspace', agentId: AGENT },
    route: 'ssh:build-box',
    machineName: 'dev@build-box',
    hostChanges: true,
    transport: {} as ConversationTransport,
    binding: {} as ChatBinding,
    subagents: [],
    subagentTransport: () => ({}) as ConversationTransport,
  })
  try {
    render(layer)
    act(() =>
      publishChatPanelFacts(
        layer,
        AGENT,
        panelFacts({
          environmentLabel: 'dev@build-box',
          machine: { name: 'dev@build-box', identity: MACHINE },
          changes: null,
        }),
      ),
    )
    act(() => row('Changes')!.click())
    const tabs = chatViewOfWorkspace(useWorkspaceStore.getState(), layer)?.paneState?.tabs ?? []
    expect(tabs.map((tab) => tab.diff?.paired?.route)).toEqual(['ssh:build-box'])
  } finally {
    act(() => take())
  }
})

test('a WSL distribution’s chat opens its Changes, asked of the distribution', () => {
  const layer = seedFar('wsl:Ubuntu', 'far-workspace')
  render(layer)
  act(() =>
    publishChatPanelFacts(
      layer,
      AGENT,
      panelFacts({ environmentLabel: 'WSL: Ubuntu', machine: { name: 'WSL: Ubuntu', identity: MACHINE } }),
    ),
  )
  expect(row('Changes')?.getAttribute('data-panel-row')).toBe('action')
})

test('a tab with no chat to say still reads its checkout', () => {
  checkout.facts = {
    branch: 'agent/terminal-work',
    changes: { added: 2, removed: 0, phrase: '2 files added' },
  }
  seed()
  render(WS, null)
  expect(host.querySelector('h2')?.textContent).toBe('demo-app')
  expect(row('Branch')?.textContent).toContain('agent/terminal-work')
  expect(row('Changes')?.textContent).toContain('+2')
})

test('the card has no list of what is open, no row that opens an empty tool, and no headings', () => {
  seed({
    paneState: {
      open: true,
      activeTabId: 'f',
      tabs: [
        { id: 'f', kind: 'files' },
        { id: 't', kind: 'terminal' },
      ],
    },
  } as never)
  render()
  act(() => publishChatPanelFacts(WS, AGENT, panelFacts({ permissionLabel: 'Auto' })))
  for (const name of ['Files', 'Terminal', 'Library', 'Project']) expect(row(name), name).toBeUndefined()
  expect(host.querySelector('[data-open-now-tab]')).toBeNull()
  expect(host.querySelectorAll('h3')).toHaveLength(0)
  for (const words of ['Open now', 'Subagents', 'Session', 'This chat']) expect(host.textContent).not.toContain(words)
})

test('the rows come in the settled order, and the head has no close of its own', () => {
  seed()
  render()
  act(() =>
    publishChatPanelFacts(
      WS,
      AGENT,
      panelFacts({
        name: 'Calendar',
        branch: { name: 'agent/calendar', worktree: false, onOpen: null },
        changes: { added: 3, removed: 1, phrase: '3 files added, 1 removed' },
        permissionLabel: 'Auto',
      }),
    ),
  )
  const text = host.textContent ?? ''
  const at = ['Calendar', 'Changes', 'Branch', 'Permissions'].map((words) => text.indexOf(words))
  expect(at.every((index) => index >= 0)).toBe(true)
  expect([...at].sort((a, b) => a - b)).toEqual(at)
  expect(host.querySelector('header button')).toBeNull()
})

test('Changes of a sub-agent in a worktree of its own opens that worktree, and the chat’s own its folder again', () => {
  const agent = (id: string, more: object = {}) => ({ id, name: id, conversation: {}, ...more })
  const worktree = '/Users/dev/.worktrees/fix-tax'
  seed({
    agents: {
      [AGENT]: agent(AGENT),
      child: agent('child', { execution: { mode: 'worktree', worktreeId: null, cwd: worktree, branch: 'fix-tax' } }),
    },
  } as never)
  const facts = panelFacts({
    branch: { name: 'fix-tax', worktree: true, onOpen: null },
    changes: { added: 3, removed: 1, phrase: '3 files added, 1 removed' },
  })
  const open = (agentId: string) => {
    host = document.body.appendChild(document.createElement('div'))
    root = createRoot(host)
    act(() => root!.render(<ChatWorkRows workspaceId={WS} agentId={agentId} facts={facts} />))
    const branch = row('Branch')?.getAttribute('data-panel-row')
    act(() => row('Changes')!.click())
    act(() => root!.unmount())
    const tabs = chatViewOfWorkspace(useWorkspaceStore.getState(), WS)?.paneState?.tabs ?? []
    return { branch, shows: tabs.map((tab) => [tab.kind, tab.diff?.repoRoot]) }
  }
  // The Git tab is of the chat's folder, so the branch of another one does not open it.
  expect(open('child')).toEqual({ branch: 'fact', shows: [['diff', worktree]] })
  expect(open(AGENT)).toEqual({ branch: 'action', shows: [['diff', undefined]] })
})
