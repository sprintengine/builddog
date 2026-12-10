import { expect, test } from 'vitest'

import type { ContainerHost, DockerStatus } from '../../../shared/containers'
import { containerPlacesNow } from './container-places'

const ready: DockerStatus = { state: 'ready', words: '', imageReady: true, canStart: null, version: '29.2.1' }

test('the places are the ones Settings lists, each with its line, and only a connected SSH machine', async () => {
  const asked: ContainerHost[] = []
  const places = await containerPlacesNow({
    platform: 'darwin',
    machines: [
      { id: 'build-box', state: 'connected' },
      { id: 'mac-mini', state: 'disconnected' },
      { id: 'ctr-1', state: 'connected', container: {} as never },
    ] as never,
    hostLabel: (host) => (host.kind === 'local' ? 'this Mac' : host.machine),
    status: async (host) => {
      asked.push(host)
      return host.kind === 'local' ? ready : { state: 'missing', words: '', imageReady: false, canStart: null }
    },
  })
  expect(asked).toEqual([{ kind: 'local' }, { kind: 'ssh', machine: 'build-box' }])
  expect(places).toEqual([
    {
      place: { kind: 'local' },
      name: 'this Mac',
      ready: true,
      words: 'Docker 29.2.1 is running, so it can make containers.',
      imageReady: true,
    },
    {
      place: { kind: 'ssh', machine: 'build-box' },
      name: 'build-box',
      ready: false,
      words: 'Nothing that runs containers is installed.',
      imageReady: false,
    },
  ])
})

test('Windows itself is no place, and a build with no server for a container is never ready', async () => {
  const places = await containerPlacesNow({
    platform: 'win32',
    machines: [{ id: 'build-box', state: 'connected' }] as never,
    hostLabel: () => 'build-box',
    status: async () => ({ ...ready, noServer: true }),
  })
  expect(places.map((place) => place.place)).toEqual([{ kind: 'ssh', machine: 'build-box' }])
  expect(places[0]?.ready).toBe(false)
  expect(places[0]?.words).toMatch(/no server to put in a container/u)
})
