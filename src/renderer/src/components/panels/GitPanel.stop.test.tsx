// @vitest-environment jsdom
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test } from 'vitest'

import { copy } from '../../../../shared/copy'

// A push waits on a remote, a sign-in or the repository's own checks, and the
// pane is held while it does. The strip that says "Pushing…" carries its Stop.

const REPO = '/Users/dev/app'
let endPush: (result: unknown) => void = () => {}
let pushId: string | undefined
const stops: string[] = []
const answers: Record<string, unknown> = {
  platform: 'linux',
  getGitRepoRoot: async (path: string) => path,
  getGitStatus: async (repoRoot: string) => ({ repoRoot, updatedAt: 1, operation: null, files: {} }),
  pathExists: async () => true,
  watchPath: async () => () => {},
  getGitBranches: async () => ({
    current: 'main',
    ahead: 1,
    behind: 0,
    branches: [{ name: 'main', current: true, upstream: 'origin/main' }],
  }),
  listGitStashes: async (repoRoot: string) => ({ repoRoot, stashes: [], updatedAt: 1 }),
  getGitCommitGraph: async () => ({ commits: [], refs: [], totalCount: 0, hasMore: false }),
  listGitWorktrees: async () => ({ ok: false, message: '' }),
  pushGitBranch: (_repoRoot: string, actionId?: string) => {
    pushId = actionId
    return new Promise((resolve) => (endPush = resolve))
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

test('a push under way can be stopped, and the pane is usable again when it has ended', async () => {
  useWorkspaceStore.setState({ workspaces: [{ id: 'w1', name: 'App', mode: 'standard', folderPath: REPO }] as never })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const button = (name: string) =>
    [...host.querySelectorAll('button')].find(
      (entry) => entry.getAttribute('aria-label') === name || entry.textContent === name,
    )
  const words = copy.panels.gitPanel
  try {
    await act(async () =>
      root.render(
        <ConfirmDialogProvider>
          <GitPanel workspaceId="w1" />
        </ConfirmDialogProvider>,
      ),
    )
    await settle()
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
    act(() => root.unmount())
    host.remove()
  }
})
