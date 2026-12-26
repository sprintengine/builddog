// @vitest-environment jsdom
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { beforeEach, test, vi } from 'vitest'

import { ConfirmDialogProvider } from '../ui/ConfirmDialog'
import { copy } from '../../../../shared/copy'

// What a person sees once a conflict is saved: that it worked and what is next,
// or that it did not and why. The two must not look alike.

const REPO = '/Users/dev/app'
const at = (name: string) => `${REPO}/${name}`
const conflicted = (name: string) => ({
  path: at(name),
  relativePath: name,
  status: 'conflicted',
  staged: false,
  unstaged: true,
})

const world = vi.hoisted(() => ({
  files: {} as Record<string, unknown>,
  operation: 'merge' as 'merge' | null,
  saves: { ok: true } as { ok: boolean; message?: string },
  saved: false,
  finished: 0,
}))

vi.mock('../editor/MonacoEditor', () => ({ default: () => null }))
vi.mock('../../hooks/useGitStatus', async (original) => ({
  ...(await original<object>()),
  useGitTreeRevision: () => 1,
  useGitStatus: () => ({
    repoState: 'ready',
    repoRoot: REPO,
    status: { files: world.files, operation: world.operation },
    refresh: async () => {},
  }),
}))
vi.mock('../../studio/git', () => ({
  gitApi: {
    getGitConflictFile: async (_repo: string, path: string) => ({
      path,
      relativePath: path.slice(REPO.length + 1),
      ...(world.saved ? { base: null, ours: null, theirs: null } : { base: null, ours: 'mine\n', theirs: 'theirs\n' }),
      result: 'the answer\n',
    }),
    resolveGitConflict: async () => {
      world.saved = world.saves.ok
      return world.saves
    },
    continueGitOperation: async () => {
      world.finished += 1
      return { ok: true }
    },
  },
}))

const { default: GitConflictResolverPanel } = await import('./GitConflictResolverPanel')
const words = copy.panels.gitConflictResolverPanel
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
window.matchMedia ??= (() => ({
  matches: false,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia

const open = async (props: Partial<React.ComponentProps<typeof GitConflictResolverPanel>> = {}) => {
  const host = document.createElement('div')
  document.body.replaceChildren(host)
  const root = createRoot(host)
  const render = () =>
    act(async () =>
      root.render(
        <ConfirmDialogProvider>
          <GitConflictResolverPanel repoRoot={REPO} filePath={at('a.ts')} {...props} />
        </ConfirmDialogProvider>,
      ),
    )
  await render()
  const button = (label: string) =>
    [...host.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(label))
  const press = async (label: string) => {
    const found = button(label)
    assert.ok(found, `no button "${label}"`)
    await act(async () => found.click())
  }
  return { host, button, press, render }
}

beforeEach(() => {
  world.files = { a: conflicted('a.ts'), b: conflicted('src/b.ts') }
  world.operation = 'merge'
  world.saves = { ok: true }
  world.saved = false
  world.finished = 0
})

test('a saved file offers the next one that is still in conflict', async () => {
  const went: string[] = []
  const pane = await open({ onNext: (_path, relativePath) => went.push(relativePath) })
  await pane.press(words.saveMarkResolved)
  assert.match(pane.host.textContent ?? '', /1 more file has conflicts/u)
  await pane.press(words.nextConflict('b.ts'))
  assert.deepEqual(went, ['src/b.ts'])
})

test('the last one offers to finish the merge, and closes the tab when it is finished', async () => {
  world.files = { a: conflicted('a.ts') }
  let closed = 0
  const pane = await open({ onFinished: () => (closed += 1) })
  await pane.press(words.saveMarkResolved)
  await pane.press(copy.panels.gitPanel.continueThe('merge'))
  assert.equal(world.finished, 1)
  assert.equal(closed, 1)
})

test('a save that fails says why, and the button to save stays', async () => {
  world.saves = { ok: false, message: 'No space left on device' }
  const pane = await open()
  await pane.press(words.saveMarkResolved)
  assert.match(pane.host.textContent ?? '', new RegExp(words.unableToMarkResolved, 'u'))
  assert.ok(pane.button(words.saveMarkResolved))
  assert.equal(pane.button(copy.panels.gitPanel.continueThe('merge')), undefined)
})
