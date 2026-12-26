// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { StudioError } from '../../../../../packages/client-runtime/src/public'
import {
  STUDIO_CHAT_REGENERATE_TITLE_CAPABILITY,
  STUDIO_CHAT_ROWS_CAPABILITY,
  STUDIO_CONVERSATIONS_CAPABILITY,
} from '../../../../../packages/studio-protocol/src/public'
import type { Workspace } from '../../../../shared/workspace'
import { followedEnvironmentChats, followEnvironmentChats } from '../../studio/environmentChats'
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
import { dispatchPanelCommandEvent } from '../../utils/panelCommands'
import { serializeTabDragPayload, TAB_DRAG_MIME } from '../../utils/tabDragPayload'
import { resetNewChatDraftsForTests, writeNewChatDraft } from './agentComposer/newChatDraft'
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

const storeAtFirst = useWorkspaceStore.getState()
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
  capabilities: new Set([
    ...PAIRED_STUDIO_CAPABILITIES,
    STUDIO_CHAT_ROWS_CAPABILITY,
    STUDIO_CONVERSATIONS_CAPABILITY,
    STUDIO_CHAT_REGENERATE_TITLE_CAPABILITY,
  ]),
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
    'conversation.regenerateTitle': (params: Record<string, unknown>) => {
      const name = `Named again ${params.workspaceId}`
      write(route, params, { name })
      return { name }
    },
    'conversation.rename': (params: Record<string, unknown>) => {
      write(route, params, { name: params.name })
      return { name: params.name }
    },
  },
})

function write(route: string, params: Record<string, unknown>, facts: Record<string, unknown>): void {
  listed[route] = listed[route]!.map((chat) => (chat.workspaceId === params.workspaceId ? { ...chat, ...facts } : chat))
}

/** The layer of a chat on another machine that this window holds, with no record here. */
const layerOf = (route: string, chatId: string) => farViewOf(route, chatId).key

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
const rowOf = (name: string) => {
  const row = rows().find((candidate) => candidate.textContent?.includes(name))
  if (!row) throw new Error(`No row ${name} in: ${host.textContent}`)
  return row
}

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
  resetNewChatDraftsForTests()
  useWorkspaceStore.setState(storeAtFirst, true)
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

/** Read a machine's list again, as a change notice from it does. */
const readAgain = async (route: string) => {
  followedEnvironmentChats()
    .find((source) => source.route === route)!
    .refresh()
  await settled()
}
/** The tick on a chat's row. */
const settleRow = async (name: string) => {
  act(() => rowOf(name).querySelector<HTMLButtonElement>('[aria-label^="Settle"]')!.click())
  await settled()
}
/** An item of the menu a right-click on a chat's row opens, by how it starts; a page's item after its page. */
const chooseFromMenu = async (name: string, ...items: string[]) => {
  act(() => {
    rowOf(name).dispatchEvent(
      new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 10 }),
    )
  })
  await settled()
  for (const label of items) {
    const item = menuItems().find((candidate) => candidate.textContent?.trim().startsWith(label))
    if (!item) throw new Error(`No ${label} in: ${menuItems().map((each) => each.textContent)}`)
    act(() => item.click())
    await settled()
  }
}
const menuItems = () => [...document.querySelectorAll<HTMLElement>('[role="menu"] [data-menu-item="true"]')]

test("settling another machine's chat in front moves on to the next chat, on any machine", async () => {
  await draw(LOCAL(), layerOf(WSL, 'u1'))
  await settleRow('Ubuntu first')
  expect(opened).toEqual(['w2'])
  expect(newChats).toBe(0)

  opened = []
  await draw([], layerOf(WSL, 'u2'))
  await settleRow('Ubuntu second')
  expect(opened).toEqual([`${SSH}/s1`])
})

test("settling this computer's chat in front moves on to the next one on another machine", async () => {
  await draw(LOCAL(), 'w1')
  const settle = (id: string) => {
    useWorkspaceStore.setState((state) => ({
      workspaces: state.workspaces.map((each) => (each.id === id ? { ...each, settledAt: Date.now() } : each)),
    }))
    return Promise.resolve({ ok: true })
  }
  act(() => useWorkspaceStore.setState({ setWorkspaceSettled: settle } as never))
  await settleRow('Alpha')
  expect(opened).toEqual([`${WSL}/u1`])
})

test("snoozing another machine's chat in front moves on; one that is not in front moves nobody", async () => {
  await draw(LOCAL(), layerOf(WSL, 'u1'))
  await chooseFromMenu('Build box chat', 'Snooze', 'Tomorrow')
  expect(studio.writes().filter((call) => call.method === 'conversation.snooze')).toHaveLength(1)
  expect(opened).toEqual([])

  await chooseFromMenu('Ubuntu first', 'Snooze', 'Tomorrow')
  expect(opened).toEqual(['w2'])
})

test('a Settle or Snooze that its machine refuses leaves the person where they are', async () => {
  const refuse = () => {
    throw new Error('An agent is working.')
  }
  const answers = studio.served.get(WSL)!.answers
  answers['conversation.settle'] = refuse
  answers['conversation.snooze'] = refuse
  await draw(LOCAL(), layerOf(WSL, 'u1'))
  await settleRow('Ubuntu first')
  await chooseFromMenu('Ubuntu first', 'Snooze', 'Tomorrow')
  expect(opened).toEqual([])
  expect(newChats).toBe(0)
})

test('the move on passes over a machine that has gone away, and opens New chat when nothing is left', async () => {
  // The next row down is on the SSH machine, which no longer takes this device.
  listed[WSL] = [far('u1', 'Ubuntu first', 2)]
  await readAgain(WSL)
  await draw([], layerOf(WSL, 'u1'))
  const answers = studio.served.get(SSH)!.answers
  answers['workspaces.list'] = answers['conversation.list'] = () => {
    throw new StudioError('revoked', 'This device was revoked.')
  }
  await readAgain(SSH)
  expect(rowOf('Build box chat').textContent).toContain('Signed out')

  await settleRow('Ubuntu first')
  expect(opened).toEqual([])
  expect(newChats).toBe(1)
})

test("the Home badge counts the other machines' chats that want you, less the one on screen", async () => {
  const wanting: unknown[] = []
  const now = Date.now()
  listed[WSL] = [
    far('u1', 'Ubuntu first', 2, { phase: 'waiting_for_approval' }),
    far('u2', 'Ubuntu second', 4, { phase: 'failed' }),
    far('u3', 'Ubuntu asleep', 5, { phase: 'waiting_for_input', snoozedUntil: now + HOUR }),
  ]
  listed[SSH] = [far('s1', 'Build box chat', 6, { lastTurnEndedAt: now - HOUR, lastVisitedAt: now - 2 * HOUR })]
  await readAgain(WSL)
  await readAgain(SSH)
  const over = { onEnvironmentChatsWantingChange: (counts: unknown) => wanting.push(counts) }
  await draw(LOCAL(), 'w1', over)
  expect(wanting.at(-1)).toEqual({ needsInput: 1, failed: 1, finished: 1 })

  await draw(LOCAL(), layerOf(WSL, 'u1'), over)
  expect(wanting.at(-1)).toEqual({ needsInput: 0, failed: 1, finished: 1 })

  // The same with no chat on this computer, and once a machine cannot be reached.
  await draw([], null, over)
  expect(wanting.at(-1)).toEqual({ needsInput: 1, failed: 1, finished: 1 })
  const answers = studio.served.get(WSL)!.answers
  answers['workspaces.list'] = answers['conversation.list'] = () => {
    throw new StudioError('revoked', 'This device was revoked.')
  }
  await readAgain(WSL)
  expect(wanting.at(-1)).toEqual({ needsInput: 0, failed: 0, finished: 1 })
})

const clickRow = async (name: string, modifiers: MouseEventInit = {}) => {
  act(() => {
    rowOf(name).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, ...modifiers }))
  })
  await settled()
}
const selectedRows = () =>
  rows()
    .filter((row) => row.getAttribute('aria-selected') === 'true')
    .map((row) => row.dataset.workspaceId ?? row.dataset.chatAddress!.split(':').at(-1))
/** The changes asked of the machines, each as `method chat`. */
const asked = () =>
  studio
    .writes()
    .filter((call) => call.method !== 'conversation.visit')
    .map((call) => `${call.method.slice('conversation.'.length)} ${call.params.workspaceId}`)

test('Shift-click and Ctrl-click select chats on every machine, and one menu acts on them all', async () => {
  const stars: string[] = []
  await draw(LOCAL(), 'w1')
  act(() => useWorkspaceStore.setState({ setWorkspaceHighlight: (id: string) => stars.push(id) } as never))
  await clickRow('Ubuntu second', { shiftKey: true })
  expect(selectedRows()).toEqual(['w1', 'u1', 'w2', 'u2'])
  await clickRow('Ubuntu first', { ctrlKey: true })
  await clickRow('Build box chat', { ctrlKey: true })
  expect(selectedRows()).toEqual(['w1', 'w2', 'u2', 's1'])
  expect(opened).toEqual([])

  await chooseFromMenu('Build box chat', 'Star')
  expect(stars).toEqual(['w1', 'w2'])
  expect(asked()).toEqual(['highlight u2', 'highlight s1'])

  // A plain click ends the selection and opens the chat.
  await clickRow('Ubuntu first')
  expect(selectedRows()).toEqual([])
  expect(opened).toEqual([`${WSL}/u1`])
})

test("a selection of other machines' chats alone is settled together, and the one in front moves on past them", async () => {
  await draw([], layerOf(WSL, 'u1'))
  await clickRow('Ubuntu second', { ctrlKey: true })
  expect(selectedRows()).toEqual(['u1', 'u2'])
  await chooseFromMenu('Ubuntu second', 'Settle')
  expect(asked()).toEqual(['settle u1', 'settle u2'])
  expect(opened).toEqual([`${SSH}/s1`])
  expect(selectedRows()).toEqual([])
})

test('the menu of a selection says how many chats each item reaches, and asks no more than those', async () => {
  listed[WSL] = [
    far('u1', 'Ubuntu first', 2, { phase: 'running' }),
    far('u2', 'Ubuntu second', 4, { lastTurnEndedAt: Date.now() - 3 * HOUR, lastVisitedAt: Date.now() - 2 * HOUR }),
  ]
  const answers = studio.served.get(SSH)!.answers
  await readAgain(WSL)
  await draw([], null)
  answers['workspaces.list'] = answers['conversation.list'] = () => {
    throw new StudioError('revoked', 'This device was revoked.')
  }
  await readAgain(SSH)
  for (const name of ['Ubuntu first', 'Ubuntu second', 'Build box chat']) await clickRow(name, { ctrlKey: true })
  expect(selectedRows()).toEqual(['u1', 'u2', 's1'])
  await chooseFromMenu('Ubuntu second')
  const labels = menuItems().map((item) => item.textContent?.trim())
  expect(labels).toEqual(['Star2 of 3', 'Mark unread1 of 3', 'Regenerate titles2 of 3', 'Settle1 of 3', 'Snooze1 of 3'])
  await chooseFromMenu('Ubuntu second', 'Snooze', 'Tomorrow')
  expect(asked()).toEqual(['snooze u2'])
})

const toasts = () => useToastStore.getState().toasts.map((toast) => toast.title)
const revoke = async (route: string) => {
  const answers = studio.served.get(route)!.answers
  answers['workspaces.list'] = answers['conversation.list'] = () => {
    throw new StudioError('revoked', 'This device was revoked.')
  }
  await readAgain(route)
}

test("Regenerate title asks the chat's own machine, from its menu and from the command", async () => {
  await draw([], layerOf(SSH, 's1'))
  await chooseFromMenu('Ubuntu first', 'Regenerate title')
  expect(asked()).toEqual(['regenerateTitle u1'])
  expect(rowOf('Named again u1')).toBeTruthy()

  act(() => dispatchPanelCommandEvent('chat.regenerateTitle', layerOf(SSH, 's1')))
  await settled()
  expect(asked()).toEqual(['regenerateTitle u1', 'regenerateTitle s1'])
  expect(rowOf('Named again s1')).toBeTruthy()
  expect(toasts()).toEqual([])
})

test('Regenerate titles on a selection asks each chat of its own machine, and says which were not renamed', async () => {
  studio.served.get(SSH)!.answers['conversation.regenerateTitle'] = () => {
    throw new Error('Chat naming is off.')
  }
  const talked = {
    ...record('w1', 'Alpha', 1),
    agents: { a: { id: 'a', runtimeKind: 'conversation', conversation: { providerId: 'claude-agent' } } },
  } as unknown as Workspace
  await draw([talked], 'w1')
  await clickRow('Build box chat', { shiftKey: true })
  await chooseFromMenu('Ubuntu first', 'Regenerate titles')
  expect(asked().sort()).toEqual([
    'regenerateTitle s1',
    'regenerateTitle u1',
    'regenerateTitle u2',
    'regenerateTitle w1',
  ])
  expect(toasts()).toEqual(['Build box chat was not renamed'])
})

test('a machine that is away is asked for no title: the menu leaves it out and the command says why', async () => {
  await draw(LOCAL(), layerOf(SSH, 's1'))
  await revoke(SSH)
  await chooseFromMenu('Build box chat')
  expect(menuItems().map((item) => item.textContent)).not.toContain('Regenerate title')
  act(() => dispatchPanelCommandEvent('chat.regenerateTitle', layerOf(SSH, 's1')))
  await settled()
  expect(asked()).toEqual([])
  expect(toasts()).toEqual(['Build box chat was not renamed'])
})

const pressF2 = async () => {
  act(() => void window.dispatchEvent(new KeyboardEvent('keydown', { key: 'F2', bubbles: true, cancelable: true })))
  await settled()
}
const renameField = () => host.querySelector<HTMLInputElement>('input[aria-label^="Rename"]')

test('F2 renames the open chat on another machine, in its row and on that machine', async () => {
  const chats = [
    { records: LOCAL(), route: WSL, id: 'u1', all: ['rename u1'] },
    { records: [], route: SSH, id: 's1', all: ['rename u1', 'rename s1'] },
  ]
  for (const { records, route, id, all } of chats) {
    await draw(records, layerOf(route, id))
    await pressF2()
    const field = renameField()!
    expect(document.activeElement).toBe(field)
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, `Parser ${id}`)
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })))
    await settled()
    expect(renameField()).toBeNull()
    expect(rowOf(`Parser ${id}`)).toBeTruthy()
    expect(asked()).toEqual(all)
  }
})

test('F2 does nothing for the open chat of a machine that is away', async () => {
  await draw(LOCAL(), layerOf(SSH, 's1'))
  await revoke(SSH)
  await pressF2()
  expect(renameField()).toBeNull()
})

test("a starred chat that is alone in its project there keeps the project's name on its row", async () => {
  listed[WSL] = [
    far('u1', 'Ubuntu first', 2, {
      folderPath: '/home/dev/worktrees/fix-tabs',
      worktree: { branch: 'agent/fix-tabs', projectFolder: '/home/dev/compiler' },
      highlight: { starred: true, color: null },
    }),
  ]
  await readAgain(WSL)
  await draw(LOCAL(), 'w1')
  expect(rowOf('Ubuntu first').textContent).toContain('compiler')
  expect(rowOf('Ubuntu first').textContent).not.toContain('fix-tabs')
})

test('a project that is only on another machine offers no drop to a dragged tab, since it takes none', async () => {
  await draw(LOCAL(), 'w1')
  act(() => useWorkspaceStore.setState({ chatListView: 'projects' }))
  const dragOver = (project: string) => {
    const header = [...host.querySelectorAll('header')].find((each) => each.textContent?.includes(project))!
    const payload = serializeTabDragPayload({
      sourceWorkspaceId: 'w1',
      tabId: 'tab-1',
      component: 'terminal',
      name: 'Shell',
      config: null,
      className: null,
    })
    const dataTransfer = { types: [TAB_DRAG_MIME], dropEffect: 'none', getData: () => payload }
    act(() => void header.dispatchEvent(Object.assign(new Event('dragover', { bubbles: true }), { dataTransfer })))
    return dataTransfer.dropEffect
  }
  expect(dragOver('projA')).toBe('move')
  expect(dragOver('parser')).toBe('none')
})

test("a double click renames another machine's chat, and a middle press settles it, as on this computer's", async () => {
  await draw(LOCAL(), 'w1')
  act(() => void rowOf('Ubuntu first').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  expect(document.activeElement).toBe(renameField())
  expect(renameField()!.value).toBe('Ubuntu first')
  act(() => void renameField()!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))

  const middlePress = async (name: string) => {
    const press = new MouseEvent('mousedown', { button: 1, bubbles: true, cancelable: true })
    act(() => void rowOf(name).dispatchEvent(press))
    await settled()
  }
  await middlePress('Ubuntu second')
  expect(asked()).toEqual(['settle u2'])

  // A machine that is away takes neither.
  await revoke(SSH)
  act(() => void rowOf('Build box chat').dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
  expect(renameField()).toBeNull()
  await middlePress('Build box chat')
  expect(asked()).toEqual(['settle u2'])
})

test('a double click in the rename field selects a word and keeps what was typed, on either kind of row', async () => {
  await draw(LOCAL(), 'w1')
  for (const name of ['Alpha', 'Ubuntu first']) {
    act(() => void rowOf(name).dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    const field = renameField() ?? host.querySelector<HTMLInputElement>('[role="treeitem"] input')!
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'Typed so far')
      field.dispatchEvent(new Event('input', { bubbles: true }))
    })
    act(() => void field.dispatchEvent(new MouseEvent('dblclick', { bubbles: true })))
    expect(field.value).toBe('Typed so far')
    act(() => void field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  }
})

const pressOn = (key: string, init: KeyboardEventInit = {}) =>
  act(() => void document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, ...init })))
const tabStops = () => [...host.querySelectorAll<HTMLElement>('[role="treeitem"]')].filter((row) => row.tabIndex === 0)

test('the arrow keys go through a kept draft and back, and it is the way in when it is the only row', async () => {
  act(() => void writeNewChatDraft('window-1', { prompt: 'Ask about the release' }))
  const over = { onOpenDraft: () => {} }
  await draw(LOCAL(), 'w1', over)
  act(() => rowOf('Build box chat').focus())
  pressOn('ArrowDown')
  const draft = host.querySelector<HTMLElement>('[data-new-chat-draft]')!
  expect(document.activeElement).toBe(draft)
  expect(tabStops()).toEqual([draft])
  pressOn('ArrowUp')
  expect(document.activeElement).toBe(rowOf('Build box chat'))
  expect(tabStops()).toEqual([rowOf('Build box chat')])

  listed = { [WSL]: [], [SSH]: [] }
  await readAgain(WSL)
  await readAgain(SSH)
  await draw([], null, over)
  expect(tabStops()).toEqual([host.querySelector('[data-new-chat-draft]')])
})

test('changing how the chats are grouped keeps one row in the tab order', async () => {
  await draw(LOCAL(), 'w1')
  for (const view of ['projects', 'all', 'status'] as const) {
    act(() => useWorkspaceStore.setState({ chatListView: view } as never))
    expect(tabStops()).toHaveLength(1)
  }
})

test("marking another machine's chat unread while it is on screen marks it as the person leaves it", async () => {
  const now = Date.now()
  listed[WSL] = [far('u1', 'Ubuntu first', 2, { lastTurnEndedAt: now - 3 * HOUR, lastVisitedAt: now - 2 * HOUR })]
  await readAgain(WSL)
  await draw(LOCAL(), layerOf(WSL, 'u1'))
  await chooseFromMenu('Ubuntu first', 'Mark unread')
  expect(asked()).toEqual([])
  await draw(LOCAL(), 'w1')
  expect(asked()).toEqual(['markUnread u1'])
})

test("Snooze and Mark unread from a command ask the chat's own machine, and say why when they cannot", async () => {
  const layer = layerOf(WSL, 'u1')
  listed[WSL] = [far('u1', 'Ubuntu first', 2, { lastTurnEndedAt: Date.now() - HOUR })]
  await readAgain(WSL)
  await draw([record('w1', 'Alpha', 1)], layer)

  act(() => dispatchPanelCommandEvent('chat.markUnread', layer))
  expect(toasts()).toEqual(['Ubuntu first will be marked unread when you leave it'])

  act(() => dispatchPanelCommandEvent('chat.snooze.hour', layer))
  await settled()
  const [snooze] = studio.writes().filter((call) => call.method === 'conversation.snooze')
  const until = (snooze.params as { until: number }).until
  expect(Math.abs(until - Date.now() - HOUR)).toBeLessThan(60_000)
  // The person moves on to the next chat, as from the menu.
  expect(opened).toHaveLength(1)

  // This computer's, settled: there is nothing to put to sleep.
  useToastStore.setState({ toasts: [] } as never)
  await draw([{ ...record('w1', 'Alpha', 1), settledAt: Date.now() } as Workspace], 'w1')
  act(() => dispatchPanelCommandEvent('chat.snooze.tomorrow', 'w1'))
  await settled()
  expect(toasts()).toEqual(['Alpha was not snoozed'])
})

test('the menu of the chat on screen shows the keys that do the same, and no other chat’s does', async () => {
  await draw([], layerOf(WSL, 'u1'))
  await chooseFromMenu('Ubuntu first')
  const settleItem = () => menuItems().find((item) => item.textContent?.startsWith('Settle'))!.textContent
  expect(settleItem()).toBe('SettleCtrl+Shift+S')
  act(() => void document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })))
  await settled()
  await chooseFromMenu('Ubuntu second')
  expect(settleItem()).toBe('Settle')
})
