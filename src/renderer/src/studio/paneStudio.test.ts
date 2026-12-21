import { beforeEach, expect, test, vi } from 'vitest'

// Which Studio a pane's files and git are asked of: the machine its folder's
// path names, and, for a folder on this computer's drives, the WSL
// distribution one of whose listed chats runs there.

const followed = vi.hoisted(() => ({ sources: [] as unknown[], targets: [] as Array<{ route: string; name: string }> }))
const asked = vi.hoisted(() => ({ client: null as unknown, targets: [] as Array<{ route: string; name: string }> }))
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
  pairedConnectionOf: (route: string | null) => (route?.startsWith('tailnet:') ? route.slice('tailnet:'.length) : null),
  environmentStudioOutdated: (name: string) => `Update BuildDog on ${name}.`,
}))

import { askStudioOfPaths, distributionOfDrivePath, machineOfAsk } from './paneStudio'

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
