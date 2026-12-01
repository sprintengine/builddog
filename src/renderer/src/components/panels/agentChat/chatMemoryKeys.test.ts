import { expect, test } from 'vitest'

import type { Workspace } from '../../../../../shared/workspace'
import { meshConversationTab } from '../../../../../shared/tailnet-mesh'
import { chatMemoryKey, recordChatAddressOf, recordKeyOf, rekeyedEntries } from './chatMemoryKeys'
import { windowEnvironmentIdsOf } from './chatMemory'
import type { EnvironmentEntry } from '../../../../../shared/environments'

type Record = Pick<Workspace, 'id' | 'environment' | 'remoteOrigin'> & { layoutModel?: unknown }

const entry = (environmentId: string | null, routes: EnvironmentEntry['routes']): EnvironmentEntry =>
  ({ environmentId, routes, displayName: 'm', machine: { kind: 'local' } }) as unknown as EnvironmentEntry

const ids = windowEnvironmentIdsOf(
  [
    entry('env-here', [{ kind: 'local' }]),
    entry('env-build-box', [{ kind: 'ssh', machine: 'm1' }]),
    entry('env-ubuntu', [{ kind: 'wsl', distro: 'Ubuntu' }]),
    entry('env-mac-mini', [{ kind: 'tailnet', connection: 'pair-1' }]),
    entry(null, [{ kind: 'ssh', machine: 'never-answered' }]),
  ],
  null,
)

const layoutWith = (...tabs: unknown[]) => ({ layout: { type: 'row', children: [{ type: 'tabset', children: tabs }] } })
const pairedTab = (remoteWorkspaceId: string, remoteAgentId: string) =>
  meshConversationTab({ connectionId: 'pair-1', machineName: 'mac-mini', remoteWorkspaceId, remoteAgentId, title: 't' })

const records: Record[] = [
  { id: 'local1', layoutModel: layoutWith({ type: 'tab', component: 'agent', config: { agentId: 'a1' } }) },
  { id: 'copy1', environment: { kind: 'ssh', id: 'm1', label: 'dev@build-box' } },
  { id: 'wsl1', environment: { kind: 'wsl', id: 'Ubuntu', label: 'Ubuntu' } },
  { id: 'gone1', environment: { kind: 'ssh', id: 'never-answered', label: 'old' } },
  {
    id: 'attached1',
    remoteOrigin: {
      connectionId: 'pair-1',
      machineName: 'mac-mini',
      workspaceId: 'chat-there',
    } as Workspace['remoteOrigin'],
    layoutModel: {
      layout: {
        type: 'row',
        children: [{ type: 'tabset', children: [{ type: 'tab', ...pairedTab('chat-there', 'remote-a') }] }],
      },
    },
  },
  // A paired chat's tab in a record of this computer's: that machine's chat, by the tab.
  { id: 'local2', layoutModel: { layout: { type: 'tab', ...pairedTab('chat-far', 'remote-b') } } },
] as Record[]
// The layouts are the views' (`windowChatViews.ts`); the rows above carry them for the test.
const layoutOf = (recordId: string) =>
  (records.find((record) => record.id === recordId) as { layoutModel?: unknown } | undefined)?.layoutModel

test('each kind of record names the chat at its own address', () => {
  const addressOf = recordChatAddressOf(records, ids, layoutOf)
  expect(addressOf('local1', 'a1')).toBe('env-here:local1')
  // An SSH machine's or WSL distribution's copy is that machine's chat, under the same id.
  expect(addressOf('copy1', 'a2')).toBe('env-build-box:copy1')
  expect(addressOf('wsl1', 'a3')).toBe('env-ubuntu:wsl1')
  // An attached record is the paired chat, under the agent id its tab names.
  expect(addressOf('attached1', 'remote-a')).toBe('env-mac-mini:chat-there')
  expect(addressOf('local2', 'remote-b')).toBe('env-mac-mini:chat-far')
  // Its own agents stay this computer's.
  expect(addressOf('local2', 'a9')).toBe('env-here:local2')
  // Not known yet, or not kept at all.
  expect(addressOf('gone1', 'a4')).toBeNull()
  expect(addressOf.holds('gone1')).toBe(true)
  expect(addressOf('nothing', 'a')).toBeNull()
  expect(addressOf.holds('nothing')).toBe(false)
})

test('the window says its own id by its welcome before its list does', () => {
  const welcomed = windowEnvironmentIdsOf([], 'env-welcomed')
  expect(recordChatAddressOf(records, welcomed, layoutOf)('local1', 'a1')).toBe('env-welcomed:local1')
  expect(recordChatAddressOf(records, welcomed, layoutOf)('copy1', 'a1')).toBeNull()
})

test('a key filed by record reads apart from one filed by address', () => {
  expect(recordKeyOf(JSON.stringify(['ws', 'agent']))).toEqual({ recordId: 'ws', agentId: 'agent' })
  expect(recordKeyOf('ws:agent')).toEqual({ recordId: 'ws', agentId: 'agent' })
  expect(recordKeyOf(chatMemoryKey('env-here:ws', 'agent'))).toBeNull()
  expect(recordKeyOf('[not json')).toBeNull()
})

test('rekeying moves only what it can, and twice is once', () => {
  const addressOf = recordChatAddressOf(records, ids, layoutOf)
  const entries = {
    [JSON.stringify(['local1', 'a1'])]: 1,
    [JSON.stringify(['gone1', 'a4'])]: 2,
    [chatMemoryKey('env-here:x', 'a')]: 3,
  }
  const once = rekeyedEntries(entries, addressOf, (a) => a)
  expect(once).toEqual({
    [chatMemoryKey('env-here:local1', 'a1')]: 1,
    [JSON.stringify(['gone1', 'a4'])]: 2,
    [chatMemoryKey('env-here:x', 'a')]: 3,
  })
  expect(rekeyedEntries(once, addressOf, (a) => a)).toBe(once)
})

test('what was filed under a record format 10 let go of moves to where its chat went', () => {
  const converted = [
    { oldId: 'ssh-gone', route: 'ssh:m1', chatId: 'ssh-gone', address: null, here: false },
    { oldId: 'paired-gone', route: 'tailnet:pair-1', chatId: 'chat-there', address: null, here: false },
    // A machine that has never answered: moved once it does.
    { oldId: 'late-gone', route: 'ssh:never-answered', chatId: 'late', address: null, here: false },
    // A WSL terminal chat that is this computer's now, still a record here.
    { oldId: 'wsl-kept', route: 'wsl:Ubuntu', chatId: 'wsl-kept', address: null, here: true },
  ] as const
  const addressOf = recordChatAddressOf([{ id: 'wsl-kept' }], ids, () => undefined, converted)
  expect(addressOf('ssh-gone', 'a1')).toBe('env-build-box:ssh-gone')
  expect(addressOf('paired-gone', 'remote-a')).toBe('env-mac-mini:chat-there')
  expect(addressOf('late-gone', 'a1')).toBeNull()
  expect(addressOf.holds('late-gone')).toBe(true)
  expect(addressOf('wsl-kept', 'a1')).toBe('env-here:wsl-kept')

  const entries = {
    [JSON.stringify(['ssh-gone', 'a1'])]: 1,
    [JSON.stringify(['late-gone', 'a1'])]: 2,
    // Filed under the distribution's address while it was the distribution's chat.
    [chatMemoryKey('env-ubuntu:wsl-kept', 'a1')]: 3,
    [chatMemoryKey('env-ubuntu:other', 'a1')]: 4,
  }
  const once = rekeyedEntries(entries, addressOf, (a) => a)
  expect(once).toEqual({
    [chatMemoryKey('env-build-box:ssh-gone', 'a1')]: 1,
    [JSON.stringify(['late-gone', 'a1'])]: 2,
    [chatMemoryKey('env-here:wsl-kept', 'a1')]: 3,
    [chatMemoryKey('env-ubuntu:other', 'a1')]: 4,
  })
  expect(rekeyedEntries(once, addressOf, (a) => a)).toBe(once)

  // Once that machine answers, what waited for it moves too.
  const answered = windowEnvironmentIdsOf(
    [entry('env-here', [{ kind: 'local' }]), entry('env-late', [{ kind: 'ssh', machine: 'never-answered' }])],
    null,
  )
  const later = rekeyedEntries(
    once,
    recordChatAddressOf([], answered, () => undefined, converted),
    (a) => a,
  )
  expect(later[chatMemoryKey('env-late:late', 'a1')]).toBe(2)
})

test("an old draft of an agent following another paired chat in a converted record's view goes to that chat", () => {
  const converted = [{ oldId: 'attached-a', route: 'tailnet:pair-1', chatId: 'chat-a', address: null, here: false }]
  // The attached record's view: its own chat A, and a pane following chat B.
  const layout = layoutWith({ type: 'tab', ...pairedTab('chat-b', 'remote-b') })
  const addressOf = recordChatAddressOf(
    [],
    ids,
    (recordId) => (recordId === 'attached-a' ? layout : undefined),
    converted,
  )
  expect(addressOf('attached-a', 'remote-b')).toBe('env-mac-mini:chat-b')
  expect(addressOf('attached-a', 'remote-a')).toBe('env-mac-mini:chat-a')
})

test("a second attached record of one paired chat, merged into the other's view, sends its pane agent's draft where that pane follows", async () => {
  const { formerRecordLayout } = await import('./chatMemoryKeys')
  const converted = [
    { oldId: 'attached-a1', route: 'tailnet:pair-1', chatId: 'chat-a', address: null, here: false },
    { oldId: 'attached-a2', route: 'tailnet:pair-1', chatId: 'chat-a', address: null, here: false },
  ]
  // Format 9 kept one view of chat A, made from the first record; it follows chat B in a pane.
  const views = [
    {
      fromRecord: 'attached-a1',
      route: 'tailnet:pair-1',
      chatId: 'chat-a',
      layoutModel: layoutWith({ type: 'tab', ...pairedTab('chat-b', 'remote-b') }),
    },
  ] as never[]
  const addressOf = recordChatAddressOf(
    [],
    ids,
    (recordId) => formerRecordLayout(views, converted, recordId),
    converted,
  )
  expect(addressOf('attached-a1', 'remote-b')).toBe('env-mac-mini:chat-b')
  expect(addressOf('attached-a2', 'remote-b')).toBe('env-mac-mini:chat-b')
  expect(addressOf('attached-a2', 'remote-a')).toBe('env-mac-mini:chat-a')
})
