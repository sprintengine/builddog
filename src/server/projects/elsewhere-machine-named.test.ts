import { expect, test } from 'vitest'

import type { EnvironmentEntry } from '../../shared/environments'
import { machineNamed } from './elsewhere-machine-named'

const machine = (environmentId: string | null, displayName: string, more: object = {}) =>
  ({
    environmentId,
    displayName,
    routes: [{ kind: 'tailnet', connection: displayName }],
    ...more,
  }) as unknown as EnvironmentEntry

const known = [
  machine('env-build', 'build-box'),
  machine('env-ssh', 'Rack', { routes: [{ kind: 'ssh', id: 'rack' }] }),
  machine('env-one', 'dev-macbook-air'),
  machine('env-two', 'dev-macbook-air'),
  machine(null, 'new-box'),
  machine('env-chat', 'Container on rack', { chatContainer: { residents: false } }),
  machine('env-far', 'far-container', { routes: [{ kind: 'relay', via: 'x' }] }),
]
const named = (name: string, machines: EnvironmentEntry[] | null = known, placed: object = { ok: true }) =>
  machineNamed({
    ownEnvironmentId: () => 'env-here',
    ownName: () => 'mac-mini',
    ...(machines ? { machines: async () => machines } : {}),
    noOtherMachines: () => 'This server reaches no other machine.',
    place: (async () => placed) as never,
  })(name, undefined)

test('a machine is named by its name, however it is written, or by its id', async () => {
  const build = { ok: true, machine: { environmentId: 'env-build', name: 'build-box' } }
  expect(await named('build-box')).toEqual(build)
  expect(await named(' Build-Box ')).toEqual(build)
  expect(await named('env-build')).toEqual(build)
  expect(await named('rack')).toMatchObject({ machine: { environmentId: 'env-ssh' } })
  // This one is no other machine: the thread starts here as any does.
  expect(await named('env-here')).toEqual({ ok: true, machine: null })
  expect(await named('Mac-Mini')).toEqual({ ok: true, machine: null })
})

test('a name that says none, or several, is refused with what to write', async () => {
  const none = await named('windows-box')
  expect(none).toMatchObject({ ok: false, code: 'unknown_environment' })
  expect(none.ok ? '' : none.message).toContain('build-box, Rack')
  const several = await named('dev-macbook-air')
  expect(several.ok ? '' : several.message).toContain('env-one, env-two')
  expect(await named('new-box')).toMatchObject({ ok: false, code: 'unavailable' })
  for (const cannot of ['Container on rack', 'far-container'])
    expect(await named(cannot)).toMatchObject({ ok: false, code: 'invalid_arguments' })
})

test('a server that reaches no machines says so, and a caller that may not reach one is refused as elsewhere', async () => {
  const words = { ok: false, code: 'unavailable', message: 'This server reaches no other machine.' }
  expect(await named('build-box', null)).toEqual(words)
  expect(await named('build-box', [])).toEqual(words)
  const refused = { ok: false, code: 'permission_denied', message: 'Not from there.' }
  expect(await named('build-box', known, refused)).toEqual(refused)
})
