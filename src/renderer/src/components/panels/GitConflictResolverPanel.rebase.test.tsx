// @vitest-environment jsdom
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, test, vi } from 'vitest'

import * as mainGit from '../../../../main/git'
import { copy } from '../../../../shared/copy'
import { ConfirmDialogProvider } from '../ui/ConfirmDialog'

// A rebase of several commits, resolved in the pane against a real repository.
// "Continue" goes on to the next commit, which can stop on the same file: the
// pane must then show that conflict, and never write the last answer over it.

const watchers = new Set<(change: { kinds: string[] }) => void>()

vi.mock('../editor/MonacoEditor', () => ({
  default: ({
    value,
    onChange,
    options,
  }: {
    value: string
    onChange?: (value: string) => void
    options: { readOnly?: boolean }
  }) =>
    onChange ? (
      <textarea value={value} readOnly={options.readOnly} onChange={(event) => onChange(event.target.value)} />
    ) : (
      <pre>{value}</pre>
    ),
}))
vi.mock('../../studio/files', () => ({ filesApi: { watchPath: async () => async () => {} } }))
vi.mock('../../studio/git', () => ({
  gitApi: {
    getGitRepoRoot: async (path: string) => path,
    getGitStatus: (repo: string) => mainGit.getGitStatus(repo),
    watchGitCheckout: (_repo: string, heard: (change: { kinds: string[] }) => void) => {
      watchers.add(heard)
      return () => watchers.delete(heard)
    },
    getGitConflictFile: (repo: string, path: string) => mainGit.getGitConflictFile(repo, path),
    resolveGitConflict: (repo: string, path: string, content: string, replaces: string) =>
      mainGit.resolveGitConflict(repo, path, content, replaces),
    continueGitOperation: (repo: string, operation: 'rebase') => mainGit.continueGitOperation(repo, operation),
  },
}))

const { default: GitConflictResolverPanel } = await import('./GitConflictResolverPanel')
const words = copy.panels.gitConflictResolverPanel
const goOn = copy.panels.gitPanel.continueThe('rebase')
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia

let root: Root | null = null
afterEach(() => act(() => root?.unmount()))

/** `topic` changes files in two commits, main changed them too, and the rebase has stopped on the first. */
function stoppedRebase(second: string) {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), 'builddog-rebase-pane-')))
  const git = (...args: string[]) =>
    execFileSync('git', args, { cwd: repo, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  const write = (name: string, text: string) => writeFileSync(join(repo, name), text)
  const commit = (message: string, name: string, text: string) => {
    write(name, text)
    git('add', '-A')
    git('commit', '-qm', message)
  }
  git('init', '-q', '--initial-branch=main')
  git('config', 'user.name', 'Dev')
  git('config', 'user.email', 'dev@example.com')
  git('config', 'core.autocrlf', 'false')
  write('other.txt', 'base\n')
  commit('base', 'file.txt', 'base\n')
  git('switch', '-qc', 'topic')
  commit('one', 'file.txt', 'topic one\n')
  commit('two', second, 'topic two\n')
  git('switch', '-q', 'main')
  write('other.txt', 'main\n')
  commit('main', 'file.txt', 'main\n')
  git('switch', '-q', 'topic')
  assert.throws(() => git('rebase', 'main'))
  return { repo, git, read: (name: string) => readFileSync(join(repo, name), 'utf8') }
}

const goOnInATerminal = (git: (...args: string[]) => string) =>
  assert.throws(() => git('-c', 'core.editor=true', 'rebase', '--continue'), /could not apply/)

async function open(repo: string) {
  const host = document.createElement('div')
  document.body.replaceChildren(host)
  root = createRoot(host)
  const told = { finished: 0, next: [] as string[] }
  await act(async () =>
    root!.render(
      <ConfirmDialogProvider>
        <GitConflictResolverPanel
          repoRoot={repo}
          filePath={join(repo, 'file.txt')}
          onFinished={() => (told.finished += 1)}
          onNext={(_path, name) => told.next.push(name)}
        />
      </ConfirmDialogProvider>,
    ),
  )
  const box = () => host.querySelector('textarea')
  const button = (label: string) =>
    [...document.querySelectorAll('button')].find((each) => each.textContent?.includes(label))
  // What git answers is drawn once `act` ends, so each look is an `act` of its own.
  const until = async (ready: () => unknown, what: string) => {
    for (let tries = 0; tries < 400 && !ready(); tries += 1)
      await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 25))))
    assert.ok(ready(), `${what}: ${host.textContent}`)
  }
  const press = async (label: string) => {
    await until(() => button(label), `a button "${label}"`)
    await act(async () => button(label)!.click())
  }
  const type = (text: string) =>
    act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), text)
      box()!.dispatchEvent(new Event('input', { bubbles: true }))
    })
  await until(() => box()?.value.includes('<<<<<<<'), 'the first conflict')
  return { host, box, button, until, press, type, told }
}

test('a rebase that stops on the same file again shows the new conflict, and keeps both commits', async () => {
  const { repo, git, read } = stoppedRebase('file.txt')
  const pane = await open(repo)
  await pane.type('answer one\n')
  await pane.press(words.saveMarkResolved)
  await pane.press(goOn)
  await pane.until(() => pane.box()?.value.includes('topic two'), 'the second commit’s conflict')
  assert.match(pane.host.textContent ?? '', new RegExp(words.newConflictsInThisFile))
  assert.equal(pane.button(goOn), undefined, 'it is not resolved')
  assert.ok(pane.button(words.saveMarkResolved))

  await pane.type('answer one and two\n')
  await pane.press(words.saveMarkResolved)
  await pane.press(goOn)
  await pane.until(() => pane.told.finished === 1, 'the end of the rebase')
  assert.equal(read('file.txt'), 'answer one and two\n')
  assert.equal(git('show', 'HEAD~1:file.txt'), 'answer one\n')
  assert.deepEqual(git('log', '--format=%s').trim().split('\n'), ['two', 'one', 'main', 'base'])
})

test('a rebase that stops on another file says so and leads there', async () => {
  const { repo } = stoppedRebase('other.txt')
  const pane = await open(repo)
  await pane.type('answer one\n')
  await pane.press(words.saveMarkResolved)
  await pane.press(goOn)
  await pane.press(words.nextConflict('other.txt'))
  assert.deepEqual(pane.told.next, ['other.txt'])
  assert.match(pane.host.textContent ?? '', new RegExp(words.stoppedAgain('rebase')))
})

test('a rebase that went on in a terminal shows its new conflict here', async () => {
  const { repo, git } = stoppedRebase('file.txt')
  const pane = await open(repo)
  await pane.type('answer one\n')
  await pane.press(words.saveMarkResolved)
  await pane.until(() => pane.button(goOn), 'the save')
  goOnInATerminal(git)
  watchers.forEach((heard) => heard({ kinds: ['index'] }))
  await pane.until(() => pane.box()?.value.includes('topic two'), 'the second commit’s conflict')
})

test('an answer typed before the rebase went on is not saved over the new conflict', async () => {
  const { repo, git, read } = stoppedRebase('file.txt')
  const pane = await open(repo)
  await pane.type('answer one\n')
  await pane.press(words.saveMarkResolved)
  await pane.until(() => pane.button(goOn), 'the save')
  await pane.type('a better answer one\n')
  goOnInATerminal(git)
  await pane.press(words.saveMarkResolved)
  await pane.until(() => pane.button(words.loadAgain), 'a way to read the file again')
  assert.match(read('file.txt'), /<<<<<<<[^]*topic two/)
  assert.match(git('status', '--porcelain'), /^UU file\.txt/m)
  assert.equal(pane.box()?.value, 'a better answer one\n', 'what was typed can still be copied')
  await pane.press(words.loadAgain)
  await pane.until(() => pane.box()?.value.includes('topic two'), 'the second commit’s conflict')
})
