import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, test } from 'vitest'

import { forgetStudioHomes, studioHomeDir, windowsLocalDir } from '../studio-home'
import { openTestDatabase } from '../../../tests/studio-database'
import { createChatLogs } from '../../server/db/chat-logs'
import { storeKey, workspaceStorePath, workspaceStoreRoot } from '../workspace-store'
import { dataFolderMoveLines, settleDataFoldersAtStart } from './data-folders-at-start'

// A machine in a scratch folder: a home, the platform's application data
// folder and Windows' local one. Nothing here reads or moves a real folder.
function machine() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'data-folders-start-')))
  const home = join(root, 'home')
  const appData = join(root, 'appData')
  const localAppData = join(root, 'localAppData')
  for (const dir of [home, appData, localAppData]) mkdirSync(dir, { recursive: true })
  const paths: Record<string, string> = {}
  const app = {
    isPackaged: true,
    getPath: (name: string) => (name === 'appData' ? appData : assert.fail(`asked for ${name}`)),
    setPath: (name: string, value: string) => {
      paths[name] = value
    },
    // Electron makes the logs folder when its path is set, as this does.
    setAppLogsPath: (value?: string) => {
      paths.logs = value ?? ''
      if (value) mkdirSync(value, { recursive: true })
    },
  }
  return { root, home, appData, localAppData, paths, app: app as never }
}

function fill(dir: string, name = 'state.json'): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), '{}')
}

const quiet = { userDataInUse: () => false, homeInUse: () => false }

afterEach(() => forgetStudioHomes())

test('a fresh install starts on the new folders, and nothing is logged', () => {
  const m = machine()
  const notes = settleDataFoldersAtStart(m.app, { platform: 'darwin', home: m.home, ...quiet })
  assert.equal(m.paths.userData, join(m.appData, 'BuildDog'))
  assert.equal(studioHomeDir(m.home), join(m.home, '.builddog'))
  assert.deepEqual(
    notes.map((note) => note.move.outcome),
    ['fresh', 'fresh'],
  )
  assert.deepEqual(dataFolderMoveLines(notes), [])
})

test('an install from before the rename moves both folders and leaves links at the old paths', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-studio'), 'Preferences')
  fill(join(m.home, '.sprintengine', 'bin'), 'current')
  fill(join(m.home, '.sprintengine', 'chats', '2026-10-10-hello-ab12cd34'), 'notes.md')

  const notes = settleDataFoldersAtStart(m.app, { platform: 'linux', home: m.home, ...quiet })
  assert.equal(m.paths.userData, join(m.appData, 'builddog'), 'Linux keeps a lower-case name')
  assert.ok(existsSync(join(m.appData, 'builddog', 'Preferences')))
  assert.ok(lstatSync(join(m.appData, 'sprintengine-studio')).isSymbolicLink())
  assert.equal(studioHomeDir(m.home), join(m.home, '.builddog'))
  assert.ok(existsSync(join(m.home, '.builddog', 'bin', 'current')))
  assert.ok(lstatSync(join(m.home, '.sprintengine')).isSymbolicLink())
  assert.ok(existsSync(join(m.home, '.sprintengine', 'chats', '2026-10-10-hello-ab12cd34', 'notes.md')))

  const lines = dataFolderMoveLines(notes)
  assert.equal(lines.length, 2)
  assert.ok(lines.every((line) => !line.warning && /Moved/u.test(line.text)))
})

test('a chat started without a project before the move still has its history after it', async () => {
  const m = machine()
  const storeHome = process.env.SPRINTENGINE_STORE_HOME
  process.env.SPRINTENGINE_STORE_HOME = m.home
  try {
    const chat = '2026-10-10-hello-ab12cd34'
    fill(join(m.home, '.sprintengine', 'chats', chat), 'notes.md')
    const database = openTestDatabase()
    const logs = createChatLogs({ database })
    // The database names a log by the store that the chat's transcript is kept in.
    const logIn = (chatsFolder: string) => {
      const root = join(m.home, chatsFolder, 'chats', chat)
      return { root, path: workspaceStorePath(root, 'conversations', 'chat-1', 'agent.jsonl') }
    }
    const before = logIn('.sprintengine')
    await logs.append(
      before.path,
      before.root,
      [{ seq: 1, firstSeq: 1, type: 'user_message', turnId: null, body: '{}' }],
      [],
    )

    settleDataFoldersAtStart(m.app, { platform: 'darwin', home: m.home, ...quiet })
    assert.ok(lstatSync(join(m.home, '.sprintengine')).isSymbolicLink())

    // The chat's recorded folder still names the old path, which is a link now;
    // a chat opened from the new path finds the same history.
    for (const after of [logIn('.sprintengine'), logIn('.builddog')]) {
      assert.equal((await logs.info(after.path, after.root))?.lastSeq, 1, after.root)
    }
    assert.equal(workspaceStoreRoot(logIn('.builddog').root), workspaceStoreRoot(join(m.home, '.builddog', 'chats')))
    assert.match(workspaceStoreRoot(logIn('.builddog').root), /\.builddog[\\/]workspaces[\\/]chats-/u)
  } finally {
    if (storeHome === undefined) delete process.env.SPRINTENGINE_STORE_HOME
    else process.env.SPRINTENGINE_STORE_HOME = storeHome
  }
})

test('a second start finds everything moved and logs nothing', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-studio'))
  fill(join(m.home, '.sprintengine'))
  settleDataFoldersAtStart(m.app, { platform: 'darwin', home: m.home, ...quiet })
  forgetStudioHomes()
  const again = settleDataFoldersAtStart(m.app, { platform: 'darwin', home: m.home, ...quiet })
  assert.deepEqual(
    again.map((note) => note.move.outcome),
    ['already-moved', 'already-moved'],
  )
  assert.equal(m.paths.userData, join(m.appData, 'BuildDog'))
  assert.deepEqual(dataFolderMoveLines(again), [])
})

test('a home folder that was a link to storage elsewhere keeps the key that its projectless chats were stored under', async () => {
  if (process.platform === 'win32') return
  const m = machine()
  const storeHome = process.env.SPRINTENGINE_STORE_HOME
  process.env.SPRINTENGINE_STORE_HOME = m.home
  try {
    const chat = '2026-10-10-hello-ab12cd34'
    const storage = join(m.root, 'other-disk', 'app-folder')
    fill(join(storage, 'chats', chat), 'notes.md')
    symlinkSync(storage, join(m.home, '.sprintengine'))
    // A build from before the move keyed the store by the chats folder's real path.
    const oldKey = storeKey(join(storage, 'chats'))
    const database = openTestDatabase()
    const logs = createChatLogs({ database })
    const before = join(m.home, '.sprintengine', 'workspaces', oldKey, 'conversations', 'chat-1', 'agent.jsonl')
    await logs.append(before, m.home, [{ seq: 1, firstSeq: 1, type: 'user_message', turnId: null, body: '{}' }], [])

    const notes = settleDataFoldersAtStart(m.app, { platform: 'darwin', home: m.home, ...quiet })
    assert.equal(notes[1]?.move.outcome, 'moved')
    assert.equal(realpathSync(join(m.home, '.builddog')), storage, 'the link itself moved to the new name')

    const root = join(m.home, '.builddog', 'chats', chat)
    const after = workspaceStorePath(root, 'conversations', 'chat-1', 'agent.jsonl')
    assert.equal(basename(dirname(dirname(dirname(after)))), oldKey)
    assert.equal((await logs.info(after, root))?.lastSeq, 1)
  } finally {
    if (storeHome === undefined) delete process.env.SPRINTENGINE_STORE_HOME
    else process.env.SPRINTENGINE_STORE_HOME = storeHome
  }
})

test('with both data folders present the new one is used, the old one is kept, and that is logged', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-studio'))
  fill(join(m.appData, 'BuildDog'))
  const notes = settleDataFoldersAtStart(m.app, { platform: 'darwin', home: m.home, ...quiet })
  assert.equal(m.paths.userData, join(m.appData, 'BuildDog'))
  assert.ok(lstatSync(join(m.appData, 'sprintengine-studio')).isDirectory())
  assert.equal(notes[0]?.move.outcome, 'both')
  const lines = dataFolderMoveLines(notes)
  assert.equal(lines.length, 1)
  assert.equal(lines[0]?.warning, true)
})

test('a home folder that something else made first is joined with the old one, not used alone', () => {
  const m = machine()
  fill(join(m.home, '.sprintengine', 'bin'), 'current')
  // The extension template's keygen made the new folder before the app's first start.
  fill(join(m.home, '.builddog', 'keys'), 'extension.pem')
  const notes = settleDataFoldersAtStart(m.app, { platform: 'darwin', home: m.home, ...quiet })
  assert.equal(notes[1]?.move.outcome, 'joined')
  assert.equal(studioHomeDir(m.home), join(m.home, '.builddog'))
  assert.ok(existsSync(join(m.home, '.builddog', 'bin', 'current')))
  assert.ok(existsSync(join(m.home, '.builddog', 'keys', 'extension.pem')))
  assert.ok(lstatSync(join(m.home, '.sprintengine')).isSymbolicLink())
  assert.equal(dataFolderMoveLines(notes)[0]?.warning, false)
})

test('a folder a running BuildDog has open, or one that cannot be moved, keeps this run on the old one', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-studio'))
  fill(join(m.home, '.sprintengine'))
  const notes = settleDataFoldersAtStart(m.app, {
    platform: 'darwin',
    home: m.home,
    userDataInUse: (dir) => {
      assert.equal(dir, join(m.appData, 'sprintengine-studio'), 'the old folder is the one asked about')
      return true
    },
    homeInUse: () => false,
    fs: {
      renameSync: () => {
        throw Object.assign(new Error('EACCES: permission denied, rename'), { code: 'EACCES' })
      },
    },
  })
  assert.deepEqual(
    notes.map((note) => note.move.outcome),
    ['in-use', 'failed'],
  )
  assert.equal(m.paths.userData, join(m.appData, 'sprintengine-studio'))
  assert.equal(
    studioHomeDir(m.home),
    join(m.home, '.sprintengine'),
    'every path this run is built under the old folder',
  )
  assert.equal(existsSync(join(m.home, '.builddog')), false)
  assert.ok(dataFolderMoveLines(notes).every((line) => line.warning))
})

test("a running BuildDog's entry in the old home folder keeps it where it is", () => {
  const m = machine()
  const instances = join(m.home, '.sprintengine', 'instances')
  mkdirSync(instances, { recursive: true })
  // This test's own process stands in for the other BuildDog: it is running.
  writeFileSync(join(instances, String(process.pid)), '')
  const notes = settleDataFoldersAtStart(m.app, {
    platform: 'darwin',
    home: m.home,
    userDataInUse: () => false,
  })
  // The entry is this process's own pid, which is not "another" process...
  assert.equal(notes[1]?.move.outcome, 'moved')
  // ...so it takes another pid that is alive to hold the folder.
  forgetStudioHomes()
  const n = machine()
  const held = join(n.home, '.sprintengine', 'instances')
  mkdirSync(held, { recursive: true })
  writeFileSync(join(held, String(process.ppid)), '')
  const kept = settleDataFoldersAtStart(n.app, { platform: 'darwin', home: n.home, userDataInUse: () => false })
  assert.equal(kept[1]?.move.outcome, 'in-use')
  assert.equal(studioHomeDir(n.home), join(n.home, '.sprintengine'))
})

test('a pinned development profile moves from its old name; another pinned folder is left alone', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-dev-5174'))
  const pinned = join(m.appData, 'builddog-dev-5174')
  const notes = settleDataFoldersAtStart(m.app, { platform: 'darwin', home: m.home, pinnedUserData: pinned, ...quiet })
  assert.equal(notes[0]?.move.outcome, 'moved', "the profile's logs folder is made only after the move")
  assert.ok(existsSync(join(pinned, 'state.json')))
  assert.ok(lstatSync(join(m.appData, 'sprintengine-dev-5174')).isSymbolicLink())
  assert.equal(m.paths.userData, pinned)
  assert.equal(m.paths.logs, join(pinned, 'logs'))

  const other = machine()
  const own = join(other.root, 'my-profile')
  const kept = settleDataFoldersAtStart(other.app, {
    platform: 'darwin',
    home: other.home,
    pinnedUserData: own,
    ...quiet,
  })
  assert.deepEqual(
    kept.map((note) => note.what),
    ['the home folder'],
  )
  assert.equal(other.paths.userData, own)
  assert.equal(other.paths.logs, join(own, 'logs'))
})

test('a development profile that cannot move keeps the old one, logs and all', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-dev-5175'))
  const pinned = join(m.appData, 'builddog-dev-5175')
  settleDataFoldersAtStart(m.app, {
    platform: 'darwin',
    home: m.home,
    pinnedUserData: pinned,
    userDataInUse: () => true,
    homeInUse: () => false,
  })
  assert.equal(m.paths.userData, join(m.appData, 'sprintengine-dev-5175'))
  assert.equal(m.paths.logs, join(m.appData, 'sprintengine-dev-5175', 'logs'))
})

test("on Windows the managed Node's folder moves too", () => {
  const m = machine()
  fill(join(m.localAppData, 'SprintEngine', 'runtime-bin'), 'node.cmd')
  settleDataFoldersAtStart(m.app, { platform: 'win32', home: m.home, localAppData: m.localAppData, ...quiet })
  assert.equal(windowsLocalDir(m.localAppData), join(m.localAppData, 'BuildDog'))
  assert.ok(existsSync(join(m.localAppData, 'BuildDog', 'runtime-bin', 'node.cmd')))
})
