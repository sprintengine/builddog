import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test, vi } from 'vitest'

import {
  commitGitChanges,
  fetchGitRemotes,
  pullGitBranchWithStash,
  pushGitBranch,
  type GitActionStop,
} from './git-branch-actions'
import { explainRemoteFailure } from './git-remote-failure'
import { copy } from '../shared/copy'

// Pushes, fetches and pulls against a remote beside the clone, with the real
// git: what a person's Stop ends, what a failure says, and where their
// uncommitted changes are after a pull that did not go through.

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', ...args], {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  })

afterEach(() => vi.unstubAllEnvs())

function clones() {
  const root = mkdtempSync(join(tmpdir(), 'builddog-git-remote-'))
  const remote = join(root, 'remote.git')
  git(root, 'init', '-q', '--bare', '--initial-branch=main', remote)
  const open = (name: string) => {
    const at = join(root, name)
    git(root, 'clone', '-q', remote, at)
    git(at, 'config', 'user.name', 'Dev')
    git(at, 'config', 'user.email', 'dev@example.com')
    return at
  }
  const theirs = open('theirs')
  commit(theirs, 'file.txt', 'base\n')
  git(theirs, 'push', '-q', '-u', 'origin', 'HEAD:main')
  return { theirs, ours: open('ours') }
}

function commit(at: string, file: string, content: string): void {
  writeFileSync(join(at, file), content)
  git(at, 'add', file)
  git(at, 'commit', '-q', '-m', `write ${file}`)
}

function hook(at: string, name: string, script: string): void {
  mkdirSync(join(at, '.git', 'hooks'), { recursive: true })
  const file = join(at, '.git', 'hooks', name)
  writeFileSync(file, `#!/bin/sh\n${script}\n`)
  chmodSync(file, 0o755)
}

function stopper() {
  const controller = new AbortController()
  const stop: GitActionStop = { signal: controller.signal, writingFiles: false }
  return { stop, abort: () => controller.abort() }
}

const until = async (ready: () => boolean) => {
  for (let tries = 0; tries < 200 && !ready(); tries += 1) await new Promise((resolve) => setTimeout(resolve, 20))
  assert.ok(ready())
}

test.skipIf(process.platform === 'win32')('a push that hangs is stopped, with what it started', async () => {
  const { ours } = clones()
  commit(ours, 'mine.txt', 'mine\n')
  const started = join(ours, '..', 'hook-pid')
  hook(ours, 'pre-push', `echo $$ > '${started}'\nsleep 60 & wait`)
  const { stop, abort } = stopper()
  const pushing = pushGitBranch(ours, stop)
  await until(() => existsSync(started) && readFileSync(started, 'utf8').trim() !== '')
  const abortedAt = Date.now()
  abort()
  const result = await pushing
  assert.equal(result.stopped, true)
  assert.equal(result.message, copy.main.gitBranchActions.pushStopped)
  // The hook's sleep holds git's output open: the answer comes at once only
  // when it has ended too.
  assert.ok(Date.now() - abortedAt < 10_000)
})

test('a stopped pull has touched nothing, and one that is changing files can no longer be stopped', async () => {
  const { ours, theirs } = clones()
  commit(theirs, 'theirs.txt', 'theirs\n')
  git(theirs, 'push', '-q')
  writeFileSync(join(ours, 'file.txt'), 'unsaved work\n')
  const stopped = stopper()
  stopped.abort()
  const result = await pullGitBranchWithStash(ours, stopped.stop)
  assert.equal(result.stopped, true)
  assert.equal(readFileSync(join(ours, 'file.txt'), 'utf8'), 'unsaved work\n')
  assert.equal(git(ours, 'stash', 'list'), '')

  const { stop } = stopper()
  const pulled = await pullGitBranchWithStash(ours, stop)
  assert.equal(pulled.ok, true, pulled.message ?? '')
  assert.equal(stop.writingFiles, true)
  assert.equal(readFileSync(join(ours, 'file.txt'), 'utf8'), 'unsaved work\n')
  assert.ok(existsSync(join(ours, 'theirs.txt')))
})

test('a pull that cannot reach the remote leaves uncommitted changes where they are', async () => {
  const { ours } = clones()
  writeFileSync(join(ours, 'file.txt'), 'unsaved work\n')
  git(ours, 'remote', 'set-url', 'origin', join(ours, '..', 'gone.git'))
  const result = await pullGitBranchWithStash(ours)
  assert.equal(result.ok, false)
  assert.ok(result.message?.startsWith(copy.main.gitRemoteFailure.noRemote), result.message ?? '')
  assert.equal(readFileSync(join(ours, 'file.txt'), 'utf8'), 'unsaved work\n')
  assert.equal(git(ours, 'stash', 'list'), '')
})

test('a merge that a pull cannot make puts uncommitted changes back', async () => {
  const { ours, theirs } = clones()
  commit(theirs, 'theirs.txt', 'theirs\n')
  git(theirs, 'push', '-q')
  commit(ours, 'mine.txt', 'mine\n')
  hook(ours, 'pre-merge-commit', 'echo not on a Friday >&2; exit 1')
  writeFileSync(join(ours, 'file.txt'), 'unsaved work\n')
  writeFileSync(join(ours, 'new.txt'), 'new\n')
  const result = await pullGitBranchWithStash(ours)
  assert.equal(result.ok, false)
  assert.match(result.message ?? '', /not on a Friday/)
  assert.equal(readFileSync(join(ours, 'file.txt'), 'utf8'), 'unsaved work\n')
  assert.ok(existsSync(join(ours, 'new.txt')))
  assert.equal(git(ours, 'stash', 'list'), '')
})

test.skipIf(process.platform === 'win32')(
  'pulls that overlap in two worktrees each put back the changes of their own worktree',
  async () => {
    const { ours, theirs } = clones()
    git(theirs, 'push', '-q', 'origin', 'HEAD:other')
    git(ours, 'fetch', '-q')
    const second = join(ours, '..', 'second')
    git(ours, 'worktree', 'add', '-q', '-b', 'other', second, 'origin/other')
    commit(theirs, 'theirs.txt', 'theirs\n')
    git(theirs, 'push', '-q', 'origin', 'HEAD:main', 'HEAD:other')
    writeFileSync(join(ours, 'file.txt'), 'work in the first\n')
    writeFileSync(join(second, 'file.txt'), 'work in the second\n')
    // Both pulls have put their changes aside before either puts them back, and
    // the one that stashed first is the first to finish.
    const at = (name: string) => join(ours, '..', name)
    hook(
      ours,
      'post-merge',
      `branch=$(git symbolic-ref --short HEAD)\ntouch '${at('merged-')}'$branch\nwhile [ ! -e '${at('go-')}'$branch ]; do sleep 0.05; done`,
    )

    const first = pullGitBranchWithStash(ours)
    await until(() => existsSync(at('merged-main')))
    const last = pullGitBranchWithStash(second)
    await until(() => existsSync(at('merged-other')))
    writeFileSync(at('go-main'), '')
    const firstResult = await first
    writeFileSync(at('go-other'), '')
    const secondResult = await last

    assert.equal(firstResult.ok, true, firstResult.message ?? '')
    assert.equal(secondResult.ok, true, secondResult.message ?? '')
    assert.equal(readFileSync(join(ours, 'file.txt'), 'utf8'), 'work in the first\n')
    assert.equal(readFileSync(join(second, 'file.txt'), 'utf8'), 'work in the second\n')
    assert.equal(git(ours, 'stash', 'list'), '')
  },
)

test('an entry that something else stashes during a pull stays in the stash', async () => {
  const { ours, theirs } = clones()
  const second = join(ours, '..', 'second')
  git(ours, 'worktree', 'add', '-q', '-b', 'other', second)
  commit(theirs, 'theirs.txt', 'theirs\n')
  git(theirs, 'push', '-q')
  writeFileSync(join(ours, 'file.txt'), 'work in the first\n')
  hook(
    ours,
    'post-merge',
    `unset GIT_DIR GIT_WORK_TREE GIT_INDEX_FILE\ncd '${second}' && echo 'work in the second' > file.txt && git stash push -q -m 'set aside by hand'`,
  )
  const result = await pullGitBranchWithStash(ours)
  assert.equal(result.ok, true, result.message ?? '')
  assert.equal(readFileSync(join(ours, 'file.txt'), 'utf8'), 'work in the first\n')
  assert.match(git(ours, 'stash', 'list'), /^stash@\{0\}: On other: set aside by hand\n$/)
})

test('changes that conflict with what a pull took in stay in the stash, and the person is told', async () => {
  const { ours, theirs } = clones()
  commit(theirs, 'file.txt', 'theirs\n')
  git(theirs, 'push', '-q')
  writeFileSync(join(ours, 'file.txt'), 'unsaved work\n')
  const result = await pullGitBranchWithStash(ours)
  assert.equal(result.ok, false)
  assert.equal(result.message, copy.main.gitBranchActions.stashReapplyDidNotFinish(null))
  assert.match(git(ours, 'stash', 'show', '-p'), /\+unsaved work/)
})

test('a pull that stops on conflicts keeps the changes in the stash and says where they are', async () => {
  const { ours, theirs } = clones()
  commit(theirs, 'file.txt', 'theirs\n')
  git(theirs, 'push', '-q')
  commit(ours, 'file.txt', 'mine\n')
  writeFileSync(join(ours, 'new.txt'), 'new\n')
  const result = await pullGitBranchWithStash(ours)
  assert.equal(result.stoppedOnConflicts, true)
  assert.match(result.message ?? '', /put them back from Stashes/)
  assert.notEqual(git(ours, 'stash', 'list'), '')
})

test('a branch with nothing to pull from says so rather than that it is up to date', async () => {
  const { ours } = clones()
  git(ours, 'switch', '-q', '-c', 'alone')
  const result = await pullGitBranchWithStash(ours)
  assert.equal(result.ok, false)
  assert.match(result.message ?? '', /no tracking information/)
})

test('a pull takes in its own branch, whatever another fetch in the repository was for', async () => {
  const { ours, theirs } = clones()
  git(theirs, 'switch', '-q', '-c', 'topic')
  commit(theirs, 'topic.txt', 'topic\n')
  git(theirs, 'push', '-q', '-u', 'origin', 'topic')
  git(ours, 'fetch', '-q')
  git(ours, 'switch', '-q', '--track', 'origin/topic')
  commit(theirs, 'more.txt', 'more\n')
  git(theirs, 'push', '-q')
  git(theirs, 'switch', '-q', 'main')
  commit(theirs, 'main.txt', 'main\n')
  git(theirs, 'push', '-q')
  // A new chat brings main up to date in the moment between this pull's fetch
  // and its merge: here, as the pull puts the uncommitted changes aside.
  writeFileSync(join(ours, 'file.txt'), 'unsaved work\n')
  writeFileSync(join(ours, '.git', 'info', 'attributes'), 'file.txt filter=slow\n')
  git(ours, 'config', 'filter.slow.clean', `git -C '${ours}' fetch -q origin main; cat`)
  const result = await pullGitBranchWithStash(ours)
  assert.equal(result.ok, true, result.message ?? '')
  assert.match(readFileSync(join(ours, '.git', 'FETCH_HEAD'), 'utf8'), /^[0-9a-f]+\t\tbranch 'main'/)
  assert.ok(existsSync(join(ours, 'more.txt')))
  assert.ok(!existsSync(join(ours, 'main.txt')), 'main was not merged into topic')
  assert.equal(readFileSync(join(ours, 'file.txt'), 'utf8'), 'unsaved work\n')
})

test('a pull moves submodules along for a person who set git to do that, and only for them', async () => {
  // Git refuses a submodule on this disk unless it is told to allow it.
  vi.stubEnv('GIT_ALLOW_PROTOCOL', 'file')
  const { ours, theirs } = clones()
  const library = clones().theirs
  git(theirs, 'submodule', '--quiet', 'add', library, 'library')
  git(theirs, 'commit', '-q', '-m', 'add the library')
  git(theirs, 'push', '-q')
  git(ours, 'pull', '-q')
  git(ours, 'submodule', '--quiet', 'update', '--init')

  const moveLibrary = (content: string) => {
    commit(library, 'file.txt', content)
    git(join(theirs, 'library'), 'pull', '-q')
    git(theirs, 'commit', '-qam', 'move the library')
    git(theirs, 'push', '-q')
  }
  const libraryFile = () => readFileSync(join(ours, 'library', 'file.txt'), 'utf8')
  git(ours, 'config', 'submodule.recurse', 'true')
  moveLibrary('second\n')
  const pulled = await pullGitBranchWithStash(ours)
  assert.equal(pulled.ok, true, pulled.message ?? '')
  assert.equal(libraryFile(), 'second\n')
  assert.equal(git(ours, 'status', '--porcelain'), '')

  git(ours, 'config', '--unset', 'submodule.recurse')
  moveLibrary('third\n')
  assert.equal((await pullGitBranchWithStash(ours)).ok, true)
  assert.equal(libraryFile(), 'second\n')
})

test('a push that the remote or a check refuses says why and what to do', async () => {
  const { ours, theirs } = clones()
  const words = copy.main.gitRemoteFailure
  commit(theirs, 'theirs.txt', 'theirs\n')
  git(theirs, 'push', '-q')
  commit(ours, 'mine.txt', 'mine\n')
  const behind = await pushGitBranch(ours)
  assert.ok(behind.message?.startsWith(words.remoteHasNewerCommits), behind.message ?? '')
  assert.equal(behind.failureStep, 'pull', 'so that a window can offer it')

  assert.equal((await pullGitBranchWithStash(ours)).ok, true)
  hook(ours, 'pre-push', 'echo the tests fail >&2; exit 1')
  const refused = await pushGitBranch(ours)
  assert.ok(refused.message?.startsWith(words.hookRefused), refused.message ?? '')
  assert.match(refused.message ?? '', /the tests fail/)

  git(ours, 'switch', '-q', '-c', 'alone')
  git(ours, 'remote', 'remove', 'origin')
  assert.equal((await pushGitBranch(ours)).message, words.noRemote)
  assert.equal((await fetchGitRemotes(ours)).ok, true)
})

test('a first push whose name is taken on the remote says so, and offers no pull that cannot work', async () => {
  const { ours, theirs } = clones()
  git(theirs, 'switch', '-q', '-c', 'topic')
  commit(theirs, 'theirs.txt', 'theirs\n')
  git(theirs, 'push', '-q', '-u', 'origin', 'topic')
  for (const track of ['--no-track', '--track']) {
    git(ours, 'switch', '-q', '-C', 'topic', track, 'origin/main')
    commit(ours, 'mine.txt', `mine ${track}\n`)
    const refused = await pushGitBranch(ours)
    assert.ok(refused.message?.startsWith(copy.main.gitRemoteFailure.nameIsTaken), refused.message ?? '')
    assert.equal(refused.failureStep, undefined)
  }
})

test('what a server says is put in plain words', () => {
  const words = copy.main.gitRemoteFailure
  const said = (stderr: string) =>
    explainRemoteFailure('push', { ok: false, stdout: '', stderr, message: stderr }).message?.split('\n\n')[0]
  assert.equal(said("fatal: could not read Username for 'https://github.com': terminal prompts disabled"), words.signIn)
  assert.equal(said('git@github.com: Permission denied (publickey).'), words.signIn)
  assert.equal(
    said('remote: Permission to acme/app.git denied to dev.\nfatal: ... The requested URL returned error: 403'),
    words.notAllowed(true),
  )
  assert.equal(said("fatal: unable to access 'https://x/': Could not resolve host: x"), words.unreachable)
  assert.equal(
    said(' ! [remote rejected] main -> main (protected branch hook declined)\nerror: failed to push some refs'),
    words.branchIsProtected,
  )
  assert.equal(said('fatal: something new'), 'fatal: something new')
})

test('a commit that is refused says why, with git’s own words under it', async () => {
  const { ours } = clones()
  const words = copy.main.gitCommitFailure
  assert.ok((await commitGitChanges(ours, 'empty')).message?.startsWith(words.nothing))
  writeFileSync(join(ours, 'file.txt'), 'mine\n')
  git(ours, 'add', 'file.txt')
  hook(ours, 'pre-commit', 'echo "2 problems in file.txt" >&2; exit 1')
  const refused = await commitGitChanges(ours, 'mine')
  assert.equal(refused.message, `${words.checkRefused}\n\n2 problems in file.txt`)
})

test('a pull is refused while a merge or a cherry-pick waits to be finished, and leaves it as it is', async () => {
  for (const [operation, marker] of [
    ['merge', 'MERGE_HEAD'],
    ['cherry-pick', 'CHERRY_PICK_HEAD'],
  ] as const) {
    const { ours, theirs } = clones()
    git(ours, 'switch', '-q', '-c', 'side')
    commit(ours, 'file.txt', 'side\n')
    git(ours, 'switch', '-q', 'main')
    commit(ours, 'file.txt', 'main\n')
    commit(theirs, 'theirs.txt', 'theirs\n')
    git(theirs, 'push', '-q')
    assert.throws(() => git(ours, operation, 'side'))
    writeFileSync(join(ours, 'file.txt'), 'both, resolved by hand\n')
    git(ours, 'add', 'file.txt')

    const result = await pullGitBranchWithStash(ours)
    assert.equal(result.ok, false)
    assert.equal(result.message, copy.main.gitBranchActions.finishBeforePulling(operation))
    assert.ok(existsSync(join(ours, '.git', marker)))
    assert.equal(git(ours, 'diff', '--cached', '--name-only'), 'file.txt\n')
    assert.equal(git(ours, 'stash', 'list'), '')
  }
})
