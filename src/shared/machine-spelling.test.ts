import assert from 'node:assert/strict'
import { test } from 'vitest'

import { wslRouteOfMachine } from './environment-clients'
import { machinePanePathsIn, machinePanePathsOut, machinePathsIn, machinePathsOut } from './machine-path-edge'
import { machineRouteOfPath, machineSpellingOf, paneSpellingOf } from './machine-spelling'

// How this computer spells another machine's paths, and that machine its own:
// an SSH machine's `ssh://<id>/…`, a WSL
// distribution's share and the Windows drives it mounts.

test("a WSL distribution's share and drives go there as its own paths, and come back as Windows opens them", () => {
  const wsl = machineSpellingOf('wsl:Ubuntu')!
  assert.equal(wsl.toMachine('\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo'), '/home/dev/repo')
  assert.equal(
    wsl.toMachine('\\\\wsl$\\ubuntu\\home\\dev\\my repo'),
    '/home/dev/my repo',
    'the share either way, any case',
  )
  assert.equal(wsl.toMachine('//wsl.localhost/Ubuntu/srv'), '/srv', 'forward slashes, as Git for Windows prints')
  assert.equal(wsl.toMachine('C:\\Users\\dev\\My Project'), '/mnt/c/Users/dev/My Project')
  assert.equal(wsl.toMachine('\\\\wsl.localhost\\Debian\\home'), null, "another distribution's is not its own")
  assert.equal(wsl.toMachine('\\\\fileserver\\share'), null)
  assert.equal(wsl.toMachine('/home/dev'), null)
  assert.equal(wsl.fromMachine('/home/dev/repo'), '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo')
  assert.equal(wsl.fromMachine('/mnt/d/work'), 'D:\\work')
  assert.equal(wsl.guesses, true)

  // Its own drive mount root, as its Studio says it.
  const rooted = machineSpellingOf('wsl:Ubuntu', () => '/win/')!
  assert.equal(rooted.toMachine('C:\\code'), '/win/c/code')
  assert.equal(rooted.fromMachine('/win/c/code'), 'C:\\code')
  // A distribution that mounts no drives: a drive path is not one of its paths.
  assert.equal(machineSpellingOf('wsl:Ubuntu', () => null)!.toMachine('C:\\code'), null)
})

test("a person's words go to a WSL distribution as written; an SSH machine's paths are respelled anywhere", () => {
  const wsl = machineSpellingOf('wsl:Ubuntu')!
  const sent = machinePathsIn(wsl, {
    key: { workspaceRoot: 'C:\\code\\repo' },
    text: 'C:\\code\\repo',
    mentions: [{ path: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\a.ts', name: 'C:\\x' }],
  })
  assert.deepEqual(sent, {
    key: { workspaceRoot: '/mnt/c/code/repo' },
    text: 'C:\\code\\repo',
    mentions: [{ path: '/home/dev/a.ts', name: 'C:\\x' }],
  })
  const ssh = machineSpellingOf('ssh:box-1')!
  assert.deepEqual(machinePathsIn(ssh, { text: 'ssh://box-1/home/dev' }), { text: '/home/dev' })
  assert.deepEqual(machinePathsOut(wsl, { workspaceRoot: '/home/dev', note: '/home/dev' }), {
    workspaceRoot: '\\\\wsl.localhost\\Ubuntu\\home\\dev',
    note: '/home/dev',
  })
  assert.deepEqual(machinePanePathsIn(wsl, { path: 'C:\\a b\\c.ts', content: 'C:\\a b' }), {
    path: '/mnt/c/a b/c.ts',
    content: 'C:\\a b',
  })
})

test('the machine a path is on: an SSH machine, a WSL share; a drive is this computer', () => {
  assert.equal(machineRouteOfPath('ssh://box-1/home/dev'), 'ssh:box-1')
  assert.equal(machineRouteOfPath('ssh://'), undefined)
  assert.equal(machineRouteOfPath('\\\\wsl$\\Ubuntu\\home'), 'wsl:Ubuntu')
  assert.equal(machineRouteOfPath('C:\\code'), null)
  assert.equal(machineRouteOfPath('/Users/dev'), null)
  assert.equal(machineSpellingOf('local'), null)
  assert.equal(machineSpellingOf('tailnet:pair-1'), null)
})

test('what is set to run in a distribution runs there: its host, else on Windows its folder', () => {
  assert.equal(wslRouteOfMachine({ hostId: 'wsl:Ubuntu', folderPath: 'C:\\code' }, 'win32'), 'wsl:Ubuntu')
  assert.equal(wslRouteOfMachine({ folderPath: '\\\\wsl.localhost\\Ubuntu\\home\\dev' }, 'win32'), 'wsl:Ubuntu')
  // A folder in a distribution picked to run on This PC.
  assert.equal(wslRouteOfMachine({ hostId: 'local', folderPath: '\\\\wsl.localhost\\Ubuntu\\x' }, 'win32'), null)
  // Off Windows a `wsl:` id names nothing.
  assert.equal(wslRouteOfMachine({ hostId: 'wsl:Ubuntu', folderPath: '/Users/dev' }, 'darwin'), null)
  assert.equal(wslRouteOfMachine({ folderPath: 'C:\\code' }, 'win32'), null)
})

test("a paired desktop's paths are spelled for the panes beside its chats, and never for the chat itself", () => {
  assert.equal(
    machineSpellingOf('tailnet:tnc_abc'),
    null,
    'a chat of a paired desktop names its paths as that desktop does',
  )
  const paired = paneSpellingOf('tailnet:tnc_abc')!
  assert.equal(paired.route, 'tailnet:tnc_abc')
  assert.equal(paired.toMachine('paired://tnc_abc/Users/dev/repo'), '/Users/dev/repo')
  assert.equal(paired.toMachine('paired://tnc_other/Users/dev/repo'), null, "another pairing's is not its own")
  assert.equal(paired.toMachine('/Users/dev/repo'), null)
  assert.equal(machineRouteOfPath('paired://tnc_abc/Users/dev'), 'tailnet:tnc_abc')
  assert.equal(machineRouteOfPath('paired://bad id/Users'), undefined)

  // A server that the desktop carries this window to is another machine, named after both.
  const carried = paneSpellingOf('relay:tnc_abc.env-1')!
  assert.equal(carried.fromMachine('/home/dev/repo'), 'paired://tnc_abc.env-1/home/dev/repo')
  assert.equal(carried.toMachine('paired://tnc_abc.env-1/home/dev/repo'), '/home/dev/repo')
  assert.equal(carried.toMachine('paired://tnc_abc/home/dev/repo'), null, "the desktop's own path is not that server's")
  assert.equal(paired.toMachine('paired://tnc_abc.env-1/home/dev/repo'), null)
  assert.equal(machineRouteOfPath('paired://tnc_abc.env-1/home/dev'), 'relay:tnc_abc.env-1')
  assert.equal(machineRouteOfPath('paired://tnc_abc./home/dev'), undefined)

  // A Windows desktop's answers are respelled as well as a Unix one's.
  const answer = machinePanePathsOut(paired, {
    entries: [{ name: 'a.ts', path: 'C:\\code\\repo\\a.ts' }],
    repoRoot: '/Users/dev/repo',
    files: { 'C:\\code\\repo\\a.ts': { path: 'C:\\code\\repo\\a.ts' } },
    text: 'C:\\code\\repo is where it is',
  })
  assert.deepEqual(answer, {
    entries: [{ name: 'a.ts', path: 'paired://tnc_abc/C:/code/repo/a.ts' }],
    repoRoot: 'paired://tnc_abc/Users/dev/repo',
    files: { 'paired://tnc_abc/C:/code/repo/a.ts': { path: 'paired://tnc_abc/C:/code/repo/a.ts' } },
    text: 'C:\\code\\repo is where it is',
  })
  assert.deepEqual(
    machinePanePathsIn(paired, { path: 'paired://tnc_abc/C:/code/repo/a.ts', text: 'paired://tnc_abc/x' }),
    {
      path: 'C:\\code\\repo\\a.ts',
      text: 'paired://tnc_abc/x',
    },
  )
})
