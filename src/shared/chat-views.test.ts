import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  chatTargetOfRecord,
  chatViewKeyOf,
  splitRecordArrangement,
  viewIsOfRecord,
  viewOfRecord,
  waitingChatViewKey,
  type ChatView,
} from './chat-views'
import type { Workspace } from './workspace'
import {
  applyWorkspaceSyncEvent,
  chatViewPlacement,
  ownChatIdsHeld,
  shownWorkspaceIds,
  type WorkspaceSyncEvent,
  type WorkspaceSyncState,
} from './workspace-sync'

const OWN = 'env-own-0000000000000001'
const DESK_B = 'env-desk-b-00000000000001'
const LAYOUT = { global: {}, layout: { type: 'row', children: [] } } as ChatView['layoutModel']
const addressing = (known: Record<string, string> = {}) => ({
  ownEnvironmentId: () => OWN,
  environmentOfRoute: (route: string) => known[route] ?? null,
})

function record(id: string, extra: Partial<Workspace> = {}): Workspace {
  return {
    id,
    name: id,
    mode: 'standard',
    folderPath: '/Users/dev/app',
    templateId: 'solo',
    agents: {},
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    createdAt: 1,
    ...extra,
  } as Workspace
}

const attached = (id: string, chatId: string) =>
  record(id, { remoteOrigin: { connectionId: 'desk-b', machineName: 'build-box', workspaceId: chatId } as never })

function state(records: Workspace[], views: ChatView[]): WorkspaceSyncState {
  return {
    workspaces: records,
    chatViews: views,
    activeChat: views.at(-1)?.key ?? null,
    workspaceWindows: [
      {
        id: 'primary',
        kind: 'primary',
        chats: views.map((view) => view.key),
        activeChat: views.at(-1)?.key ?? null,
        bounds: null,
        isMaximized: false,
        displayId: null,
        createdAt: 0,
        lastFocusedAt: 0,
      },
    ],
    primaryWorkspaceWindowId: 'primary',
    lastAppliedWorkspaceSyncSequence: 0,
  }
}

let sequence = 0
function apply(from: WorkspaceSyncState, type: WorkspaceSyncEvent['type'], payload: unknown): WorkspaceSyncState {
  sequence = from.lastAppliedWorkspaceSyncSequence + 1
  const applied = applyWorkspaceSyncEvent(from, {
    id: `e-${sequence}`,
    type,
    sourceWindowId: 'primary',
    sequence,
    createdAt: 10,
    payload,
  } as WorkspaceSyncEvent)
  assert.equal(applied.status, 'applied')
  return applied.state
}

/** The registry's place of tailnet:desk-b at DESK_B, as every window applies it. */
function place(from: WorkspaceSyncState): WorkspaceSyncState {
  return apply(from, 'chat_view.placed', {
    route: 'tailnet:desk-b',
    environmentId: DESK_B,
    ...chatViewPlacement(from, 'tailnet:desk-b', DESK_B),
  })
}

test('a record’s view is at the address the pane read: this Studio’s, a paired chat’s, or waiting', () => {
  assert.deepEqual(chatTargetOfRecord(record('ws-1')), { route: null, chatId: 'ws-1' })
  assert.deepEqual(chatTargetOfRecord(attached('ws-2', 'chat-9')), { route: 'tailnet:desk-b', chatId: 'chat-9' })
  assert.equal(viewOfRecord(record('ws-1'), { layoutModel: LAYOUT }, 5, addressing()).key, `${OWN}:ws-1`)
  const known = viewOfRecord(
    attached('ws-2', 'chat-9'),
    { layoutModel: LAYOUT },
    5,
    addressing({ 'tailnet:desk-b': DESK_B }),
  )
  assert.equal(known.key, `${DESK_B}:chat-9`)
  const waiting = viewOfRecord(attached('ws-2', 'chat-9'), { layoutModel: LAYOUT }, 5, addressing())
  assert.equal(waiting.key, waitingChatViewKey('tailnet:desk-b', 'chat-9'))
  assert.equal(waiting.environmentId, null)
})

test('a chat whose route does not read is never this Studio’s: it waits under its route’s own text', () => {
  const unreadable = record('ws-5', {
    remoteOrigin: { connectionId: 'has space', machineName: 'desk-d', workspaceId: 'ws-6' } as never,
  })
  assert.deepEqual(chatTargetOfRecord(unreadable), { route: 'tailnet:has space', chatId: 'ws-6' })
  const view = viewOfRecord(unreadable, { layoutModel: LAYOUT }, 5, addressing())
  assert.equal(view.key, waitingChatViewKey('tailnet:has space', 'ws-6'))
  assert.equal(view.key, chatViewKeyOf(view), 'its key is the one its body says')
  // A local chat of the same id is not that chat.
  assert.equal(viewIsOfRecord(view, record('ws-6')), false)
  const held = state([unreadable], [view])
  assert.deepEqual(ownChatIdsHeld(held), [])
  assert.deepEqual([...shownWorkspaceIds(held)], [])
  // Nor is a view with no route that has no address of this Studio's.
  const unplaced = { ...view, route: null, key: waitingChatViewKey(null, 'ws-6') }
  assert.deepEqual(ownChatIdsHeld(state([unreadable], [unplaced])), [])
})

test('a placed view is every record’s whose route answered as its environment, with its chat', () => {
  const copy = record('chat-9', { environment: { kind: 'ssh', id: 'box1', label: 'build-box' } as never })
  const view = viewOfRecord(
    attached('ws-2', 'chat-9'),
    { layoutModel: LAYOUT },
    5,
    addressing({ 'tailnet:desk-b': DESK_B }),
  )
  const both = addressing({ 'tailnet:desk-b': DESK_B, 'ssh:box1': DESK_B })
  assert.equal(viewIsOfRecord(view, copy, both), true, 'the SSH copy names the same address')
  assert.equal(
    viewIsOfRecord(view, copy, addressing({ 'tailnet:desk-b': DESK_B })),
    false,
    'not before its route answers',
  )
  assert.equal(viewIsOfRecord(view, record('chat-9'), both), false, 'this Studio’s chat of that id is another chat')
})

test('R2-4: a placed view is matched by address once the record’s route has answered, never by route alone', () => {
  const view = viewOfRecord(
    attached('ws-2', 'chat-9'),
    { layoutModel: LAYOUT },
    5,
    addressing({ 'tailnet:desk-b': DESK_B }),
  )
  const OTHER = 'env-other-000000000000001'
  // The saved route now answers as another machine: its chat-9 is another chat.
  assert.equal(viewIsOfRecord(view, attached('ws-2', 'chat-9'), addressing({ 'tailnet:desk-b': OTHER })), false)
  // While the route has not answered, or with no addressing, the route still tells.
  assert.equal(viewIsOfRecord(view, attached('ws-2', 'chat-9'), addressing()), true)
  assert.equal(viewIsOfRecord(view, attached('ws-2', 'chat-9')), true)
  // A waiting view is by route.
  const waiting = viewOfRecord(attached('ws-3', 'chat-8'), { layoutModel: LAYOUT }, 5, addressing())
  assert.equal(viewIsOfRecord(waiting, attached('ws-3', 'chat-8'), addressing({ 'tailnet:desk-b': OTHER })), true)
})

test('a body’s arrangement is taken out of the record, its stamp with it', () => {
  const body = {
    ...record('ws-1'),
    layoutModel: LAYOUT,
    paneState: { tabs: [] },
    editorState: {},
    fieldEditedAt: { name: 1, layoutModel: 2 },
  }
  const { record: kept, arrangement } = splitRecordArrangement(body)
  assert.deepEqual(arrangement, { layoutModel: LAYOUT, paneState: { tabs: [] } })
  assert.equal('layoutModel' in kept || 'paneState' in kept || 'editorState' in kept, false)
  assert.deepEqual((kept as { fieldEditedAt: unknown }).fieldEditedAt, { name: 1 })
})

test('placing a route re-keys its waiting views in their window place, once; a taken address merges', () => {
  const waitingView = viewOfRecord(attached('ws-2', 'chat-9'), { layoutModel: LAYOUT }, 5, addressing())
  const twin = viewOfRecord(attached('ws-3', 'chat-8'), { layoutModel: LAYOUT }, 5, addressing())
  const own = viewOfRecord(record('ws-1'), { layoutModel: LAYOUT }, 5, addressing())
  let next = state([record('ws-1'), attached('ws-2', 'chat-9'), attached('ws-3', 'chat-8')], [own, waitingView, twin])
  next = place(next)
  assert.deepEqual(next.workspaceWindows[0]!.chats, [own.key, `${DESK_B}:chat-9`, `${DESK_B}:chat-8`])
  assert.equal(next.workspaceWindows[0]!.activeChat, `${DESK_B}:chat-8`)
  assert.equal(next.activeChat, `${DESK_B}:chat-8`)
  const again = place(next)
  assert.deepEqual(again.chatViews, next.chatViews, 'nothing waits the second time')

  // A second record of a chat already placed: the waiting view is the second tab onto it, and goes.
  const placed = { ...waitingView, key: `${DESK_B}:chat-9`, environmentId: DESK_B }
  let merged = state([attached('ws-2', 'chat-9'), attached('ws-4', 'chat-9')], [placed, { ...waitingView }])
  merged = place(merged)
  assert.deepEqual(
    merged.chatViews.map((view) => view.key),
    [`${DESK_B}:chat-9`],
  )
  assert.deepEqual(merged.workspaceWindows[0]!.chats, [`${DESK_B}:chat-9`])

  // Two windows: the view in the window focused last keeps the address, its
  // arrangement and its place, whichever was placed first; the other window
  // loses only that tab, and stays.
  const window = (id: string, chats: string[], activeChat: string | null, lastFocusedAt: number) => ({
    id,
    kind: id === 'primary' ? ('primary' as const) : ('detached' as const),
    chats,
    activeChat,
    bounds: null,
    isMaximized: false,
    displayId: null,
    createdAt: 0,
    lastFocusedAt,
  })
  const laidOut = { ...LAYOUT, global: { tabEnableClose: false } } as ChatView['layoutModel']
  const waitingLaidOut = { ...waitingView, layoutModel: laidOut, paneState: { tabs: [] } as never }
  const twoWindows = (placedFocus: number, waitingFocus: number): WorkspaceSyncState => ({
    ...state([attached('ws-2', 'chat-9'), attached('ws-4', 'chat-9'), record('ws-1')], [placed, waitingLaidOut, own]),
    workspaceWindows: [
      window('primary', [own.key, placed.key], placed.key, placedFocus),
      window('w2', [waitingView.key], waitingView.key, waitingFocus),
    ],
    activeChat: waitingView.key,
  })
  const waitingWins = place(twoWindows(1, 5))
  assert.deepEqual(waitingWins.chatViews.find((view) => view.key === `${DESK_B}:chat-9`)?.layoutModel, laidOut)
  assert.ok(waitingWins.chatViews.find((view) => view.key === `${DESK_B}:chat-9`)?.paneState)
  assert.deepEqual(
    waitingWins.workspaceWindows.map((each) => [each.id, each.chats, each.activeChat]),
    [
      ['primary', [own.key], own.key],
      ['w2', [`${DESK_B}:chat-9`], `${DESK_B}:chat-9`],
    ],
  )
  assert.equal(waitingWins.activeChat, `${DESK_B}:chat-9`)

  const placedWins = place(twoWindows(5, 1))
  assert.deepEqual(placedWins.chatViews.find((view) => view.key === `${DESK_B}:chat-9`)?.layoutModel, LAYOUT)
  assert.deepEqual(
    placedWins.workspaceWindows.map((each) => [each.id, each.chats, each.activeChat]),
    [
      ['primary', [own.key, `${DESK_B}:chat-9`], `${DESK_B}:chat-9`],
      ['w2', [], null],
    ],
    'the tab is never moved to the other window, and that window is not removed',
  )
})

test('R2-3: a window applies the registry’s placement as it is, and never ranks two views itself', () => {
  const waitingView = viewOfRecord(attached('ws-2', 'chat-9'), { layoutModel: LAYOUT }, 5, addressing())
  const placed = { ...waitingView, key: `${DESK_B}:chat-9`, environmentId: DESK_B }
  const laidOut = { ...LAYOUT, global: { tabEnableClose: false } } as ChatView['layoutModel']
  const window = (id: string, chats: string[], lastFocusedAt: number) => ({
    id,
    kind: id === 'primary' ? ('primary' as const) : ('detached' as const),
    chats,
    activeChat: chats[0] ?? null,
    bounds: null,
    isMaximized: false,
    displayId: null,
    createdAt: 0,
    lastFocusedAt,
  })
  const withFocus = (placedFocus: number, waitingFocus: number): WorkspaceSyncState => ({
    ...state(
      [attached('ws-2', 'chat-9'), attached('ws-4', 'chat-9')],
      [placed, { ...waitingView, layoutModel: laidOut }],
    ),
    workspaceWindows: [window('primary', [placed.key], placedFocus), window('w2', [waitingView.key], waitingFocus)],
  })
  // Main last saw the waiting view's window in front; this window's own copy says the other.
  const main = withFocus(1, 5)
  const payload = {
    route: 'tailnet:desk-b',
    environmentId: DESK_B,
    ...chatViewPlacement(main, 'tailnet:desk-b', DESK_B),
  }
  const atMain = apply(main, 'chat_view.placed', payload)
  const here = apply(withFocus(5, 1), 'chat_view.placed', payload)
  assert.deepEqual(here.chatViews, atMain.chatViews, 'the view main kept')
  assert.deepEqual(
    here.workspaceWindows.map((each) => each.chats),
    atMain.workspaceWindows.map((each) => each.chats),
  )
  assert.deepEqual(here.chatViews.find((view) => view.key === placed.key)?.layoutModel, laidOut)
})

test('forgetting a machine clears its views; a removed record takes its view unless another record holds the chat', () => {
  const own = viewOfRecord(record('ws-1'), { layoutModel: LAYOUT }, 5, addressing())
  const paired = viewOfRecord(
    attached('ws-2', 'chat-9'),
    { layoutModel: LAYOUT },
    5,
    addressing({ 'tailnet:desk-b': DESK_B }),
  )
  const base = state([record('ws-1'), attached('ws-2', 'chat-9'), attached('ws-3', 'chat-9')], [own, paired])
  const forgotten = apply(base, 'chat_view.forgotten', { route: 'tailnet:desk-b' })
  assert.deepEqual(forgotten.workspaceWindows[0]!.chats, [own.key])
  assert.equal(forgotten.activeChat, own.key)

  const oneGone = apply(base, 'workspace.removed', { workspaceId: 'ws-2', removedAt: 10, droppedChats: [] })
  assert.deepEqual(oneGone.workspaceWindows[0]!.chats, [own.key, paired.key], 'ws-3 still stands for the chat')
  const bothGone = apply(oneGone, 'workspace.removed', {
    workspaceId: 'ws-3',
    removedAt: 10,
    droppedChats: [paired.key],
  })
  assert.deepEqual(bothGone.workspaceWindows[0]!.chats, [own.key])
})

test('a create joins its window by its view; a copy made with no view joins none; a layout lands on its view', () => {
  const base = state([], [])
  const view = viewOfRecord(record('ws-1'), { layoutModel: LAYOUT }, 5, addressing())
  const created = apply(base, 'workspace.created', {
    workspace: record('ws-1'),
    view,
    windowId: 'primary',
    insert: { kind: 'folder_head', folderPath: '/Users/dev/app' },
  })
  assert.deepEqual(created.workspaceWindows[0]!.chats, [view.key])
  assert.equal(created.activeChat, view.key)

  const copy = apply(created, 'workspace.created', {
    workspace: record('ws-2', { environment: { kind: 'ssh', id: 'build-box', label: 'build-box' } }),
    view: null,
    windowId: 'primary',
    insert: { kind: 'folder_head', folderPath: '/Users/dev/app' },
    activate: false,
  })
  assert.equal(copy.workspaces.length, 2)
  assert.deepEqual(copy.workspaceWindows[0]!.chats, [view.key])

  const moved = { ...LAYOUT, global: { tabEnableClose: false } } as ChatView['layoutModel']
  const laidOut = apply(copy, 'workspace.layout_updated', { chat: view.key, layoutModel: moved, editedAt: 7 })
  assert.deepEqual(laidOut.chatViews[0]!.layoutModel, moved)
  assert.equal(laidOut.chatViews[0]!.layoutEditedAt, 7)
})
