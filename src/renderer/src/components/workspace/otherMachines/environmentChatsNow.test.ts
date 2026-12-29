import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

import { chatOnRoute, chatsAtAddress, heldChatOpenSpec, layerOfAddress, withoutResidents } from './environmentChatsNow'
import { environmentChatRows, type EnvironmentChatSourceView } from './remoteSessionsModel'
import type { EnvironmentEntry } from '../../../../../shared/environments'
import { UNKNOWN_CONNECTION } from '../../../../../shared/environments'

const entry = (environmentId: string, route: EnvironmentEntry['routes'][number]): EnvironmentEntry => ({
  environmentId,
  displayName: environmentId,
  routes: [route],
  machine: { kind: 'local' },
  descriptor: null,
  connection: UNKNOWN_CONNECTION,
  compatibility: 'unknown',
})
const environments = [
  entry('env-here', { kind: 'local' }),
  entry('env-mini', { kind: 'tailnet', connection: 'c-mini' }),
  entry('env-box', { kind: 'ssh', machine: 'build-box' }),
]

vi.mock('../../../hooks/useEnvironments', async (original) => ({
  ...(await original<object>()),
  currentEnvironments: () => environments,
}))

const listed = (chatId: string) => ({
  workspaceId: chatId,
  agentId: 'agent-1',
  title: 'Ada',
  chatTitle: 'Review the parser',
  phase: 'idle' as const,
  updatedAt: 1,
  createdAt: 1,
  providerId: 'claude-agent',
  modelId: 'opus',
  turnCount: 1,
  lastSeq: 1,
})

const source = (route: string, machineName: string, connectionId: string | null): EnvironmentChatSourceView => ({
  route,
  machineName,
  environmentId: null,
  connectionId,
  live: true,
  entry: { browse: null, loading: false, error: null, at: 1, conversations: [listed('rw1')] },
})

// A link opens another environment's chat from the environments' rows, by
// its address there: a paired desktop's, an SSH machine's, none for an
// environment nobody follows.
test('a link names another environment’s chat by its address there, and opens what that environment lists', () => {
  const sources = [source('tailnet:c-mini', 'mac-mini', 'c-mini'), source('ssh:build-box', 'build-box', null)]
  let rows = environmentChatRows({ sources, environments, layers: new Map() })
  const link = (environmentId: string | null, chatId: string, agentId: string | null = null) => ({
    environmentId,
    chatId,
    agentId,
  })
  const [target] = chatsAtAddress(rows, link('env-mini', 'rw1'))
  assert.equal(target?.environmentId, 'env-mini')
  assert.equal(target?.machineName, 'mac-mini')
  assert.equal(target?.spec.route, 'tailnet:c-mini')
  assert.deepEqual([target?.spec.chatId, target?.spec.agent?.agentId], ['rw1', 'agent-1'])
  // An SSH machine's chat opens the same way, by its address.
  const [onBox] = chatsAtAddress(rows, link('env-box', 'rw1'))
  assert.deepEqual([onBox?.spec.route, onBox?.spec.environmentId], ['ssh:build-box', 'env-box'])
  assert.deepEqual(chatsAtAddress(rows, link('env-other', 'rw1')), [], 'an environment nobody follows opens nothing')
  assert.equal(chatsAtAddress(rows, link(null, 'rw1')).length, 2, 'a link that names no environment finds each by id')
  assert.deepEqual(chatsAtAddress(rows, link('env-mini', 'rw-elsewhere')), [])

  // The link's agent is the one asked for, when its environment lists it.
  rows = environmentChatRows({ sources, environments, layers: new Map([['env-mini:rw1', 'env-mini:rw1']]) })
  const [asked] = chatsAtAddress(rows, link('env-mini', 'rw1', 'agent-1'))
  assert.equal(asked?.spec.agent?.agentId, 'agent-1')

  // An environment the list does not name has no id to match a link by.
  rows = environmentChatRows({ sources, environments: environments.slice(0, 1), layers: new Map() })
  assert.deepEqual(chatsAtAddress(rows, link('env-mini', 'rw1')), [])
  assert.equal(chatsAtAddress(rows, link(null, 'rw1'))[0]?.environmentId, null)
  assert.deepEqual(chatsAtAddress([], link(null, 'rw1')), [], 'rows that no longer hold it open nothing')
})

test('the chats of the long-lived agents are in no list, by the mark on their container alone', () => {
  const views = [source('ssh:build-box', 'build-box', null), source('ssh:agents', "The agents' computer", null)]
  const agents = { ...entry('env-agents', { kind: 'ssh', machine: 'agents' }) }
  const marked = { ...agents, chatContainer: { stopped: false, residents: true as const } }
  assert.deepEqual(
    withoutResidents(views, [...environments, marked]).map((view) => view.route),
    ['ssh:build-box'],
  )
  assert.equal(withoutResidents(views, [...environments, { ...agents, chatContainer: { stopped: false } }]).length, 2)
})

test('a link to a chat a window here holds opens by its address, spending its snooze, and asks for its agent', () => {
  const views = [{ route: 'tailnet:c-mini', environmentId: 'env-mini', chatId: 'rw1' }]
  const sources = [source('tailnet:c-mini', 'mac-mini', 'c-mini')]
  const [row] = environmentChatRows({ sources, environments, layers: new Map() })
  const snoozed = { ...row!, snoozedUntil: 5_000 }
  const spec = heldChatOpenSpec(
    views,
    [snoozed],
    { environmentId: 'env-mini', chatId: 'rw1' },
    'agent-1',
    () => 'mac-mini',
  )
  assert.deepEqual(
    [spec?.route, spec?.chatId, spec?.environmentId, spec?.snoozedUntil, spec?.agent?.agentId, spec?.agentAsked],
    ['tailnet:c-mini', 'rw1', 'env-mini', 5_000, 'agent-1', true],
  )
  // Its machine away (no row): it still opens, by the view's address.
  const away = heldChatOpenSpec(views, [], { environmentId: 'env-mini', chatId: 'rw1' }, null, () => 'mac-mini')
  assert.deepEqual([away?.route, away?.machineName, away?.agent], ['tailnet:c-mini', 'mac-mini', null])
  // An agent its machine never listed here is not named by its id.
  const unnamed = heldChatOpenSpec(views, [], { environmentId: 'env-mini', chatId: 'rw1' }, 'agent-7', () => 'mac-mini')
  assert.notEqual(unnamed?.agent?.title, 'agent-7')
  // No window holds it: not this path.
  assert.equal(
    heldChatOpenSpec([], [], { environmentId: 'env-mini', chatId: 'rw1' }, null, () => ''),
    null,
  )
})

// A door that runs on an SSH machine or in a WSL distribution names that
// machine's chats. The window opens the one that the machine lists, and not a
// chat of the same id on another machine.
test('a door on another machine opens the chat that its own machine lists', () => {
  const sources = [source('tailnet:c-mini', 'mac-mini', 'c-mini'), source('ssh:build-box', 'build-box', null)]
  const rows = environmentChatRows({ sources, environments, layers: new Map() })
  assert.equal(chatOnRoute(rows, 'ssh:build-box', null, 'rw1')?.machineName, 'build-box')
  assert.equal(
    chatOnRoute(rows, 'relay:elsewhere', 'env-box', 'rw1')?.route,
    'ssh:build-box',
    'found by its environment id',
  )
  assert.equal(chatOnRoute(rows, 'ssh:build-box', null, 'rw-gone'), null)
  assert.equal(chatOnRoute(rows, 'ssh:other-box', null, 'rw1'), null)
})

// A link to a sub-agent opens it in the pane of the chat that it works for.
test('the layer that shows the chat at an address is the chat itself here, and its view elsewhere', () => {
  const view = { key: 'view-1', route: 'tailnet:c-mini', environmentId: 'env-mini', chatId: 'rw1' }
  const windows = { workspaces: [], chatViews: [view as never] }
  const at = (environmentId: string | null, chatId: string) => layerOfAddress(windows, { environmentId, chatId })
  assert.equal(at('env-here', 'w1'), 'w1')
  assert.equal(at('env-mini', 'rw1'), 'view-1')
  assert.equal(at('env-mini', 'rw2'), null, 'a chat that no window shows has none')
})
