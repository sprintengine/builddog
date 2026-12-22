import { expect, test } from 'vitest'

import type { ContainerHost, DockerStatus } from '../../../shared/containers'
import { containerPlacesNow } from './container-places'

const ready: DockerStatus = { state: 'ready', words: '', imageReady: true, canStart: null, version: '29.2.1' }

test('the places are the ones Settings lists, each with its line, and only a connected SSH machine', async () => {
  const asked: ContainerHost[] = []
  const places = await containerPlacesNow({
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
      words: 'You need Docker to make containers, and it isn’t installed.',
      imageReady: false,
    },
  ])
})

test('a build with no server for a container is never ready', async () => {
  const places = await containerPlacesNow({
    machines: [] as never,
    hostLabel: () => 'this PC',
    status: async () => ({ ...ready, noServer: true }),
  })
  expect(places.map((place) => place.place)).toEqual([{ kind: 'local' }])
  expect(places[0]?.ready).toBe(false)
  expect(places[0]?.words).toMatch(/Docker is running, but this version of BuildDog can’t make containers\./u)
})

test('Docker that answers but cannot be used is not ready, and its own words are the line', async () => {
  const words = 'Docker 29.1.3 is running on Windows, but this build of BuildDog cannot drive Docker on Windows yet.'
  const places = await containerPlacesNow({
    machines: [] as never,
    hostLabel: () => 'this PC',
    status: async () => ({ state: 'unusable', words, imageReady: false, canStart: null, version: '29.1.3' }),
  })
  expect(places).toEqual([{ place: { kind: 'local' }, name: 'this PC', ready: false, words, imageReady: false }])
})
