import assert from 'node:assert/strict'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'vitest'

import { describeDataFolderMove, moveDataFolder } from './move-data-folder'

// Every case runs in a scratch folder of its own; none touches a real home.
function place(): { from: string; to: string } {
  const root = mkdtempSync(join(tmpdir(), 'data-folder-move-'))
  return { from: join(root, '.sprintengine'), to: join(root, '.builddog') }
}

function fill(dir: string, name = 'chats.json', body = '{"chats":1}'): void {
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, name), body)
}

const posix = process.platform !== 'win32'

test('a fresh install has neither folder: the new one is used, and nothing is made', () => {
  const { from, to } = place()
  const move = moveDataFolder({ from, to })
  assert.equal(move.outcome, 'fresh')
  assert.equal(move.folder, to)
  assert.equal(existsSync(from), false)
  assert.equal(existsSync(to), false)
  assert.equal(describeDataFolderMove(move, 'the home folder'), null, 'nothing worth a log line')
})

test('the old folder alone is moved to the new name, with a link left at the old path', () => {
  const { from, to } = place()
  fill(join(from, 'bin'), 'current', 'node=/usr/bin/node\n')
  const move = moveDataFolder({ from, to })
  assert.equal(move.outcome, 'moved')
  assert.equal(move.folder, to)
  assert.equal(move.linked, true)
  assert.equal(readFileSync(join(to, 'bin', 'current'), 'utf8'), 'node=/usr/bin/node\n')
  assert.equal(lstatSync(from).isSymbolicLink(), true)
  if (posix) assert.equal(readlinkSync(from), '.builddog', 'relative, so it survives the home being copied')
  assert.equal(
    readFileSync(join(from, 'bin', 'current'), 'utf8'),
    'node=/usr/bin/node\n',
    'an old path still leads there',
  )
  assert.match(describeDataFolderMove(move, 'the home folder') ?? '', /left a link at the old path/u)
})

test('a second run finds the folder moved and changes nothing', () => {
  const { from, to } = place()
  fill(from)
  assert.equal(moveDataFolder({ from, to }).outcome, 'moved')
  const again = moveDataFolder({ from, to, inUse: () => assert.fail('nothing to move, so nobody is asked') })
  assert.equal(again.outcome, 'already-moved')
  assert.equal(again.folder, to)
  assert.equal(again.linked, true)
  assert.equal(describeDataFolderMove(again, 'the home folder'), null)
})

test('when both folders exist, the new one is used and neither is merged or deleted', () => {
  const { from, to } = place()
  fill(from, 'old.json', 'old')
  fill(to, 'new.json', 'new')
  const move = moveDataFolder({ from, to })
  assert.equal(move.outcome, 'both')
  assert.equal(move.folder, to)
  assert.equal(readFileSync(join(from, 'old.json'), 'utf8'), 'old')
  assert.equal(existsSync(join(to, 'old.json')), false)
  assert.equal(lstatSync(from).isDirectory(), true, 'the old folder is still a folder of its own')
  assert.match(describeDataFolderMove(move, 'the home folder') ?? '', /Nothing was merged or deleted/u)
})

test('joining moves what the new folder has into the old one, then moves the old one whole and leaves a link', () => {
  const { from, to } = place()
  fill(join(from, 'bin'), 'current', 'node=/usr/bin/node\n')
  fill(join(from, 'chats', 'hello'), 'notes.md', 'hi')
  // Something outside the app made the new folder first, with a key in it.
  fill(join(to, 'keys'), 'extension.pem', 'key')
  const move = moveDataFolder({ from, to, join: true })
  assert.equal(move.outcome, 'joined')
  assert.equal(move.folder, to)
  assert.deepEqual(move.carried, ['keys'])
  assert.deepEqual(move.setAside, [])
  assert.equal(readFileSync(join(to, 'bin', 'current'), 'utf8'), 'node=/usr/bin/node\n')
  assert.equal(readFileSync(join(to, 'keys', 'extension.pem'), 'utf8'), 'key')
  assert.equal(lstatSync(from).isSymbolicLink(), true)
  assert.equal(readFileSync(join(from, 'chats', 'hello', 'notes.md'), 'utf8'), 'hi', 'an old path still leads there')
  assert.match(describeDataFolderMove(move, 'the home folder') ?? '', /Moved what was in the new one \(keys\)/u)
  assert.equal(moveDataFolder({ from, to, join: true }).outcome, 'already-moved', 'a second run changes nothing')
})

test("an entry that both folders have keeps the old folder's copy, and the new folder's copy is kept beside it", () => {
  const { from, to } = place()
  fill(join(from, 'keys'), 'old.pem', 'old')
  fill(from, 'chats.json', 'old chats')
  fill(join(to, 'keys'), 'new.pem', 'new')
  const move = moveDataFolder({ from, to, join: true })
  assert.equal(move.outcome, 'joined')
  assert.deepEqual(move.carried, [])
  assert.deepEqual(move.setAside, [{ name: 'keys', as: 'keys.from-builddog' }])
  assert.equal(readFileSync(join(to, 'keys', 'old.pem'), 'utf8'), 'old')
  assert.equal(readFileSync(join(to, 'keys.from-builddog', 'new.pem'), 'utf8'), 'new')
  assert.equal(readFileSync(join(to, 'chats.json'), 'utf8'), 'old chats')
  assert.equal(lstatSync(from).isSymbolicLink(), true)
  assert.match(describeDataFolderMove(move, 'the home folder') ?? '', /keys as keys\.from-builddog/u)
})

test('a join that cannot finish stops before the old folder moves, so every old path still leads somewhere', () => {
  const { from, to } = place()
  fill(join(from, 'chats', 'hello'), 'notes.md', 'hi')
  fill(join(to, 'keys'), 'a.pem', 'a')
  fill(join(to, 'logs'), 'b.log', 'b')
  let renames = 0
  const move = moveDataFolder({
    from,
    to,
    join: true,
    fs: {
      // The second entry cannot be moved: a file in it is open.
      renameSync: (source, target) => {
        renames += 1
        if (renames === 2) throw Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' })
        renameSync(source, target)
      },
    },
  })
  assert.equal(move.outcome, 'failed')
  assert.equal(move.folder, from)
  assert.equal(move.carried?.length, 1)
  assert.equal(lstatSync(from).isDirectory(), true, 'the old folder is still a folder of its own')
  assert.equal(readFileSync(join(from, 'chats', 'hello', 'notes.md'), 'utf8'), 'hi')
  assert.equal(lstatSync(to).isDirectory(), true)
  assert.match(describeDataFolderMove(move, 'the home folder') ?? '', /this run uses the old folder/u)

  // The next start finishes the join.
  const next = moveDataFolder({ from, to, join: true })
  assert.equal(next.outcome, 'joined')
  assert.equal(readFileSync(join(to, 'keys', 'a.pem'), 'utf8'), 'a')
  assert.equal(readFileSync(join(to, 'logs', 'b.log'), 'utf8'), 'b')
  assert.equal(readFileSync(join(to, 'chats', 'hello', 'notes.md'), 'utf8'), 'hi')
})

test('a join stops when the name that a copy would be kept under is taken too', () => {
  const { from, to } = place()
  fill(join(from, 'keys'))
  fill(join(from, 'keys.from-builddog'))
  fill(join(to, 'keys'), 'new.pem', 'new')
  const move = moveDataFolder({ from, to, join: true })
  assert.equal(move.outcome, 'failed')
  assert.equal(move.folder, from)
  assert.equal(readFileSync(join(to, 'keys', 'new.pem'), 'utf8'), 'new', 'nothing was renamed over anything')
})

test('an old folder that is a link to storage elsewhere is joined and moved as a link', () => {
  if (!posix) return
  const { from, to } = place()
  const storage = join(dirname(from), 'other-disk')
  fill(storage, 'chats.json', 'old chats')
  symlinkSync(storage, from)
  fill(join(to, 'keys'), 'new.pem', 'new')
  const move = moveDataFolder({ from, to, join: true })
  assert.equal(move.outcome, 'joined')
  assert.equal(lstatSync(to).isSymbolicLink(), true, "the person's link now has the new name")
  assert.equal(readFileSync(join(to, 'keys', 'new.pem'), 'utf8'), 'new')
  assert.equal(readFileSync(join(storage, 'chats.json'), 'utf8'), 'old chats')
  assert.equal(readFileSync(join(from, 'chats.json'), 'utf8'), 'old chats')
  // Without joining, such a link beside a new folder is a second copy, not a move already made.
  const other = place()
  const elsewhere = join(dirname(other.from), 'other-disk')
  fill(elsewhere)
  symlinkSync(elsewhere, other.from)
  fill(other.to)
  assert.equal(moveDataFolder({ from: other.from, to: other.to }).outcome, 'both')
})

test('joining waits for a start when no running BuildDog has the old folder open', () => {
  const { from, to } = place()
  fill(from)
  fill(to, 'keys.json')
  const move = moveDataFolder({ from, to, join: true, inUse: () => true })
  assert.equal(move.outcome, 'in-use')
  assert.equal(move.folder, from)
  assert.equal(existsSync(join(from, 'keys.json')), false)
})

test('two processes joining at once: the one that loses finds the folders joined and the link left', () => {
  const { from, to } = place()
  fill(from, 'a.json')
  fill(to, 'keys.json')
  let raced = false
  const move = moveDataFolder({
    from,
    to,
    join: true,
    fs: {
      renameSync: (source, target) => {
        if (!raced) {
          raced = true
          assert.equal(moveDataFolder({ from, to, join: true }).outcome, 'joined')
        }
        renameSync(source, target)
      },
    },
  })
  assert.equal(move.outcome, 'already-moved')
  assert.equal(move.folder, to)
  assert.equal(readFileSync(join(to, 'a.json'), 'utf8'), '{"chats":1}')
  assert.equal(readFileSync(join(to, 'keys.json'), 'utf8'), '{"chats":1}')
})

test('a move that fails keeps the old folder for this run, and the next start tries again', () => {
  const { from, to } = place()
  fill(from)
  const locked = Object.assign(new Error('EBUSY: resource busy or locked, rename'), { code: 'EBUSY' })
  const move = moveDataFolder({
    from,
    to,
    fs: {
      renameSync: () => {
        throw locked
      },
    },
  })
  assert.equal(move.outcome, 'failed')
  assert.equal(move.folder, from)
  assert.equal(move.error, locked.message)
  assert.equal(lstatSync(from).isDirectory(), true)
  assert.equal(existsSync(to), false)
  assert.match(describeDataFolderMove(move, 'the home folder') ?? '', /this run uses the old folder/u)
  assert.equal(moveDataFolder({ from, to }).outcome, 'moved', 'the next start moves it')
})

test('a folder a running BuildDog has open is left where it is for this run', () => {
  const { from, to } = place()
  fill(from)
  const move = moveDataFolder({ from, to, inUse: () => true })
  assert.equal(move.outcome, 'in-use')
  assert.equal(move.folder, from)
  assert.equal(existsSync(to), false)
})

test('an empty new folder, such as one Electron made at start, does not stop the move', () => {
  const { from, to } = place()
  fill(from)
  mkdirSync(to)
  const move = moveDataFolder({ from, to })
  assert.equal(move.outcome, 'moved')
  assert.equal(existsSync(join(to, 'chats.json')), true)
})

test('an empty old folder is not a second copy, so nothing is reported', () => {
  const { from, to } = place()
  mkdirSync(from)
  fill(to)
  const move = moveDataFolder({ from, to })
  assert.equal(move.outcome, 'already-moved')
  assert.equal(move.folder, to)
})

test('a link at the old path that leads to an empty new folder is never renamed onto itself', () => {
  if (!posix) return
  const { from, to } = place()
  mkdirSync(to)
  symlinkSync('.builddog', from)
  const move = moveDataFolder({ from, to, inUse: () => assert.fail('nothing to move, so nobody is asked') })
  assert.equal(move.outcome, 'already-moved')
  assert.equal(move.folder, to)
  assert.equal(lstatSync(to).isDirectory(), true, 'the new folder is still a folder')
  assert.equal(readlinkSync(from), '.builddog')

  // The same holds for a link that names the new folder by its full path.
  const other = place()
  mkdirSync(other.to)
  symlinkSync(other.to, other.from)
  assert.equal(moveDataFolder({ from: other.from, to: other.to }).outcome, 'already-moved')
  assert.equal(lstatSync(other.to).isDirectory(), true)
})

test('two processes starting at once: the one that loses the rename finds the folder moved', () => {
  const { from, to } = place()
  fill(from)
  const move = moveDataFolder({
    from,
    to,
    fs: {
      // The other process renames the folder and leaves its link first; this
      // one's rename then fails, as it would.
      renameSync: (source, target) => {
        assert.equal(moveDataFolder({ from, to }).outcome, 'moved')
        renameSync(source, target)
      },
    },
  })
  assert.equal(move.outcome, 'already-moved')
  assert.equal(move.folder, to)
  assert.equal(move.linked, true)
  assert.equal(existsSync(join(to, 'chats.json')), true)
})

test('on Windows the link is a directory junction to the absolute path', () => {
  const { from, to } = place()
  fill(from)
  const links: unknown[][] = []
  const move = moveDataFolder({
    from,
    to,
    platform: 'win32',
    fs: {
      symlinkSync: ((...args: unknown[]) => {
        links.push(args)
      }) as never,
    },
  })
  assert.equal(move.outcome, 'moved')
  assert.deepEqual(links, [[to, from, 'junction']])
})

test('a link that cannot be made does not undo the move, and says why', () => {
  const { from, to } = place()
  fill(from)
  const move = moveDataFolder({
    from,
    to,
    fs: {
      symlinkSync: () => {
        throw new Error('EPERM: operation not permitted, symlink')
      },
    },
  })
  assert.equal(move.outcome, 'moved')
  assert.equal(move.folder, to)
  assert.equal(move.linked, false)
  assert.match(describeDataFolderMove(move, 'the home folder') ?? '', /could not leave a link.*EPERM/u)
})
