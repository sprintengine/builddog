import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { forgetStudioHomes, windowsLocalDir } from '../studio-home'
import { dataFolderMoveLines, settleDataFoldersAtStart } from './data-folders-at-start'

// A machine in a scratch folder: the platform's application data folder and
// Windows' local one. Nothing here reads or moves a real folder.
function machine() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'data-folders-start-')))
  const appData = join(root, 'appData')
  const localAppData = join(root, 'localAppData')
  for (const dir of [appData, localAppData]) mkdirSync(dir, { recursive: true })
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
  return { root, appData, localAppData, paths, app: app as never }
}

function fill(dir: string, name = 'state.json'): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), '{}')
}

const quiet = { userDataInUse: () => false }

afterEach(() => forgetStudioHomes())

test('a fresh install starts on the new folders, and nothing is logged', () => {
  const m = machine()
  const notes = settleDataFoldersAtStart(m.app, { platform: 'darwin', ...quiet })
  assert.equal(m.paths.userData, join(m.appData, 'BuildDog'))
  assert.deepEqual(
    notes.map((note) => note.move.outcome),
    ['fresh'],
  )
  assert.deepEqual(dataFolderMoveLines(notes), [])
})

test('an install from before the rename moves its folder and leaves a link at the old path', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-studio'), 'Preferences')

  const notes = settleDataFoldersAtStart(m.app, { platform: 'linux', ...quiet })
  assert.equal(m.paths.userData, join(m.appData, 'builddog'), 'Linux keeps a lower-case name')
  assert.ok(existsSync(join(m.appData, 'builddog', 'Preferences')))
  assert.ok(lstatSync(join(m.appData, 'sprintengine-studio')).isSymbolicLink())

  const lines = dataFolderMoveLines(notes)
  assert.equal(lines.length, 1)
  assert.ok(lines.every((line) => !line.warning && /Moved/u.test(line.text)))
})

test('a second start finds everything moved and logs nothing', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-studio'))
  settleDataFoldersAtStart(m.app, { platform: 'darwin', ...quiet })
  forgetStudioHomes()
  const again = settleDataFoldersAtStart(m.app, { platform: 'darwin', ...quiet })
  assert.deepEqual(
    again.map((note) => note.move.outcome),
    ['already-moved'],
  )
  assert.equal(m.paths.userData, join(m.appData, 'BuildDog'))
  assert.deepEqual(dataFolderMoveLines(again), [])
})

test('with both data folders present the new one is used, the old one is kept, and that is logged', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-studio'))
  fill(join(m.appData, 'BuildDog'))
  const notes = settleDataFoldersAtStart(m.app, { platform: 'darwin', ...quiet })
  assert.equal(m.paths.userData, join(m.appData, 'BuildDog'))
  assert.ok(lstatSync(join(m.appData, 'sprintengine-studio')).isDirectory())
  assert.equal(notes[0]?.move.outcome, 'both')
  const lines = dataFolderMoveLines(notes)
  assert.equal(lines.length, 1)
  assert.equal(lines[0]?.warning, true)
})

test('a folder a running BuildDog has open keeps this run on the old one', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-studio'))
  const notes = settleDataFoldersAtStart(m.app, {
    platform: 'darwin',
    userDataInUse: (dir) => {
      assert.equal(dir, join(m.appData, 'sprintengine-studio'), 'the old folder is the one asked about')
      return true
    },
  })
  assert.deepEqual(
    notes.map((note) => note.move.outcome),
    ['in-use'],
  )
  assert.equal(m.paths.userData, join(m.appData, 'sprintengine-studio'))
  assert.ok(dataFolderMoveLines(notes).every((line) => line.warning))
})

test('a pinned development profile moves from its old name; another pinned folder is left alone', () => {
  const m = machine()
  fill(join(m.appData, 'sprintengine-dev-5174'))
  const pinned = join(m.appData, 'builddog-dev-5174')
  const notes = settleDataFoldersAtStart(m.app, { platform: 'darwin', pinnedUserData: pinned, ...quiet })
  assert.equal(notes[0]?.move.outcome, 'moved', "the profile's logs folder is made only after the move")
  assert.ok(existsSync(join(pinned, 'state.json')))
  assert.ok(lstatSync(join(m.appData, 'sprintengine-dev-5174')).isSymbolicLink())
  assert.equal(m.paths.userData, pinned)
  assert.equal(m.paths.logs, join(pinned, 'logs'))

  const other = machine()
  const own = join(other.root, 'my-profile')
  const kept = settleDataFoldersAtStart(other.app, {
    platform: 'darwin',
    pinnedUserData: own,
    ...quiet,
  })
  assert.deepEqual(
    kept.map((note) => note.what),
    [],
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
    pinnedUserData: pinned,
    userDataInUse: () => true,
  })
  assert.equal(m.paths.userData, join(m.appData, 'sprintengine-dev-5175'))
  assert.equal(m.paths.logs, join(m.appData, 'sprintengine-dev-5175', 'logs'))
})

test("on Windows the managed Node's folder moves too", () => {
  const m = machine()
  fill(join(m.localAppData, 'SprintEngine', 'runtime-bin'), 'node.cmd')
  settleDataFoldersAtStart(m.app, { platform: 'win32', localAppData: m.localAppData, ...quiet })
  assert.equal(windowsLocalDir(m.localAppData), join(m.localAppData, 'BuildDog'))
  assert.ok(existsSync(join(m.localAppData, 'BuildDog', 'runtime-bin', 'node.cmd')))
})
