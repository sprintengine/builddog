// The move of the app's folders on a WSL distribution or an SSH machine from
// the names that they had before the rename, run for real under each shell
// that a remote may have, against a temporary home. Before this move existed,
// a distribution set up before the rename looked like one that the app had
// never been set up on: its Node had to be downloaded again, and its server's
// data was not found.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { REMOTE_DATA_REL, RENAMED_ENTRY_SUFFIX, renamedFolderMoveLines } from './remote-install'

const SHELLS: Array<[string, string[]]> = (
  [
    ['dash', ['dash']],
    ['bash', ['bash']],
    ['zsh as sh', ['zsh', '--emulate', 'sh']],
    ['sh', ['sh']],
  ] as Array<[string, string[]]>
).filter(([, argv]) => spawnSync(argv[0]!, [...argv.slice(1), '-c', 'true']).status === 0)
const HAS_SHELLCHECK = spawnSync('shellcheck', ['--version']).status === 0

let temp = ''
beforeAll(() => {
  temp = mkdtempSync(join(tmpdir(), 'bd-renamed-folders-'))
})
afterAll(() => rmSync(temp, { recursive: true, force: true }))

const OLD_DATA = '.local/share/sprintengine-studio'
const OLD_STATE = '.local/state/sprintengine-studio'
const NEW_STATE = '.local/state/builddog'

function put(home: string, path: string, text = path): void {
  mkdirSync(dirname(join(home, path)), { recursive: true })
  writeFileSync(join(home, path), text)
}

function read(home: string, path: string): string | null {
  return existsSync(join(home, path)) ? readFileSync(join(home, path), 'utf8') : null
}

function isLink(home: string, path: string): boolean {
  try {
    return lstatSync(join(home, path)).isSymbolicLink()
  } catch {
    return false
  }
}

for (const [shell, argv] of SHELLS) {
  const run = (home: string) => {
    const script = ['set -u', ...renamedFolderMoveLines(), 'echo done'].join('\n')
    const result = spawnSync(argv[0]!, [...argv.slice(1), '-s'], {
      input: script,
      cwd: home,
      env: { PATH: process.env.PATH, HOME: home },
      encoding: 'utf8',
    })
    assert.equal(result.status, 0, `${shell}: ${result.stderr}`)
    assert.equal(result.stdout, 'done\n', `${shell} printed nothing of its own`)
    assert.equal(result.stderr, '', `${shell} said nothing on stderr`)
  }
  const freshHome = (name: string) => {
    const home = join(temp, `${shell.replace(/\W+/gu, '-')}-${name}`)
    mkdirSync(home, { recursive: true })
    return home
  }

  test(`${shell}: folders from before the rename take the new names, with a link at each old path`, () => {
    const home = freshHome('moved')
    put(home, `${OLD_DATA}/runtime/node-v24/.ready`, 'digest')
    put(home, `${OLD_DATA}/data-default/studio.sqlite`, 'chats')
    put(home, `${OLD_STATE}/logs/server.log`, 'log')
    put(home, '.sprintengine/workspaces/app/store.json', 'store')

    run(home)

    assert.equal(read(home, `${REMOTE_DATA_REL}/runtime/node-v24/.ready`), 'digest')
    assert.equal(read(home, `${REMOTE_DATA_REL}/data-default/studio.sqlite`), 'chats')
    assert.equal(read(home, `${NEW_STATE}/logs/server.log`), 'log')
    assert.equal(read(home, '.builddog/workspaces/app/store.json'), 'store')
    for (const [old, now] of [
      [OLD_DATA, 'builddog'],
      [OLD_STATE, 'builddog'],
      ['.sprintengine', '.builddog'],
    ]) {
      assert.ok(isLink(home, old!), `${old} is a link now`)
      assert.equal(readlinkSync(join(home, old!)), now, `${old} leads to its new name, relatively`)
    }
    assert.equal(read(home, `${OLD_DATA}/data-default/studio.sqlite`), 'chats', 'the old path still reaches it')

    // A second start finds everything moved, and changes nothing.
    const before = readdirSync(join(home, REMOTE_DATA_REL)).sort()
    run(home)
    assert.deepEqual(readdirSync(join(home, REMOTE_DATA_REL)).sort(), before)
  })

  test(`${shell}: a data root that a build made beside the old one is joined into it, and nothing is lost`, () => {
    const home = freshHome('joined')
    put(home, `${OLD_DATA}/runtime/node-v24/.ready`, 'digest')
    put(home, `${OLD_DATA}/data-default/studio.sqlite`, 'old chats')
    // What a build that did not find the old folder made: a stage, a lock, a fresh server's data.
    put(home, `${REMOTE_DATA_REL}/.stage/s1/x`, 'staged')
    put(home, `${REMOTE_DATA_REL}/data-default/studio.sqlite`, 'new chats')

    run(home)

    assert.ok(!isLink(home, REMOTE_DATA_REL), 'the new path is the real folder')
    assert.equal(read(home, `${REMOTE_DATA_REL}/runtime/node-v24/.ready`), 'digest', 'the installed Node is found')
    assert.equal(
      read(home, `${REMOTE_DATA_REL}/data-default/studio.sqlite`),
      'old chats',
      'the old data is the one used',
    )
    assert.equal(
      read(home, `${REMOTE_DATA_REL}/data-default${RENAMED_ENTRY_SUFFIX}/studio.sqlite`),
      'new chats',
      'the new data is kept beside it',
    )
    assert.equal(read(home, `${REMOTE_DATA_REL}/.stage/s1/x`), 'staged')
    assert.ok(isLink(home, OLD_DATA))
  })

  test(`${shell}: with both home folders there, the new one is in use and neither is touched`, () => {
    const home = freshHome('both-homes')
    put(home, '.sprintengine/old.json', 'old')
    put(home, '.builddog/new.json', 'new')

    run(home)

    assert.ok(!isLink(home, '.sprintengine'))
    assert.equal(read(home, '.sprintengine/old.json'), 'old')
    assert.deepEqual(readdirSync(join(home, '.builddog')), ['new.json'])
  })

  test(`${shell}: a machine with nothing from before the rename is left as it is`, () => {
    const home = freshHome('fresh')
    run(home)
    assert.deepEqual(readdirSync(home), [])
  })
}

test.skipIf(!HAS_SHELLCHECK)('the move passes shellcheck as POSIX sh', () => {
  const text = ['#!/bin/sh', 'set -u', ...renamedFolderMoveLines()].join('\n')
  const result = spawnSync('shellcheck', ['-s', 'sh', '-e', 'SC2016', '-'], { input: text, encoding: 'utf8' })
  assert.equal(result.status, 0, result.stdout)
})
