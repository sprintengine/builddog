import assert from 'node:assert/strict'
import { test } from 'vitest'

import { slowFolderHint } from './NewAgentPanel'
import { defaultNewChatHostId, hostRefusesFolder } from './newChatMachines'

const UNC = '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'

const ON_WINDOWS = {
  message:
    'This project is on the Windows file system. Open projects on the WSL file system for faster file operations.',
  fasterHost: 'local',
  fasterLabel: 'Run on This PC',
}

test('a WSL chat on a Windows drive is warned, and offered This PC', () => {
  assert.deepEqual(slowFolderHint('wsl:Ubuntu', 'C:\\Users\\dev\\repo'), ON_WINDOWS)
  assert.deepEqual(slowFolderHint('wsl:Debian', 'd:/work/repo'), ON_WINDOWS, 'any drive, any distribution')
  assert.equal(slowFolderHint('wsl:Ubuntu', UNC), null, 'its own disk is the fast one')
  assert.equal(slowFolderHint('local', 'C:\\Users\\dev\\repo'), null)
  assert.equal(slowFolderHint('wsl:Ubuntu', null), null)
})

test('This PC in a folder inside a distribution is warned, and offered that distribution', () => {
  const inUbuntu = {
    message: 'This project is on the WSL file system. Run it in WSL for faster file operations.',
    fasterHost: 'wsl:Ubuntu',
    fasterLabel: 'Run in WSL: Ubuntu',
  }
  assert.deepEqual(slowFolderHint('local', UNC), inUbuntu)
  assert.deepEqual(slowFolderHint('local', '\\\\wsl$\\Ubuntu\\home\\dev\\repo'), inUbuntu, 'either share spelling')
  assert.deepEqual(slowFolderHint('local', '//wsl.localhost/Ubuntu-24.04/home/dev/repo'), {
    ...inUbuntu,
    fasterHost: 'wsl:Ubuntu-24.04',
    fasterLabel: 'Run in WSL: Ubuntu-24.04',
  })
})

test('the machine chosen in the door wins over the folder, on either side (owner ruling 2026-10-03)', () => {
  assert.equal(defaultNewChatHostId(UNC, null), 'wsl:Ubuntu', 'nothing chosen: the folder decides')
  assert.equal(defaultNewChatHostId(UNC, 'wsl:Debian'), 'wsl:Ubuntu', 'a pick from another folder does not carry over')
  assert.equal(defaultNewChatHostId(UNC, null, 'local'), 'local', 'This PC chosen for a folder inside Ubuntu')
  assert.equal(defaultNewChatHostId('C:\\Users\\dev\\repo', 'wsl:Ubuntu'), 'wsl:Ubuntu')
  assert.equal(defaultNewChatHostId('C:\\Users\\dev\\repo', null, 'wsl:Ubuntu'), 'wsl:Ubuntu')
  assert.equal(defaultNewChatHostId('C:\\Users\\dev\\repo', null), 'local')
  // Last opened on Ubuntu: it goes there again, over the machine picked for another folder.
  assert.equal(defaultNewChatHostId('C:\\Users\\dev\\repo', null, null, 'wsl:Ubuntu'), 'wsl:Ubuntu')
  assert.equal(defaultNewChatHostId('C:\\Users\\dev\\repo', 'wsl:Debian', null, 'wsl:Ubuntu'), 'wsl:Ubuntu')
  assert.equal(
    defaultNewChatHostId('C:\\Users\\dev\\repo', null, 'local', 'wsl:Ubuntu'),
    'local',
    'a choice still wins',
  )
})

test('only another distribution is refused a folder inside one', () => {
  assert.equal(hostRefusesFolder('local', UNC), null)
  assert.equal(hostRefusesFolder('wsl:Ubuntu', UNC), null)
  assert.equal(hostRefusesFolder('wsl:Ubuntu', 'C:\\Users\\dev\\repo'), null)
  assert.equal(hostRefusesFolder('wsl:Debian', UNC), 'WSL: Debian can’t open a folder inside Ubuntu.')
  assert.equal(hostRefusesFolder('wsl:Debian', null), null)
})
