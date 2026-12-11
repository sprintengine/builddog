import { expect, test } from 'vitest'

import type { MachineRef } from '../../../../../shared/machine-identity'
import { connectionOfEntry, sectionChatsByConnection, type ChatConnection } from './connectionSections'
import type { ChatListEntry } from '../otherMachines/remoteSessionsModel'

const local = (id: string, hostId: string | null = null) =>
  ({ kind: 'local', workspace: { id, hostId }, recencyAt: 0 }) as unknown as ChatListEntry
const remote = (key: string, machine: MachineRef, machineName: string) =>
  ({ kind: 'remote', conversation: { key, machine, machineName }, recencyAt: 0 }) as unknown as ChatListEntry
const idOf = (entry: ChatListEntry) => (entry.kind === 'local' ? entry.workspace.id : entry.conversation.key)

test("this computer's chats lead, then each machine in the order its newest chat appears", () => {
  const miniRef: MachineRef = { kind: 'paired', name: 'mac-mini.example.ts.net' }
  const boxRef: MachineRef = { kind: 'ssh', host: 'build-box' }
  const stream = [
    remote('m1', boxRef, 'build-box'),
    remote('m2', miniRef, 'mac-mini.example.ts.net'),
    local('a'),
    remote('m3', boxRef, 'build-box'),
    local('b'),
  ]
  const sections = sectionChatsByConnection(stream)
  expect(sections.map((section) => section.connection.name)).toEqual([null, 'build-box', 'mac-mini.example.ts.net'])
  expect(sections.map((section) => section.entries.map(idOf))).toEqual([['a', 'b'], ['m1', 'm3'], ['m2']])
})

test('one machine known by a long and a short name is one section', () => {
  const sections = sectionChatsByConnection([
    remote('m1', { kind: 'paired', name: 'mac-mini.example.ts.net' }, 'mac-mini.example.ts.net'),
    remote('m2', { kind: 'paired', name: 'mac-mini' }, 'mac-mini'),
  ])
  expect(sections).toHaveLength(1)
  expect(sections[0]!.entries.map(idOf)).toEqual(['m1', 'm2'])
})

test("a chat held here whose terminals run in WSL is filed under that distribution, not this computer's", () => {
  const connection: ChatConnection = connectionOfEntry(local('w', 'wsl:Ubuntu'))
  expect(connection.machine).toEqual({ kind: 'wsl', hostId: 'wsl:Ubuntu' })
  expect(connection.name).toBe('WSL: Ubuntu')
  expect(connectionOfEntry(local('a')).key).toBe('local')
})
