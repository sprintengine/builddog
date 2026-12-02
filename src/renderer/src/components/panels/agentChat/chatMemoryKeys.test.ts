import { expect, test } from 'vitest'

import { chatAddressIn, chatAddressOn, chatMemoryKey } from './chatMemoryKeys'
import { windowEnvironmentIdsOf } from './chatMemory'
import type { EnvironmentEntry } from '../../../../../shared/environments'

const entry = (environmentId: string | null, routes: EnvironmentEntry['routes']): EnvironmentEntry =>
  ({ environmentId, routes, displayName: 'm', machine: { kind: 'local' } }) as unknown as EnvironmentEntry

const ids = windowEnvironmentIdsOf(
  [
    entry('env-here', [{ kind: 'local' }]),
    entry('env-build-box', [{ kind: 'ssh', machine: 'm1' }]),
    entry(null, [{ kind: 'ssh', machine: 'never-answered' }]),
  ],
  null,
)

test("a chat's memory is filed under its address and the agent", () => {
  expect(chatMemoryKey('env-here:ws1', 'a1')).toBe(JSON.stringify(['env-here:ws1', 'a1']))
})

test("a chat's address is its environment's id and its id there, once that machine has said its id", () => {
  expect(chatAddressOn(null, 'ws1', ids)).toBe('env-here:ws1')
  expect(chatAddressOn('ssh:m1', 'ws2', ids)).toBe('env-build-box:ws2')
  expect(chatAddressOn('ssh:never-answered', 'ws3', ids)).toBeNull()
  expect(chatAddressIn(null, 'ws1')).toBeNull()
})

test('the window says its own id by its welcome before its list does', () => {
  const welcomed = windowEnvironmentIdsOf([], 'env-welcomed')
  expect(chatAddressOn(null, 'ws1', welcomed)).toBe('env-welcomed:ws1')
})
