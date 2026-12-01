import assert from 'node:assert/strict'

import { test } from 'vitest'

import type { Workspace } from '../../../../../shared/workspace'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import type { RemoteConversation } from '../remoteBand/remoteSessionsModel'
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

test('another machine’s chats, a copy here, and a chat with no record yet have no row of this computer', () => {
  const rows = localChatRows(
    [record('copy', { environment: { route: 'ssh:build-box' } as unknown as Workspace['environment'] }), record('a')],
    [listed('copy'), listed('a'), listed('new'), { ...listed('a'), route: 'ssh:build-box' }],
    [],
  )
  assert.deepEqual(
    rows.map((row) => row.id),
    ['a'],
  )
  assert.equal(rows[0]!.name, 'listed a', 'its own Studio’s row, not the other machine’s')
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
