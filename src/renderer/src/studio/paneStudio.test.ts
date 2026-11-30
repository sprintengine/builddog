import { beforeEach, expect, test, vi } from 'vitest'

// Which Studio a pane's files and git are asked of: the machine its folder's
// path names, and, for a folder on this computer's drives, the WSL
// distribution one of whose listed chats runs there.

const followed = vi.hoisted(() => ({ sources: [] as unknown[] }))
vi.mock('./environmentChats', () => ({ followedEnvironmentChats: () => followed.sources }))
vi.mock('./windowStudioClient', () => ({ windowStudioClient: vi.fn() }))
vi.mock('./environmentStudio', () => ({ withEnvironmentStudio: vi.fn() }))

import { distributionOfDrivePath, machineOfAsk } from './paneStudio'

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
