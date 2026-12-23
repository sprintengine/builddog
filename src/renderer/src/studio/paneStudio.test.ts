import { beforeEach, expect, test, vi } from 'vitest'

// Which Studio a pane's files and git are asked of: the machine its folder's
// path names, and, for a folder on this computer's drives, the WSL
// distribution one of whose listed chats runs there.

const followed = vi.hoisted(() => ({ sources: [] as unknown[], targets: [] as Array<{ route: string; name: string }> }))
const asked = vi.hoisted(() => ({
  client: null as unknown,
  targets: [] as Array<{ route: string; name: string }>,
  states: [] as Array<(state: string) => void>,
  released: 0,
}))
vi.mock('./environmentChats', () => ({
  followedEnvironmentChats: () => followed.sources,
  followedEnvironmentTargets: () => followed.targets,
}))
vi.mock('./windowStudioClient', () => ({ windowStudioClient: vi.fn() }))
vi.mock('./environmentStudio', () => ({
  withEnvironmentStudio: vi.fn(async (target: { route: string; name: string }, work: (client: unknown) => unknown) => {
    asked.targets.push(target)
    return work(asked.client)
  }),
  holdEnvironmentStudio: (target: { route: string; name: string }) => {
    asked.targets.push(target)
    const hold = {
      client: Promise.resolve(asked.client),
      onState: (listener: (state: string) => void) => {
        asked.states.push(listener)
        return () => asked.states.splice(asked.states.indexOf(listener), 1)
      },
      release: () => void (asked.released += 1),
    }
    return hold
  },
  pairedConnectionOf: (route: string | null) => (route?.startsWith('tailnet:') ? route.slice('tailnet:'.length) : null),
  environmentStudioOutdated: (name: string) => `Update BuildDog on ${name}.`,
}))

import {
  STUDIO_MAX_CLIENT_FRAME_BYTES,
  STUDIO_UPLOAD_CHUNK_BYTES,
} from '../../../../packages/studio-protocol/src/public'
import { askStudioOfPaths, distributionOfDrivePath, followMachinePush, machineOfAsk } from './paneStudio'

function distribution(route: string, folders: Array<string | null>, driveMountRoot?: string) {
  return {
    route,
    welcome: () => ({ environment: { driveMountRoot } }),
    snapshot: () => ({
      rows: { browse: { workspaces: folders.map((folderPath, i) => ({ id: `w${i}`, folderPath })) } },
    }),
  }
}

beforeEach(() => {
  followed.sources = []
  followed.targets = []
  asked.client = null
  asked.targets = []
  asked.states = []
  asked.released = 0
})

function pairedClient(owner: boolean, answer: unknown) {
  const request = vi.fn(async () => answer)
  return {
    request,
    supports: () => true,
    grant: {
      owner,
      scopes: owner ? ['files:read', 'files:write', 'workspaces:read'] : ['conversation:read', 'workspaces:read'],
    },
    welcome: { environment: {} },
  }
}

test("a paired desktop's folder is asked of that desktop's server, as it spells its paths", async () => {
  followed.targets = [{ route: 'tailnet:tnc_abc', name: 'mac-mini' }]
  expect(machineOfAsk({ path: 'paired://tnc_abc/Users/dev/repo' })).toEqual({ machine: 'tailnet:tnc_abc' })
  expect(machineOfAsk({ path: 'paired://tnc_abc/Users/dev/repo', toFolder: '/Users/dev/here' })).toEqual({
    mixed: true,
  })
  const client = pairedClient(true, { entries: [{ name: 'a.ts', isDir: false }] })
  asked.client = client
  await askStudioOfPaths('files.listDirectory', { path: 'paired://tnc_abc/Users/dev/repo' }, 'file-system', 'unserved')
  expect(asked.targets).toEqual([{ route: 'tailnet:tnc_abc', name: 'mac-mini' }])
  expect(client.request).toHaveBeenCalledWith('files.listDirectory', { path: '/Users/dev/repo' })
  // A Windows desktop's answer comes back spelled for this computer.
  asked.client = pairedClient(true, { repoRoot: 'C:\\code\\repo' })
  expect(
    await askStudioOfPaths(
      'files.repoRoot',
      { folderPath: 'paired://tnc_abc/C:/code/repo' },
      'files-mention',
      'unserved',
    ),
  ).toEqual({ repoRoot: 'paired://tnc_abc/C:/code/repo' })
})

test('a folder on a machine that a paired desktop carries this window to is asked of that machine', async () => {
  const carried = { route: 'relay:tnc_abc.env-1', name: 'Ubuntu on mac-mini' }
  followed.targets = [{ route: 'tailnet:tnc_abc', name: 'mac-mini' }, carried]
  const path = 'paired://tnc_abc.env-1/home/dev/repo'
  const client = pairedClient(true, { repoRoot: '/home/dev/repo' })
  asked.client = client
  expect(await askStudioOfPaths('files.repoRoot', { folderPath: path }, 'files-mention', 'unserved')).toEqual({
    repoRoot: path,
  })
  expect(asked.targets).toEqual([carried])
  expect(client.request).toHaveBeenCalledWith('files.repoRoot', { folderPath: '/home/dev/repo' })
  // The desktop and the machine it carries to are two machines.
  expect(machineOfAsk({ path, toFolder: 'paired://tnc_abc/Users/dev' })).toEqual({ mixed: true })
  // A device that is not the owner's own is told so in words, and nothing is asked.
  const guest = pairedClient(false, {})
  asked.client = guest
  await expect(askStudioOfPaths('files.readText', { path }, 'file-system', 'unserved')).rejects.toThrow(/Ubuntu on/)
  expect(guest.request).not.toHaveBeenCalled()
})

test('a pairing that does not reach the desktop’s files is told so in words, and nothing is asked', async () => {
  followed.targets = [{ route: 'tailnet:tnc_abc', name: 'mac-mini' }]
  const client = pairedClient(false, {})
  asked.client = client
  await expect(
    askStudioOfPaths('files.readText', { path: 'paired://tnc_abc/Users/dev/a.ts' }, 'file-system', 'unserved'),
  ).rejects.toThrow(/mac-mini/)
  expect(client.request).not.toHaveBeenCalled()
})

test("an SSH machine's folder and a WSL share are asked of their machine by their spelling", () => {
  expect(machineOfAsk({ path: 'ssh://build-box/home/dev/repo' })).toEqual({ machine: 'ssh:build-box' })
  expect(machineOfAsk({ path: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo' })).toEqual({ machine: 'wsl:Ubuntu' })
  expect(machineOfAsk({ path: '/Users/dev/repo' })).toEqual({ machine: null })
})

test("a drive folder a WSL chat runs in is that distribution's, and nothing else on the drive is", () => {
  followed.sources = [
    distribution('ssh:build-box', ['/mnt/c/code/repo']),
    distribution('wsl:Ubuntu', ['/home/dev/other', '/mnt/c/code/repo', null]),
  ]
  expect(machineOfAsk({ path: 'C:\\code\\repo' })).toEqual({ machine: 'wsl:Ubuntu' })
  expect(machineOfAsk({ rootPath: 'c:\\Code\\repo\\src\\app.ts' })).toEqual({ machine: 'wsl:Ubuntu' })
  expect(machineOfAsk({ path: 'C:\\code\\repo2' })).toEqual({ machine: null })
  expect(machineOfAsk({ path: 'D:\\code\\repo' })).toEqual({ machine: null })
  // Two machines in one ask are refused, as ever.
  expect(machineOfAsk({ path: 'C:\\code\\repo', toFolder: 'ssh://build-box/tmp' })).toEqual({ mixed: true })
})

test("a distribution's own drive mount root spells its drive folders", () => {
  followed.sources = [distribution('wsl:Debian', ['/drives/d/work'], '/drives/')]
  expect(distributionOfDrivePath('D:\\work\\notes.md')).toBe('wsl:Debian')
  expect(distributionOfDrivePath('C:\\work')).toBeNull()
})

test("a paired desktop's folder is followed on its own server, and read again after a drop", async () => {
  followed.targets = [{ route: 'tailnet:tnc_abc', name: 'mac-mini' }]
  const subscribe = vi.fn((_topic: string, _params: unknown, listener: { onPayload: (payload: unknown) => void }) => {
    listener.onPayload({ eventType: 'change', path: 'a.ts', paths: ['a.ts'] })
    return () => void (unsubscribed += 1)
  })
  let unsubscribed = 0
  asked.client = { ...pairedClient(true, {}), subscribe }
  const heard: unknown[] = []
  let reread = 0
  const stop = followMachinePush({
    path: 'paired://tnc_abc/C:/code/app',
    topic: 'files.watchPath',
    params: { path: 'paired://tnc_abc/C:/code/app' },
    capability: 'file-system',
    onPayload: (event) => heard.push(event),
    onReopen: () => void (reread += 1),
  })
  await vi.waitFor(() => expect(subscribe).toHaveBeenCalled())
  expect(asked.targets).toEqual([{ route: 'tailnet:tnc_abc', name: 'mac-mini' }])
  expect(subscribe.mock.calls[0]!.slice(0, 2)).toEqual(['files.watchPath', { path: 'C:\\code\\app' }])
  expect(heard).toEqual([{ eventType: 'change', path: 'a.ts', paths: ['a.ts'] }])
  // Open at first says nothing; a drop and its return is a read of everything.
  for (const state of ['open', 'reconnecting', 'open']) for (const listener of asked.states) listener(state)
  expect(reread).toBe(1)
  stop()
  expect([unsubscribed, asked.released, asked.states.length]).toEqual([1, 1, 0])
})

test('a pairing that does not reach a folder follows nothing there, and says nothing', async () => {
  const subscribe = vi.fn(() => () => undefined)
  asked.client = { ...pairedClient(false, {}), subscribe }
  const stop = followMachinePush({
    path: 'paired://tnc_abc/Users/dev/app',
    topic: 'files.watchPath',
    params: { path: 'paired://tnc_abc/Users/dev/app' },
    capability: 'file-system',
    onPayload: () => undefined,
    onReopen: () => undefined,
  })
  await new Promise((resolve) => setTimeout(resolve, 0))
  expect(subscribe).not.toHaveBeenCalled()
  stop()
  expect(asked.released).toBe(1)
})

test('a capture goes with its call when it fits in a frame, and is sent up in pieces first when it does not', async () => {
  const { filesApi } = await vi.importActual<typeof import('./files')>('./files')
  const sent: Array<{ method: string; params: Record<string, unknown> }> = []
  let serves = (_capability: string) => true
  asked.client = {
    request: async (method: string, params: Record<string, unknown>) => {
      sent.push({ method, params })
      if (method === 'uploads.begin') return { uploadId: 'up-1', chunkBytes: STUDIO_UPLOAD_CHUNK_BYTES }
      return method === 'files.saveDroppedImage' ? { path: '/home/dev/.builddog/shot.png' } : {}
    },
    supports: (capability: string) => serves(capability),
    welcome: { environment: {} },
  }
  const folder = 'ssh://box/home/dev/app'
  const small = 'iVBORw0KGgo='
  expect(await filesApi.saveCapture(folder, { name: 'shot', dataBase64: small })).toBe(
    'ssh://box/home/dev/.builddog/shot.png',
  )
  expect(sent.map((each) => each.method)).toEqual(['files.saveDroppedImage'])
  expect(sent[0]!.params).toMatchObject({ dataBase64: small, folderPath: '/home/dev/app' })

  // Over the frame limit: every frame fits, the pieces are the picture, and the save names them.
  sent.length = 0
  const large = Buffer.alloc(STUDIO_MAX_CLIENT_FRAME_BYTES + 1, 7).toString('base64')
  expect(await filesApi.saveCapture(folder, { name: 'shot', dataBase64: large })).toBe(
    'ssh://box/home/dev/.builddog/shot.png',
  )
  for (const each of sent) expect(JSON.stringify(each).length).toBeLessThan(STUDIO_MAX_CLIENT_FRAME_BYTES)
  const pieces = sent.filter((each) => each.method === 'uploads.append').map((each) => each.params.dataBase64)
  expect(pieces.join('')).toBe(large)
  expect(sent.at(-1)).toMatchObject({
    method: 'files.saveDroppedImage',
    params: { uploadId: 'up-1', folderPath: '/home/dev/app', name: 'shot' },
  })
  expect(sent.at(-1)!.params).not.toHaveProperty('dataBase64')

  // A machine whose server is older is told apart in words, and is sent nothing.
  sent.length = 0
  serves = (capability) => capability !== 'capture-uploads'
  await expect(filesApi.saveCapture(folder, { name: 'shot', dataBase64: large })).rejects.toThrow(/BuildDog/)
  expect(sent).toEqual([])
})
