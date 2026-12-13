import assert from 'node:assert/strict'
import { test } from 'vitest'

import { resolveWindowsCommand, resolveWindowsProgramOnPath } from './command-on-path'

const present =
  (...paths: string[]) =>
  async (path: string): Promise<boolean> =>
    paths.includes(path)

test('a Windows program is found in the first absolute PATH folder that has it', async () => {
  const resolved = await resolveWindowsProgramOnPath('gh', {
    pathValue: 'C:\\Windows\\system32;C:\\Program Files\\GitHub CLI;C:\\tools',
    exists: present('C:\\Program Files\\GitHub CLI\\gh.exe', 'C:\\tools\\gh.exe'),
  })
  assert.equal(resolved, 'C:\\Program Files\\GitHub CLI\\gh.exe')
})

test('an empty or relative PATH entry is skipped, because it means the working directory', async () => {
  const resolved = await resolveWindowsProgramOnPath('gh', {
    pathValue: ';.;bin;C:drive-relative;C:\\Program Files\\GitHub CLI',
    exists: async (path) => path.endsWith('gh.exe'),
  })
  assert.equal(resolved, 'C:\\Program Files\\GitHub CLI\\gh.exe')
})

test('a quoted PATH entry is read without its quotes', async () => {
  const resolved = await resolveWindowsProgramOnPath('gh', {
    pathValue: '"C:\\Program Files\\GitHub CLI"',
    exists: present('C:\\Program Files\\GitHub CLI\\gh.exe'),
  })
  assert.equal(resolved, 'C:\\Program Files\\GitHub CLI\\gh.exe')
})

test('a .cmd or .bat shim is not taken, since it would run through cmd.exe', async () => {
  const resolved = await resolveWindowsProgramOnPath('gh', {
    pathValue: 'C:\\shims',
    exists: present('C:\\shims\\gh.cmd', 'C:\\shims\\gh.bat'),
  })
  assert.equal(resolved, null)
})

const npm = 'C:\\Users\\dev\\AppData\\Roaming\\npm'
const PATHEXT = '.COM;.EXE;.BAT;.CMD;.VBS;.JS'

test('a CLI installed as three launchers is found as the one Windows can start', async () => {
  const isFile = present(`${npm}\\claude`, `${npm}\\claude.cmd`, `${npm}\\claude.ps1`, `${npm}\\claude.js`)
  const env = { Path: `C:\\Windows;${npm}`, PATHEXT }
  for (const name of ['claude', 'claude.cmd', `${npm}\\claude`, `${npm}\\claude.ps1`, `${npm}\\claude.cmd`]) {
    assert.equal(await resolveWindowsCommand(name, env, isFile), `${npm}\\claude.cmd`, name)
  }
})

test('the first PATH folder wins, and within one the order PATHEXT gives', async () => {
  const isFile = present('C:\\a\\claude.cmd', 'C:\\b\\claude.exe', 'C:\\b\\claude.cmd')
  assert.equal(await resolveWindowsCommand('claude', { PATH: 'C:\\a;C:\\b', PATHEXT }, isFile), 'C:\\a\\claude.cmd')
  assert.equal(await resolveWindowsCommand('claude', { PATH: 'C:\\b;C:\\a', PATHEXT }, isFile), 'C:\\b\\claude.exe')
  assert.equal(
    await resolveWindowsCommand('claude', { PATH: 'C:\\b', PATHEXT: '.CMD;.EXE' }, isFile),
    'C:\\b\\claude.cmd',
  )
  assert.equal(await resolveWindowsCommand('claude', { PATH: 'C:\\b' }, isFile), 'C:\\b\\claude.exe', 'no PATHEXT')
})

test('a PowerShell script is found only when no PATH folder has anything else', async () => {
  const env = { PATH: 'C:\\a;C:\\b', PATHEXT }
  assert.equal(await resolveWindowsCommand('agent', env, present('C:\\a\\agent.ps1')), 'C:\\a\\agent.ps1')
  assert.equal(
    await resolveWindowsCommand('agent', env, present('C:\\a\\agent.ps1', 'C:\\b\\agent.exe')),
    'C:\\b\\agent.exe',
  )
})

test('a command is never found in the working directory, and nothing is null', async () => {
  const anywhere = async () => true
  assert.equal(await resolveWindowsCommand('claude', { PATH: ';.;bin', PATHEXT }, anywhere), null)
  assert.equal(await resolveWindowsCommand('  ', { PATH: 'C:\\a', PATHEXT }, anywhere), null)
  assert.equal(await resolveWindowsCommand('claude', { PATH: npm, PATHEXT }, present()), null)
})
