import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type { ChatContainerEntry } from '../../shared/containers'
import { createContainerChatRows } from './container-chat-rows'

// The desktop follows the chats of the chat containers that it made, on its
// owner connection to each, and keeps each chat's row from the last time its
// container ran, so a paired device lists it without the container started.

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const ENV = '11111111-2222-3333-4444-555555555555'

function fakeClient(environmentId: string) {
  let closeIt: () => void = () => undefined
  const closed = new Promise<void>((resolve) => (closeIt = resolve))
  const pushes: Array<() => void> = []
  let title = 'Fix the build'
  const client = {
    welcome: { environment: { id: environmentId } },
    supports: () => true,
    rpc: {
      'workspaces.list': async () => ({
        workspaces: [
          { id: 'chat-1', name: title, folderPath: '/home/node/work/app' },
          { id: 'other', name: 'Not this one', folderPath: null },
        ],
      }),
    },
    request: async () => ({
      conversations: [
        { workspaceId: 'chat-1', agentId: 'a-1', title },
        { workspaceId: 'other', agentId: 'a-2', title: 'x' },
      ],
    }),
    subscribe: (_topic: string, _params: unknown, listener: { onPayload(): void }) => {
      pushes.push(() => listener.onPayload())
      return () => undefined
    },
    closed,
  } as unknown as StudioClient
  return {
    client,
    close: () => closeIt(),
    rename: (next: string) => {
      title = next
      for (const push of pushes) push()
    },
  }
}

function setup(entry: Partial<ChatContainerEntry> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'container-rows-'))
  dirs.push(dir)
  const fake = fakeClient(ENV)
  let connected: (route: string) => void = () => undefined
  let changes = 0
  const deps = {
    owner: async () => ({ client: fake.client }),
    onConnected: (listener: (route: string) => void) => {
      connected = listener
      return () => undefined
    },
    storePath: join(dir, 'chat-container-rows.json'),
    onChanged: () => {
      changes += 1
    },
  }
  const rows = createContainerChatRows(deps)
  const container: ChatContainerEntry = {
    machine: 'abcdef0123456789',
    environmentId: ENV,
    workspaceId: 'chat-1',
    stopped: false,
    place: null,
    ...entry,
  }
  return { rows, deps, fake, container, connect: () => connected('ssh:abcdef0123456789'), changes: () => changes }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

test('a running chat container is read on its owner connection, and only its own chat is kept', async () => {
  const { rows, container, connect, changes } = setup()
  rows.setContainers([container])
  connect()
  await settle()
  const listed = rows.list({ workspaces: true })
  assert.equal(listed.length, 1)
  assert.equal(listed[0]!.environmentId, ENV)
  assert.equal(listed[0]!.workspace?.id, 'chat-1')
  assert.deepEqual(
    listed[0]!.conversations.map((thread) => thread.workspaceId),
    ['chat-1'],
  )
  assert.equal(changes(), 1, 'the devices are told the list moved')
  assert.equal(rows.list({ workspaces: false })[0]!.workspace, undefined, 'no workspace for a grant that reads none')
  assert.equal(rows.containerOf(ENV)?.machine, 'abcdef0123456789')
  assert.equal(rows.containerOf('99999999-2222-3333-4444-555555555555'), null)
})

test('a change in the container is read again, and a stopped container keeps its last row across a restart', async () => {
  const first = setup()
  first.rows.setContainers([first.container])
  first.connect()
  await settle()
  first.fake.rename('Fixed the build')
  await new Promise((resolve) => setTimeout(resolve, 400))
  assert.equal(first.rows.list({ workspaces: true })[0]!.workspace?.name, 'Fixed the build')
  await first.rows.settled()
  first.rows.close()

  // The same file, read by a server that has just started: the container is stopped and nothing connects.
  const again = createContainerChatRows({
    ...first.deps,
    owner: async () => assert.fail('a stopped container is not asked'),
  })
  again.setContainers([{ ...first.container, stopped: true }])
  await again.settled()
  const listed = again.list({ workspaces: true })
  assert.equal(listed[0]!.workspace?.name, 'Fixed the build')
  assert.equal(listed[0]!.stopped, true)
})

test('a server whose environment id is not the one main recorded is not read, and a removed container leaves the list', async () => {
  const remade = setup({ environmentId: '99999999-2222-3333-4444-555555555555' })
  remade.rows.setContainers([remade.container])
  remade.connect()
  await settle()
  assert.deepEqual(remade.rows.list({ workspaces: true }), [])

  const gone = setup()
  gone.rows.setContainers([gone.container])
  gone.connect()
  await settle()
  assert.equal(gone.rows.list({ workspaces: true }).length, 1)
  gone.rows.setContainers([])
  assert.deepEqual(gone.rows.list({ workspaces: true }), [])
  assert.equal(gone.rows.containerOf(ENV), null)
})

test('an environment id that two chat containers both report names neither of them', async () => {
  const { rows, container } = setup()
  const other = { ...container, machine: 'fedcba9876543210', workspaceId: 'chat-2' }
  rows.setContainers([container])
  assert.equal(rows.containerOf(ENV)?.machine, container.machine)
  // An agent in the other container made its server say this one's id.
  rows.setContainers([container, other])
  assert.equal(rows.containerOf(ENV), null)
})
