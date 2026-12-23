// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import {
  STUDIO_CHAT_ROWS_CAPABILITY,
  STUDIO_CONVERSATIONS_CAPABILITY,
} from '../../../../../packages/studio-protocol/src/public'
import type { Workspace } from '../../../../shared/workspace'
import { followEnvironmentChats } from '../../studio/environmentChats'
import {
  fakePairedStudios,
  PAIRED_STUDIO_CAPABILITIES,
  type PairedStudiosDouble,
} from '../../studio/environmentStudio.double'
import { resetPendingChatChanges } from '../../studio/pendingChatChanges'
import { serveWindowChats } from '../../studio/windowStudioChats.double'
import { useToastStore } from '../../store/toastStore'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { farViewOf, windowViewsOf } from '../../utils/windowViews.test-helper'
import { CHAT_JUMP_HINT_DELAY_MS } from './sidebar/chatJumpHints'
import WorkspaceSidebar from './WorkspaceSidebar'

// What the keyboard and a selection of several chats do with a chat on
// another machine, which has no record on this computer: a WSL distribution's
// and an SSH machine's, each a Studio of its own that lists its chats. Each
// gap is tried with this computer's chats beside them, and with none.

type SidebarProps = Parameters<typeof WorkspaceSidebar>[0]
type Listed = { workspaceId: string; name: string } & Record<string, unknown>

const HOUR = 60 * 60_000
const WSL = 'wsl:Ubuntu'
const SSH = 'ssh:m1'
const WINDOW = 'win1'

let root: Root
let host: HTMLDivElement
let studio: PairedStudiosDouble
/** What each machine lists now, by route; a machine that is away answers nothing. */
let listed: Record<string, Listed[]>
let opened: string[]
let newChats: number
let props: SidebarProps

const later = (ms = 0) => act(async () => new Promise<void>((resolve) => setTimeout(resolve, ms)))
const settled = async () => {
  for (let round = 0; round < 6; round += 1) await later()
}

const machine = (route: string) => ({
  capabilities: new Set([...PAIRED_STUDIO_CAPABILITIES, STUDIO_CHAT_ROWS_CAPABILITY, STUDIO_CONVERSATIONS_CAPABILITY]),
  answers: {
    'workspaces.list': () => ({
      workspaces: listed[route]!.map(({ workspaceId, name, phase: _phase, ...facts }) => ({
        id: workspaceId,
        name,
        mode: 'standard',
        folderPath: '/home/dev/parser',
        repository: null,
        row: undefined,
        ...facts,
      })),
    }),
    'conversation.list': () => ({
      conversations: listed[route]!.filter((chat) => typeof chat.settledAt !== 'number').map(({ name, ...chat }) => ({
        agentId: 'agent-1',
        title: 'Agent one',
        chatTitle: name,
        phase: 'completed',
        createdAt: Date.now() - 5 * HOUR,
        updatedAt: Date.now() - HOUR,
        providerId: 'claude-agent',
        modelId: 'opus',
        turnCount: 1,
        lastSeq: 3,
        ...chat,
      })),
    }),
    'session.list': () => ({ ok: true, sessions: [] }),
    'conversation.visit': () => ({ lastVisitedAt: Date.now() }),
    'conversation.settle': (params: Record<string, unknown>) => {
      write(route, params, { settledAt: params.settled === false ? undefined : Date.now() })
      return { settledAt: Date.now() }
    },
    'conversation.snooze': (params: Record<string, unknown>) => {
      write(route, params, { snoozedUntil: params.until })
      return { snoozedUntil: params.until }
    },
    'conversation.highlight': (params: Record<string, unknown>) => {
      write(route, params, { highlight: { starred: params.starred === true } })
      return { starred: params.starred === true, color: null }
    },
    'conversation.markUnread': () => ({ lastVisitedAt: 1 }),
    'conversation.rename': (params: Record<string, unknown>) => {
      write(route, params, { name: params.name })
      return { name: params.name }
    },
  },
})

function write(route: string, params: Record<string, unknown>, facts: Record<string, unknown>): void {
  listed[route] = listed[route]!.map((chat) => (chat.workspaceId === params.workspaceId ? { ...chat, ...facts } : chat))
}

/** Draw the sidebar with this chat in front: a record's id, or a far chat's layer. */
async function draw(records: readonly Workspace[], active: string | null, over: Partial<SidebarProps> = {}) {
  const held = Object.entries(listed).flatMap(([route, chats]) =>
    chats.map((chat) => farViewOf(route, chat.workspaceId)),
  )
  const seeded = windowViewsOf(records as Parameters<typeof windowViewsOf>[0], {
    active: records.some((record) => record.id === active) ? active : null,
    windowId: WINDOW,
  })
  // Only the chat in front has been opened: the others are held by no window.
  const views = held.filter((view) => view.key === active)
  const activeChat = views[0]?.key ?? seeded.activeChat
  props = {
    workspaces: records,
    activeWorkspaceId: active,
    workspaceWindowId: WINDOW,
    isDetachedWindow: false,
    sidebarCollapsed: false,
    chromeSlot: null,
    activityByWorkspaceId: Object.fromEntries(records.map((record) => [record.id, 'idle'])),
    residentWorkspaceIds: new Set<string>(),
    terminalRecencyByWorkspaceId: {},
    onSelectWorkspace: (id: string) => opened.push(id),
    onOpenRemoteSession: (spec: { route: string; chatId: string }) => opened.push(`${spec.route}/${spec.chatId}`),
    onMoveWorkspaceToNewWindow: () => {},
    onMoveWorkspaceToMainWindow: () => {},
    onForgetFolder: () => {},
    onNewChat: () => (newChats += 1),
    onNewChatInFolder: () => {},
    onRevealFolder: () => {},
    onSetSidebarCollapsed: () => {},
    sidebarWidth: 260,
    onSetSidebarWidth: () => {},
    ...over,
  } as unknown as SidebarProps
  act(() => {
    useWorkspaceStore.setState({
      ...seeded,
      workspaces: records as Workspace[],
      chatListView: 'all',
      chatViews: [...seeded.chatViews, ...views],
      activeChat,
      workspaceWindows: seeded.workspaceWindows.map((each) => ({
        ...each,
        chats: [...each.chats, ...views.map((view) => view.key)],
        activeChat,
      })),
    } as never)
    serveWindowChats(window.api, records)
    root.render(<WorkspaceSidebar {...props} />)
  })
  await settled()
}

const record = (id: string, name: string, hoursAgo: number): Workspace =>
  ({
    id,
    name,
    mode: 'standard',
    folderPath: '/projA',
    agents: {},
    lastUserMessageAt: Date.now() - hoursAgo * HOUR,
  }) as unknown as Workspace
const far = (workspaceId: string, name: string, hoursAgo: number, facts: Record<string, unknown> = {}): Listed => ({
  workspaceId,
  name,
  recencyAt: Date.now() - hoursAgo * HOUR,
  lastUserMessageAt: Date.now() - hoursAgo * HOUR,
  activityAt: Date.now() - hoursAgo * HOUR,
  ...facts,
})

const rows = () => [...host.querySelectorAll<HTMLElement>('[role="treeitem"][data-workspace-id], [data-chat-address]')]

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  window.matchMedia = ((media: string) => ({
    matches: false,
    media,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  globalThis.ResizeObserver = class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  } as unknown as typeof ResizeObserver
  ;(window as unknown as { api: unknown }).api = {
    platform: 'linux',
    detectProjectLogo: async () => null,
    getGitRepositoryIdentity: async () => null,
    onTailnetEvent: () => () => {},
    onMeshEvent: () => () => {},
    tailnetGetStatus: async () => null,
    tailnetGetLiveState: async () => ({ revision: 1, devices: [] }),
    meshListConnections: async () => [],
    meshGetLiveState: async () => ({ revision: 1, requests: [], reachability: [] }),
  }
  opened = []
  newChats = 0
  listed = {
    [WSL]: [far('u1', 'Ubuntu first', 2), far('u2', 'Ubuntu second', 4)],
    [SSH]: [far('s1', 'Build box chat', 6)],
  }
  studio = fakePairedStudios(window.api)
  studio.served.set(WSL, machine(WSL))
  studio.served.set(SSH, machine(SSH))
  followEnvironmentChats([
    { route: WSL, name: 'Ubuntu' },
    { route: SSH, name: 'build-box' },
  ])
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  followEnvironmentChats([])
  resetPendingChatChanges()
  useToastStore.setState({ toasts: [] } as never)
})

const LOCAL = () => [record('w1', 'Alpha', 1), record('w2', 'Bravo', 3)]

test('holding the number keys modifier labels every chat row in drawn order, whichever machine it is on', async () => {
  const labels = () =>
    rows().map((row) => row.querySelector<HTMLElement>('[data-chat-jump-hint]')?.dataset.chatJumpHint?.toLowerCase())
  const hold = async () => {
    act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Control', ctrlKey: true })))
    await later(CHAT_JUMP_HINT_DELAY_MS + 50)
  }
  const release = () => act(() => void window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Control' })))

  await draw(LOCAL(), 'w1')
  expect(
    rows().map((row) =>
      ['Alpha', 'Ubuntu first', 'Bravo', 'Ubuntu second', 'Build box chat'].find((name) =>
        row.textContent?.includes(name),
      ),
    ),
  ).toEqual(['Alpha', 'Ubuntu first', 'Bravo', 'Ubuntu second', 'Build box chat'])
  await hold()
  expect(labels()).toEqual(['primary+1', 'primary+2', 'primary+3', 'primary+4', 'primary+5'])
  release()

  // With no chat of this computer's at all.
  await draw([], null)
  await hold()
  expect(labels()).toEqual(['primary+1', 'primary+2', 'primary+3'])
  release()
})
