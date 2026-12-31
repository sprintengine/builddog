import assert from 'node:assert/strict'
import { JSDOM } from 'jsdom'
import { afterEach, test } from 'vitest'

import type { Workspace } from '../../../../../shared/workspace'
import { recordStartingEnvironmentChat, resetPendingChatChanges } from '../../../studio/pendingChatChanges'
import type { RemoteConversation } from '../otherMachines/remoteSessionsModel'
import { railChats } from '../sidebar/railChats'
import { getNextChat } from './layoutTabActions'
import { drawnSidebarChatKeys, numberedChatRows, numberedChats } from './numberedChats'

const NOW = 1_000_000

function workspace(id: string, extra: Partial<Workspace> = {}): Workspace {
  return { id, name: id, ...extra } as Workspace
}

/** A chat of another machine, which has no record here: its row is its address. */
function far(chatId: string, extra: Partial<RemoteConversation> = {}): RemoteConversation {
  return {
    key: `env-1:${chatId}`,
    route: 'wsl:Ubuntu',
    workspaceId: chatId,
    layerId: null,
    snoozedUntil: null,
    lastKnown: null,
    ...extra,
  } as RemoteConversation
}

const keys = (
  drawn: readonly string[] | null,
  workspaces: readonly Workspace[],
  conversations: readonly RemoteConversation[] = [],
  keep: string | null = null,
) => numberedChats(drawn, railChats(workspaces, conversations, NOW), keep).map((chat) => chat.key)

afterEach(() => resetPendingChatChanges())

test('the sidebar rows are read top to bottom, as drawn, on every machine', () => {
  const dom = new JSDOM(`
    <nav role="tree" data-workspace-tree>
      <section role="group" aria-label="Starred workspaces">
        <div role="treeitem" data-workspace-id="ws-starred"></div>
      </section>
      <div role="treeitem" data-row-key="folder:acme">acme</div>
      <div role="treeitem" data-chat-address="env-1:far"></div>
      <div role="treeitem" data-workspace-id="ws-older"></div>
    </nav>
  `)
  assert.deepEqual(drawnSidebarChatKeys(dom.window.document), ['ws-starred', 'env-1:far', 'ws-older'])
})

test('a document with no sidebar tree has no drawn order', () => {
  const dom = new JSDOM(`<nav role="tree"><div role="treeitem" data-workspace-id="ws-a"></div></nav>`)
  assert.equal(drawnSidebarChatKeys(dom.window.document), null)
})

test('the number keys follow the drawn order, not the store order', () => {
  const workspaces = [workspace('ws-a'), workspace('ws-b'), workspace('ws-c')]
  assert.deepEqual(keys(['ws-c', 'ws-a', 'ws-b'], workspaces), ['ws-c', 'ws-a', 'ws-b'])
})

test("another machine's chats take their numbers where they are drawn, among this computer's and alone", () => {
  const conversations = [far('one'), far('two')]
  assert.deepEqual(keys(['env-1:two', 'ws-a', 'env-1:one'], [workspace('ws-a')], conversations), [
    'env-1:two',
    'ws-a',
    'env-1:one',
  ])
  assert.deepEqual(keys(['env-1:two', 'env-1:one'], [], conversations), ['env-1:two', 'env-1:one'])
})

test('a chat that is not drawn — in a collapsed project — gets no number', () => {
  const workspaces = [workspace('ws-a'), workspace('ws-b'), workspace('ws-c')]
  assert.deepEqual(keys(['ws-c', 'ws-a'], workspaces, [far('folded')]), ['ws-c', 'ws-a'])
})

test('settled and snoozed rows are passed over even on an open shelf', () => {
  const workspaces = [
    workspace('ws-a'),
    workspace('ws-settled', { settledAt: NOW - 10 }),
    workspace('ws-asleep', { snoozedUntil: NOW + 60_000 }),
    workspace('ws-woken', { snoozedUntil: NOW - 60_000 }),
  ]
  assert.deepEqual(keys(['ws-a', 'ws-settled', 'ws-asleep', 'ws-woken'], workspaces), ['ws-a', 'ws-woken'])
  const conversations = [
    far('settled', { settledAt: NOW - 10 }),
    far('asleep', { snoozedUntil: NOW + 60_000 }),
    far('woken', { snoozedUntil: NOW - 60_000 }),
  ]
  assert.deepEqual(keys(['env-1:settled', 'env-1:asleep', 'env-1:woken'], [], conversations), ['env-1:woken'])
})

test('a chat whose machine cannot be reached is passed over; one that only is not running is not', () => {
  const away = (reason: NonNullable<RemoteConversation['lastKnown']>['reason']) => ({
    lastKnown: { reason, since: null },
  })
  const conversations = [
    far('offline', away('not-answering')),
    far('signed-out', away('signed-out')),
    far('outdated', away('outdated')),
    far('stopped', away('not-connected')),
  ]
  const drawn = conversations.map((conversation) => conversation.key)
  assert.deepEqual(keys(drawn, [], conversations), ['env-1:stopped'])
})

test('a chat still starting on its machine is passed over until it is there', () => {
  recordStartingEnvironmentChat({
    route: 'wsl:Ubuntu',
    chatId: 'command-1',
    title: 'New',
    folder: null,
    createdAt: NOW,
    starting: { machineName: 'Ubuntu', text: 'hello', images: [], files: [] },
  })
  assert.deepEqual(keys(null, [], [far('command-1'), far('there')]), ['env-1:there'])
})

test('a row drawn twice counts once, and a chat that is gone is dropped', () => {
  const workspaces = [workspace('ws-a'), workspace('ws-b')]
  assert.deepEqual(keys(['ws-a', 'ws-gone', 'env-1:gone', 'ws-a', 'ws-b'], workspaces), ['ws-a', 'ws-b'])
})

test('with no sidebar to read, the store order stands in without resting chats', () => {
  const workspaces = [workspace('ws-a'), workspace('ws-settled', { settledAt: NOW }), workspace('ws-b')]
  assert.deepEqual(keys(null, workspaces, [far('one')]), ['ws-a', 'ws-b', 'env-1:one'])
})

test('next and previous step through the drawn order from the chat on screen, even a settled one', () => {
  const workspaces = [
    workspace('ws-a'),
    workspace('ws-b'),
    workspace('ws-on-screen', { settledAt: NOW - 10 }),
    workspace('ws-asleep', { snoozedUntil: NOW + 60_000 }),
  ]
  const order = numberedChats(
    ['ws-b', 'ws-on-screen', 'ws-asleep', 'ws-a'],
    railChats(workspaces, [], NOW),
    'ws-on-screen',
  )
  assert.deepEqual(
    order.map((chat) => chat.key),
    ['ws-b', 'ws-on-screen', 'ws-a'],
  )
  assert.equal(getNextChat(order, 'ws-on-screen', 1)?.key, 'ws-a', 'the sleeping row is passed over')
  assert.equal(getNextChat(order, 'ws-on-screen', -1)?.key, 'ws-b')
  assert.equal(getNextChat(order, 'ws-a', 1)?.key, 'ws-b', 'and it wraps')
})

test("next and previous step on to another machine's chat, and on from one", () => {
  // The window holds `shown` in a layer; `unopened` is in no window yet.
  const shown = far('shown', { layerId: 'layer-shown' })
  const unopened = far('unopened')
  const drawn = ['ws-a', shown.key, unopened.key]
  const order = numberedChats(drawn, railChats([workspace('ws-a')], [shown, unopened], NOW), 'layer-shown')
  assert.equal(getNextChat(order, 'ws-a', 1)?.key, shown.key)
  assert.equal(getNextChat(order, 'layer-shown', 1)?.key, unopened.key)
  assert.equal(getNextChat(order, 'layer-shown', -1)?.key, 'ws-a')
  // Its machine went away while it is on screen: the step still goes on from its place.
  const away = { ...shown, lastKnown: { reason: 'not-answering' as const, since: null } }
  const fromAway = numberedChats(drawn, railChats([workspace('ws-a')], [away, unopened], NOW), 'layer-shown')
  assert.equal(getNextChat(fromAway, 'layer-shown', 1)?.key, unopened.key)
})

test('the only chat has no next one, and a chat that is not in the list steps to the first', () => {
  const [only] = railChats([], [far('only', { layerId: 'layer-only' })], NOW)
  assert.equal(getNextChat([only!], 'layer-only', 1), null)
  assert.equal(getNextChat([only!], 'layer-only', 1, true), only, 'under New chat it is somewhere to go')
  assert.equal(getNextChat([only!], 'elsewhere', 1), only)
  assert.equal(getNextChat([], null, 1), null)
})

test('the numbered rows are the rows the number keys open, in order', () => {
  const dom = new JSDOM(`
    <nav role="tree" data-workspace-tree>
      <div role="treeitem" data-row-key="starred-ws-b" data-workspace-id="ws-b"></div>
      <div role="treeitem" data-row-key="folder:acme">acme</div>
      <div role="treeitem" data-row-key="remote-session-env-1:far" data-chat-address="env-1:far"></div>
      <div role="treeitem" data-row-key="ws-settled" data-workspace-id="ws-settled"></div>
      <div role="treeitem" data-row-key="ws-b" data-workspace-id="ws-b"></div>
      <div role="treeitem" data-row-key="ws-c" data-workspace-id="ws-c"></div>
    </nav>
  `)
  const chats = railChats(
    [workspace('ws-b'), workspace('ws-c'), workspace('ws-settled', { settledAt: NOW - 10 })],
    [far('far')],
    NOW,
  )
  const rows = numberedChatRows(dom.window.document, chats)
  // A starred chat is numbered where it is first drawn, and only there.
  assert.deepEqual(
    rows.map((row) => row.rowKey),
    ['starred-ws-b', 'remote-session-env-1:far', 'ws-c'],
  )
  // Row N is exactly the chat Primary+N opens.
  assert.deepEqual(
    rows.map((row) => row.chatKey),
    numberedChats(drawnSidebarChatKeys(dom.window.document), chats).map((chat) => chat.key),
  )
})

test('with no sidebar tree there are no numbered rows to label', () => {
  const dom = new JSDOM(`<nav role="tree"><div role="treeitem" data-workspace-id="ws-a"></div></nav>`)
  assert.deepEqual(numberedChatRows(dom.window.document, railChats([workspace('ws-a')], [], NOW)), [])
})
