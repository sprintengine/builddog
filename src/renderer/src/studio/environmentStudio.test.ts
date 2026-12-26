import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { StudioError } from '../../../../packages/client-runtime/src/public'
import { STUDIO_PROTOCOL_VERSION } from '../../../../packages/studio-protocol/src/public'
import { peerRefusal } from '../../../main/automation/tailnet/tailnet-peer-studio'
import {
  closeEnvironmentStudios,
  configureEnvironmentStudio,
  environmentRefusal,
  holdEnvironmentStudio,
  keepUnlistedRoute,
} from './environmentStudio'
import { readKnowledgeBase } from './knowledgeBases'
import { readNewChatMemory } from './newChatMemory'

// A Studio a release ahead of this window: its window starts past this app's.
const newer = { protocolVersion: STUDIO_PROTOCOL_VERSION + 2, minProtocolVersion: STUDIO_PROTOCOL_VERSION + 1 }
const refusedByNewer = () =>
  new StudioError('unsupported_protocol_version', 'Update the other end.', undefined, undefined, newer)

test('a Studio ahead of this app is not blamed: the window and main say to update this app', () => {
  const words = `This BuildDog needs BuildDog protocol ${newer.minProtocolVersion} or newer, and this app speaks ${STUDIO_PROTOCOL_VERSION}. Update this app.`
  assert.deepEqual(environmentRefusal({ name: 'build-box' }, refusedByNewer()), {
    kind: 'incompatible',
    code: 'unsupported_protocol_version',
    message: words,
  })
  assert.deepEqual(peerRefusal({ machineName: 'build-box' }, refusedByNewer()), {
    kind: 'incompatible',
    code: 'unsupported_protocol_version',
    message: words,
  })
})

test('a Studio older than what was asked is still the machine to update, and a machine away is unavailable', () => {
  assert.deepEqual(environmentRefusal({ name: 'build-box' }, new StudioError('outdated', '')), {
    kind: 'outdated',
    code: 'outdated',
    message: 'Update BuildDog on build-box to use this here.',
  })
  assert.equal(environmentRefusal({ name: 'build-box' }, new StudioError('unknown_method', 'No.')).kind, 'outdated')
  assert.equal(peerRefusal({ machineName: 'build-box' }, new StudioError('unknown_method', 'No.')).kind, 'outdated')
  for (const code of ['unavailable', 'closed', 'disconnected', 'hello_timeout'])
    assert.equal(environmentRefusal({ name: 'build-box' }, new StudioError(code, 'Away.')).kind, 'unavailable')
  assert.equal(environmentRefusal({ name: 'build-box' }, new StudioError('scope_required', 'No.')).kind, 'unauthorized')
  assert.equal(environmentRefusal({ name: 'build-box' }, new StudioError('not_found', 'No.')).kind, 'refused')
})

// A WSL distribution's Studio speaks plain Linux paths. Every client of it
// that the window hands out spells them for the distribution on the way there
// and for this computer on the way back; any other route's is left as it is.

const api = {} as object
;(globalThis as { window?: unknown }).window = { api }
afterEach(() => closeEnvironmentStudios(api as never))

/** A Studio on every route that notes what it is asked, and lists one chat in `/home/dev/repo`, worked in a worktree of `/mnt/d/code`. */
function studios() {
  const asked: Array<{ route: string; method: string; params: unknown }> = []
  configureEnvironmentStudio(api, {
    connect: async (route) =>
      ({
        state: 'open',
        supports: () => true,
        welcome: { environment: { id: `env-${route}`, driveMountRoot: '/mnt/' } },
        request: (method: string, params: unknown) => {
          asked.push({ route, method, params })
          return Promise.resolve(
            method === 'workspaces.list'
              ? {
                  workspaces: [{ id: 'w-1', folderPath: '/home/dev/repo', worktree: { projectFolder: '/mnt/d/code' } }],
                }
              : { worktree: false },
          )
        },
        closed: new Promise(() => undefined),
        close: () => undefined,
      }) as never,
  })
  return asked
}

test('a WSL project’s knowledge base and New chat memory are asked for by its folder as the distribution spells it', async () => {
  const asked = studios()
  const ubuntu = { route: 'wsl:Ubuntu', name: 'WSL: Ubuntu' }
  await readKnowledgeBase(ubuntu, '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo')
  await readNewChatMemory(ubuntu, 'D:\\code')
  await readNewChatMemory({ route: 'tailnet:c1', name: 'mac-mini' }, 'D:\\code')
  assert.deepEqual(
    asked.map(({ route, params }) => [route, (params as { folder: string }).folder]),
    [
      ['wsl:Ubuntu', '/home/dev/repo'],
      ['wsl:Ubuntu', '/mnt/d/code'],
      ['tailnet:c1', 'D:\\code'],
    ],
  )
})

test('the chats a held WSL connection lists come back in folders as this computer spells them', async () => {
  studios()
  const hold = holdEnvironmentStudio({ route: 'wsl:Ubuntu', name: 'WSL: Ubuntu' }, { api: api as never })
  const listed = await (await hold.client).request('workspaces.list', {})
  hold.release()
  assert.deepEqual(listed.workspaces[0], {
    id: 'w-1',
    folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
    worktree: { projectFolder: 'D:\\code' },
  })
})

test('a route that the list leaves out on purpose keeps its connection while the desktop that carries it is listed', async () => {
  const relay = 'relay:mini.env-agents'
  const mini = { routes: [{ kind: 'tailnet', connection: 'mini' }], connection: { state: 'offline' } }
  let listed: unknown[] = [mini]
  let changed = () => {}
  const closed: string[] = []
  const api = {
    environmentsList: async () => listed,
    onEnvironmentsChanged: (listener: () => void) => {
      changed = listener
      return () => {}
    },
  } as never
  configureEnvironmentStudio(api, {
    connect: async (route) =>
      ({
        state: 'open',
        supports: () => true,
        close: () => closed.push(route),
        closed: new Promise(() => {}),
      }) as never,
  })
  const listChanged = async () => {
    changed()
    await new Promise((resolve) => setTimeout(resolve, 0))
  }
  const letGo = keepUnlistedRoute(relay, 'tailnet:mini')
  await holdEnvironmentStudio({ route: relay, name: 'mac-mini' }, { api }).client
  await listChanged()
  assert.deepEqual(closed, [])
  // The pairing is forgotten.
  listed = []
  await listChanged()
  assert.deepEqual(closed, [relay])
  // A route that nothing keeps goes as it always did.
  letGo()
  listed = [mini]
  await holdEnvironmentStudio({ route: relay, name: 'mac-mini' }, { api }).client
  await listChanged()
  assert.deepEqual(closed, [relay, relay])
})
