// @vitest-environment jsdom
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test } from 'vitest'

import { copy } from '../../../../shared/copy'

// What the pane does around a push and a pull. A push waits on a remote, a sign-in or the repository's own checks, and the
// pane is held while it does. The strip that says "Pushing…" carries its Stop.

const REPO = '/Users/dev/app'
let endPush: (result: unknown) => void = () => {}
let pushId: string | undefined
const stops: string[] = []
let pulls = 0
const STASH = { ref: 'stash@{0}', hash: 'abc', index: 0, branch: 'main', message: 'Half of the parser', createdAt: 1 }
const droppedStashes: string[] = []
const answers: Record<string, unknown> = {
  platform: 'linux',
  getGitRepoRoot: async (path: string) => path,
  getGitStatus: async (repoRoot: string) => ({ repoRoot, updatedAt: 1, operation: null, files: {} }),
  pathExists: async () => true,
  watchPath: async () => () => {},
  getGitBranches: async () => ({
    current: 'main',
    ahead: 1,
    behind: 2,
    branches: [{ name: 'main', current: true, upstream: 'origin/main' }],
  }),
  listGitStashes: async (repoRoot: string) => ({ repoRoot, stashes: [STASH], updatedAt: 1 }),
  getGitCommitGraph: async () => ({ commits: [], refs: [], totalCount: 0, hasMore: false }),
  listGitWorktrees: async () => ({ ok: false, message: '' }),
  pushGitBranch: (_repoRoot: string, actionId?: string) => {
    pushId = actionId
    return new Promise((resolve) => (endPush = resolve))
  },
  dropGitStash: async (_repoRoot: string, _index: number, hash: string) => {
    droppedStashes.push(hash)
    return { ok: true, stdout: '', stderr: '', message: null }
  },
  getGitWorkingChats: async () => [{ workspaceId: 'w2', name: 'Fix the build' }],
  pullGitBranchWithStash: async () => {
    pulls += 1
    return { ok: true, stdout: '', stderr: '', message: null }
  },
  stopGitAction: async (_repoRoot: string, actionId: string) => {
    stops.push(actionId)
    return true
  },
}
;(window as unknown as { api: unknown }).api = new Proxy(answers, {
  get: (target, name) =>
    name in target
      ? target[name as string]
      : typeof name === 'string' && /^(on|watch|subscribe)/u.test(name)
        ? () => () => {}
        : () => new Promise(() => {}),
})
Object.assign(globalThis, {
  IS_REACT_ACT_ENVIRONMENT: true,
  ResizeObserver: class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  },
})
window.matchMedia ??= ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
})) as unknown as typeof window.matchMedia

const { default: GitPanel } = await import('./GitPanel')
const { useWorkspaceStore } = await import('../../store/workspaceStore')
const { ConfirmDialogProvider } = await import('../ui/ConfirmDialog')

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 30))))

async function open() {
  useWorkspaceStore.setState({ workspaces: [{ id: 'w1', name: 'App', mode: 'standard', folderPath: REPO }] as never })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <GitPanel workspaceId="w1" />
      </ConfirmDialogProvider>,
    ),
  )
  await settle()
  return {
    host,
    button: (name: string) =>
      [...document.querySelectorAll('button')].find(
        (entry) => entry.getAttribute('aria-label') === name || entry.textContent === name,
      ),
    close: () => {
      act(() => root.unmount())
      host.remove()
    },
  }
}
const words = copy.panels.gitPanel

test('a push under way can be stopped, and the pane is usable again when it has ended', async () => {
  const { host, button, close } = await open()
  try {
    const push = button(words.pushCommit2(1, ''))!
    await act(async () => push.click())
    assert.equal(push.disabled, true, 'the pane is held while it pushes')
    const stop = button(words.stop)
    assert.ok(stop, 'and says how to end it')
    await act(async () => stop.click())
    assert.deepEqual(stops, [pushId])
    assert.match(host.textContent ?? '', new RegExp(words.stopping))
    assert.equal(button(words.stop)?.disabled, true)

    await act(async () => endPush({ ok: false, stopped: true, stdout: '', stderr: '', message: 'Push stopped.' }))
    await settle()
    assert.equal(host.querySelector('[role="status"]')?.textContent, 'Push stopped.')
    assert.equal(push.disabled, false)
  } finally {
    close()
  }
})

test('a pull asks first, by name, when a chat is working in the folder', async () => {
  const { button, close } = await open()
  const pull = () => button(words.pullCommit2(2, 's'))!
  try {
    await act(async () => pull().click())
    await settle()
    assert.match(document.body.textContent ?? '', /“Fix the build” is in the middle of a task/)
    assert.equal(pulls, 0)
    await act(async () => button('Cancel')!.click())
    await settle()
    assert.equal(pulls, 0, 'nothing moved')

    await act(async () => pull().click())
    await settle()
    await act(async () => button(words.pullAnyway)!.click())
    await settle()
    assert.equal(pulls, 1)
  } finally {
    close()
  }
})

test('deleting a stash is asked about by what the person called it', async () => {
  const { host, button, close } = await open()
  try {
    await act(async () => host.querySelector<HTMLElement>('[role="tab"][aria-label^="Stashes"]')!.click())
    await act(async () => button(words.delete3('stash@{0}'))!.click())
    const dialog = document.querySelector('[role="dialog"], [role="alertdialog"]')!
    assert.match(dialog.textContent ?? '', /“Half of the parser”, from main\./)
    assert.doesNotMatch(dialog.textContent ?? '', /stash@/)
    await act(async () => button(words.deleteStash)!.click())
    await settle()
    assert.deepEqual(droppedStashes, ['abc'])
    assert.match(host.textContent ?? '', /Deleted “Half of the parser”\./)
  } finally {
    close()
  }
})
