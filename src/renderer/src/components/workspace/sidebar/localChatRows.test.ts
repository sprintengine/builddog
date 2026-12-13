import assert from 'node:assert/strict'

import { test } from 'vitest'

import type { Workspace } from '../../../../../shared/workspace'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { NEW_CHAT_GRACE_MS, type RemoteConversation } from '../otherMachines/remoteSessionsModel'
import { drawnEnvironmentRows, localChatRows } from './localChatRows'

// This computer's rows are the chats its own Studio lists, each drawn over the
// window's record of it: which chats have a row, and what the row says of
// each, are the list's; the record's panes, terminals and order stay.

const record = (id: string, extra: Partial<Workspace> = {}) =>
  ({ id, name: `record ${id}`, mode: 'standard', folderPath: `/p/${id}`, ...extra }) as Workspace

const listed = (id: string, extra: Partial<RemoteConversation> = {}) =>
  ({
    route: WINDOW_STUDIO_ROUTE,
    workspaceId: id,
    title: `listed ${id}`,
    highlight: null,
    snoozedUntil: null,
    autoSettle: false,
    ...extra,
  }) as RemoteConversation

test('a row for each chat the list names, in the records’ order, saying what the list says', () => {
  const records = [
    record('a', { highlight: { starred: true, color: null }, autoSettleEnabled: true }),
    record('b'),
    record('c'),
  ]
  const rows = localChatRows(
    records,
    [listed('c'), listed('a', { snoozedUntil: 99, highlight: { starred: false, color: 'blue' } })],
    [],
  )
  assert.deepEqual(
    rows.map((row) => row.id),
    ['a', 'c'],
    'b is not listed (a hidden kind, or gone): no row',
  )
  assert.equal(rows[0]!.name, 'listed a')
  assert.deepEqual(rows[0]!.highlight, { starred: false, color: 'blue' })
  assert.equal(rows[0]!.snoozedUntil, 99)
  assert.equal(rows[0]!.autoSettleEnabled, null, 'Auto-settle is off over there')
  assert.equal(rows[0]!.folderPath, '/p/a', 'the record is what the row is drawn over')
})

test('a settled chat keeps its row for the chat in front, from the settled list', () => {
  const rows = localChatRows([record('a'), record('b')], [listed('b')], [listed('a', { settledAt: 7 })])
  assert.deepEqual(
    rows.map((row) => [row.id, row.settledAt]),
    [
      ['a', 7],
      ['b', null],
    ],
  )
})

test('another machine’s chats and a chat with no record yet have no row of this computer', () => {
  const rows = localChatRows(
    [record('a')],
    [listed('a'), listed('new'), { ...listed('a'), route: 'ssh:build-box' }],
    [],
  )
  assert.deepEqual(
    rows.map((row) => row.id),
    ['a'],
  )
  assert.equal(rows[0]!.name, 'listed a', 'its own Studio’s row, not the other machine’s')
})

test('a chat made since the newest browse was asked is drawn at once, and the list’s row takes over once it names it', () => {
  const made = record('new', { createdAt: 2_000 })
  const before = localChatRows([record('a', { createdAt: 1 }), made], [listed('a')], [], 2_000)
  assert.deepEqual(
    before.map((row) => row.id),
    ['a', 'new'],
    'no list names it yet, and it is drawn in the records’ order',
  )
  assert.equal(before[1], made, 'as its record says')
  const after = localChatRows([record('a', { createdAt: 1 }), made], [listed('a'), listed('new')], [], 2_500)
  assert.equal(after[1]!.name, 'listed new', 'the list’s row, once it names it')
})

test('a browse asked just after a chat was made, before its Studio heard of it, does not take its row away', () => {
  const made = record('new', { createdAt: 1_000 })
  assert.deepEqual(
    localChatRows([made], [], [], 1_001).map((row) => row.id),
    ['new'],
    'the record reached its Studio after that browse was asked',
  )
})

test('a chat the list leaves out after a browse asked a while after it was made has no row', () => {
  const rows = localChatRows([record('old', { createdAt: 1_000 })], [], [], 1_000 + NEW_CHAT_GRACE_MS)
  assert.deepEqual(rows, [], 'that browse would have named it, so the list left it out')
  assert.deepEqual(
    localChatRows([record('new', { createdAt: 1_000 })], [], []),
    [],
    'and none is drawn before a browse has answered',
  )
})

test('a record that already says what its row says is drawn as it is', () => {
  const same = record('a', { name: 'listed a' })
  assert.equal(localChatRows([same], [listed('a')], [])[0], same)
})

// Another environment's chat in front is the window's active view, by key:
// its address once its environment said its id, its waiting key before.
const environmentRow = (chatId: string, extra: Partial<RemoteConversation> = {}) =>
  ({
    key: `env-desk-b:${chatId}`,
    address: `env-desk-b:${chatId}`,
    route: 'tailnet:pair-1',
    environmentId: 'env-desk-b',
    workspaceId: chatId,
    title: chatId,
    layerId: null,
    ...extra,
  }) as RemoteConversation

test('a settled chat of another environment keeps its row while the window has it in front, by its address', () => {
  const going = environmentRow('going')
  const rested = environmentRow('rested', { settledAt: 1 })
  const names = (front: string | null) => drawnEnvironmentRows([going, rested], [rested], front).map((row) => row.title)
  assert.deepEqual(names(null), ['going'])
  assert.deepEqual(names('env-desk-b:rested'), ['going', 'rested'])
  // A record id here is not the chat's address: the row rests.
  assert.deepEqual(names('record-here'), ['going'])
  assert.deepEqual(names('env-desk-b:going'), ['going'])
})

test('a settled chat in front keeps its row by its waiting key while its environment has not said its id', () => {
  const rested = environmentRow('rested', { key: 'tailnet:pair-1:rested', address: null, environmentId: null })
  const names = (front: string | null) => drawnEnvironmentRows([], [rested], front).map((row) => row.title)
  assert.deepEqual(names('waiting:tailnet:pair-1|rested'), ['rested'])
  assert.deepEqual(names('waiting:tailnet:pair-2|rested'), [])
  assert.deepEqual(names('record-here'), [])
})

test('a settled chat in front keeps its row by its layer while the row and the window disagree on its address', () => {
  // The registry placed the view at its address; the row's environment has
  // not said its id yet, so the row has none. The view's layer is the row's.
  const rested = environmentRow('rested', {
    key: 'tailnet:pair-1:rested',
    address: null,
    environmentId: null,
    layerId: 'env-desk-b:rested',
  })
  const names = (front: string | null, layer: string | null) =>
    drawnEnvironmentRows([], [rested], front, layer).map((row) => row.title)
  assert.deepEqual(names('env-desk-b:rested', 'env-desk-b:rested'), ['rested'])
  assert.deepEqual(names('env-desk-b:rested', null), [], 'without the layer it is missed')
  assert.deepEqual(names('env-desk-b:other', 'env-desk-b:other'), [])
})
