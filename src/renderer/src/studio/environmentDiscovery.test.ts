import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import { closeEnvironmentStudios, configureEnvironmentStudio } from './environmentStudio'
import { createEnvironmentChat } from './environmentDiscovery'

// A chat started on another machine whose answer never came back. The machine
// may have made it all the same, so the window asks once more, under the same
// command id and on a connection of its own, and opens the chat that it made.

const MACHINE = { route: 'tailnet:tnc_mini', name: 'mac-mini' }
const api = {} as object
;(globalThis as { window?: unknown }).window = { api }
afterEach(() => {
  vi.useRealTimers()
  closeEnvironmentStudios(api as never)
})

/** A connection whose `conversation.create` answers as `answer` says, noting every create it is asked. */
function machine(answer: (connection: number) => 'never' | 'chat') {
  const creates: Array<{ connection: number; commandId: unknown }> = []
  let connections = 0
  const closed: number[] = []
  configureEnvironmentStudio(api, {
    connect: async () => {
      const connection = ++connections
      return {
        state: 'open',
        supports: () => true,
        welcome: { environment: { id: 'env-mini' } },
        rpc: {
          'conversation.create': (params: { commandId: unknown }) => {
            creates.push({ connection, commandId: params.commandId })
            return answer(connection) === 'never'
              ? new Promise(() => undefined)
              : Promise.resolve({
                  conversation: {
                    workspaceId: 'ws-1',
                    agentId: 'agent-1',
                    name: 'Fix it',
                    providerId: 'p',
                    modelId: 'm',
                  },
                })
          },
        },
        closed: new Promise(() => undefined),
        close: () => closed.push(connection),
      } as never
    },
  })
  return { creates, closed }
}

test('a create that was not answered in time is asked again on a new connection, and opens the chat it made', async () => {
  vi.useFakeTimers()
  const mini = machine((connection) => (connection === 1 ? 'never' : 'chat'))
  const started = createEnvironmentChat(MACHINE, { workspaceId: 'ws-1', prompt: 'Fix it' })
  await vi.advanceTimersByTimeAsync(61_000)
  const created = await started
  assert.ok(created.ok, created.ok ? '' : created.message)
  assert.equal(created.agentId, 'agent-1')
  assert.deepEqual(
    mini.creates.map((create) => create.connection),
    [1, 2],
  )
  assert.equal(mini.creates[0]?.commandId, mini.creates[1]?.commandId, 'the retry is the same command there')
  assert.deepEqual(mini.closed, [2], 'the retry’s own connection is closed, and the held one is left alone')
})

test('a create that is still not answered on the retry says so, and a chat with pictures is not asked twice', async () => {
  vi.useFakeTimers()
  const mini = machine(() => 'never')
  const started = createEnvironmentChat(MACHINE, { workspaceId: 'ws-1', prompt: 'Fix it' })
  await vi.advanceTimersByTimeAsync(121_000)
  const created = await started
  assert.equal(created.ok, false)
  assert.match(created.ok ? '' : created.message, /mac-mini did not answer in time/u)
  assert.equal(mini.creates.length, 2)

  const withPicture = createEnvironmentChat(MACHINE, {
    workspaceId: 'ws-1',
    prompt: 'What is this?',
    images: [{ id: 'img-1', name: 'a.png', mediaType: 'image/png', byteLength: 8, dataBase64: 'iVBORw0KGgo=' }],
  })
  await vi.advanceTimersByTimeAsync(121_000)
  assert.equal((await withPicture).ok, false)
  assert.equal(mini.creates.length, 3, 'asked once')
})
