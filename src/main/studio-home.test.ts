import assert from 'node:assert/strict'
import { existsSync, lstatSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import {
  distributionHomeDirName,
  forgetStudioHomes,
  noteDistributionHomeDirName,
  removeDanglingLegacyHomeLink,
  settleStudioHome,
  studioHomeDir,
} from './studio-home'

const home = (): string => mkdtempSync(join(tmpdir(), 'studio-home-'))

afterEach(() => forgetStudioHomes())

test('the new folder when it is there, else the old one, else the new one', () => {
  const fresh = home()
  assert.equal(studioHomeDir(fresh), join(fresh, '.builddog'))
  mkdirSync(join(fresh, '.sprintengine'))
  assert.equal(studioHomeDir(fresh), join(fresh, '.sprintengine'), 'a fresh answer was not remembered')

  const both = home()
  mkdirSync(join(both, '.sprintengine'))
  mkdirSync(join(both, '.builddog'))
  assert.equal(studioHomeDir(both), join(both, '.builddog'))
})

test("main's answer at start holds for the run", () => {
  const dir = home()
  mkdirSync(join(dir, '.builddog'))
  settleStudioHome(dir, join(dir, '.sprintengine'))
  assert.equal(studioHomeDir(dir), join(dir, '.sprintengine'), 'a move that failed keeps the run on the old folder')
})

test('the link left at the old name goes once the folder it led to is gone, and only then', () => {
  if (process.platform === 'win32') return
  const dir = home()
  mkdirSync(join(dir, '.builddog'))
  symlinkSync('.builddog', join(dir, '.sprintengine'))
  assert.equal(removeDanglingLegacyHomeLink(dir), false, 'it still leads somewhere')
  rmSync(join(dir, '.builddog'), { recursive: true })
  assert.equal(removeDanglingLegacyHomeLink(dir), true)
  assert.equal(existsSync(join(dir, '.sprintengine')), false)

  const own = home()
  mkdirSync(join(own, '.sprintengine'))
  assert.equal(removeDanglingLegacyHomeLink(own), false, 'a real folder is never removed')
  assert.ok(lstatSync(join(own, '.sprintengine')).isDirectory())

  const elsewhere = home()
  symlinkSync(join(elsewhere, 'gone'), join(elsewhere, '.sprintengine'))
  assert.equal(removeDanglingLegacyHomeLink(elsewhere), false, "a link of the person's own is left alone")
})

test("a distribution's home is answered from what its server said, never by a look across the share", () => {
  const home = '\\\\wsl.localhost\\Debian\\home\\dev'
  // Nothing is on disk at this path on any machine that runs the suite, so an
  // answer that looked would be the new name.
  assert.equal(studioHomeDir(home), join(home, '.sprintengine'), 'the old name until the server says otherwise')
  noteDistributionHomeDirName('Debian', '.builddog')
  assert.equal(studioHomeDir(home), join(home, '.builddog'))
  assert.equal(distributionHomeDirName('debian'), '.builddog', 'a distribution is named in any case')
  noteDistributionHomeDirName('Debian', '../elsewhere')
  assert.equal(distributionHomeDirName('Debian'), '.builddog', 'only one of the two names is taken')
  assert.equal(distributionHomeDirName('Ubuntu'), '.sprintengine')
})
