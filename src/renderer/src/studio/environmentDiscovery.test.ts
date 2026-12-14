import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import { closeEnvironmentStudios, configureEnvironmentStudio } from './environmentStudio'
import { browseEnvironmentThrough, createEnvironmentChat } from './environmentDiscovery'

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

// A chat with pictures is started first and then sent its first message,
// whose answer comes only when its turn ends. The window opens the chat once
// its feed shows that message, and does not wait for the turn.

const PICTURE = { id: 'img-1', name: 'a.png', mediaType: 'image/png', byteLength: 8, dataBase64: 'iVBORw0KGgo=' }

/** A machine that takes pictures, and answers the first message as `send` says. */
function pictureMachine(send: () => Promise<unknown>) {
  const feed: Array<(frame: unknown) => void> = []
  const stopped: number[] = []
  configureEnvironmentStudio(api, {
    connect: async () =>
      ({
        state: 'open',
        supports: () => true,
        welcome: { environment: { id: 'env-air' } },
        rpc: {
          'conversation.create': async () => ({
            conversation: {
              workspaceId: 'ws-1',
              agentId: 'agent-1',
              sessionId: 'session-1',
              name: 'Logo',
              providerId: 'p',
              modelId: 'm',
            },
          }),
        },
        request: async (method: string) => {
          if (method === 'uploads.begin') return { uploadId: 'upload-1', chunkBytes: 1024 }
          if (method === 'session.send') return send()
          return {}
        },
        conversations: {
          follow: (_chat: unknown, _options: unknown, onFrame: (frame: unknown) => void) => {
            feed.push(onFrame)
            return () => stopped.push(feed.length)
          },
        },
        closed: new Promise(() => undefined),
        close: () => undefined,
      }) as never,
  })
  return {
    stopped,
    /** The chat's feed shows the person's message. */
    taken: () => feed.at(-1)?.({ type: 'event', event: { type: 'user_message' } }),
    followed: () => feed.length,
  }
}

test('a chat with pictures opens once its first message is taken, while its turn is still running', async () => {
  vi.useFakeTimers()
  const air = pictureMachine(() => new Promise(() => undefined))
  const started = createEnvironmentChat(MACHINE, { workspaceId: 'ws-1', prompt: 'Make the logo', images: [PICTURE] })
  await vi.advanceTimersByTimeAsync(1_000)
  assert.equal(air.followed(), 1)
  air.taken()
  const created = await started
  assert.ok(created.ok, created.ok ? '' : created.message)
  assert.equal(created.agentId, 'agent-1')
  assert.equal(air.stopped.length, 1, 'the feed is let go once the message is seen')
})

test('a first message that is refused before its turn begins still says why', async () => {
  const air = pictureMachine(async () => {
    throw new Error('That picture is too large.')
  })
  const created = await createEnvironmentChat(MACHINE, { workspaceId: 'ws-1', prompt: 'Logo', images: [PICTURE] })
  assert.equal(created.ok, false)
  assert.match(created.ok ? '' : created.message, /That picture is too large/u)
  assert.equal(air.stopped.length, 1)
})

test('a browse reads which chat is Dog’s from its mark, and from his folder only on a Studio before the mark', async () => {
  const listed = [
    { id: 'w-dog', name: 'Dog', folderPath: '/Users/dev/.builddog/dog', dog: true },
    // A chat that lost his mark still stands in his folder.
    { id: 'w-old', name: 'Dog', folderPath: '/Users/dev/.builddog/dog' },
    { id: 'w-app', name: 'Port the parser', folderPath: '/Users/dev/app' },
  ]
  const browseWith = async (capabilities: string[]) => {
    const browse = await browseEnvironmentThrough(MACHINE, (work) =>
      work({
        supports: (capability: string) => capabilities.includes(capability),
        grant: { scopes: ['workspaces:read'], owner: true },
        rpc: { 'workspaces.list': async () => ({ workspaces: listed }) },
      } as never),
    )
    return Object.fromEntries(browse.workspaces.map((workspace) => [workspace.id, workspace.dog]))
  }
  assert.deepEqual(await browseWith(['workspaces', 'dog', 'dog-mark']), {
    'w-dog': 'marked',
    'w-old': undefined,
    'w-app': undefined,
  })
  // Before the mark, the Studio cannot say which chat is his: both in his folder read as his thread.
  assert.deepEqual(await browseWith(['workspaces', 'dog']), {
    'w-dog': 'marked',
    'w-old': 'by-folder',
    'w-app': undefined,
  })
  // A Studio with no Dog at all has no chat of his.
  assert.deepEqual(await browseWith(['workspaces']), { 'w-dog': 'marked', 'w-old': undefined, 'w-app': undefined })
})

// A chat started in a WSL distribution's own Studio, in a folder this
// computer names: the window's client of it hands the distribution the folder
// as Linux spells it, and one it cannot reach is refused here, before
// anything is asked.

/** A WSL distribution's Studio that mounts this computer's drives at `driveMountRoot`, noting the folder of every create. */
function distribution(driveMountRoot: string | null) {
  const folders: unknown[] = []
  configureEnvironmentStudio(api, {
    connect: async () =>
      ({
        state: 'open',
        supports: () => true,
        welcome: { environment: { id: 'env-wsl', driveMountRoot } },
        // The respelling client asks by `request`, whatever its caller called.
        request: (method: string, params: { folder?: unknown; inWorktree?: unknown }) => {
          if (method !== 'conversation.create') return Promise.reject(new Error(method))
          folders.push(params.inWorktree ?? params.folder)
          return Promise.resolve({
            conversation: { workspaceId: 'ws-1', agentId: 'agent-1', name: 'hi', providerId: 'p', modelId: 'm' },
          })
        },
        closed: new Promise(() => undefined),
        close: () => undefined,
      }) as never,
  })
  return folders
}

const UBUNTU = { route: 'wsl:Ubuntu', name: 'WSL: Ubuntu' }

test('a chat in a WSL distribution is asked for in the folder as the distribution spells it', async () => {
  const folders = distribution('/mnt/')
  assert.ok((await createEnvironmentChat(UBUNTU, { folder: 'D:\\Workspace\\builddog', prompt: 'hi' })).ok)
  assert.ok(
    (await createEnvironmentChat(UBUNTU, { folder: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo', prompt: 'hi' })).ok,
  )
  assert.ok((await createEnvironmentChat(UBUNTU, { folder: '/home/dev/repo', prompt: 'hi' })).ok)
  assert.ok(
    (
      await createEnvironmentChat(UBUNTU, {
        workspaceId: 'ws-1',
        worktree: { kind: 'existing', path: 'D:\\Workspace\\wt' },
        prompt: 'hi',
      })
    ).ok,
  )
  assert.deepEqual(folders, ['/mnt/d/Workspace/builddog', '/home/dev/repo', '/home/dev/repo', '/mnt/d/Workspace/wt'])

  const elsewhere = await createEnvironmentChat(UBUNTU, {
    folder: '\\\\wsl.localhost\\Debian\\home\\dev',
    prompt: 'hi',
  })
  assert.equal(elsewhere.ok, false)
  assert.equal(folders.length, 4, 'a folder the distribution cannot reach is never asked for')
})

test('a drive is spelled under the mount root the distribution says, and refused where it mounts none', async () => {
  const atRoot = distribution('/')
  assert.ok((await createEnvironmentChat(UBUNTU, { folder: 'D:\\Workspace\\builddog', prompt: 'hi' })).ok)
  assert.deepEqual(atRoot, ['/d/Workspace/builddog'])
  closeEnvironmentStudios(api as never)

  const unmounted = distribution(null)
  const refused = await createEnvironmentChat(UBUNTU, { folder: 'D:\\Workspace\\builddog', prompt: 'hi' })
  assert.equal(refused.ok, false)
  assert.match(refused.ok ? '' : refused.message, /drive/iu)
  assert.deepEqual(unmounted, [], 'never asked for')
})
