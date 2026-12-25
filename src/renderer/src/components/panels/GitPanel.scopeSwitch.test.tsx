// @vitest-environment jsdom
import assert from 'node:assert/strict'
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { test } from 'vitest'

// The panel reads branches, stashes and the graph once per checkout, and a big
// repository answers slowly. Move to another checkout meanwhile, and the slow
// answer is still about the one that was left.

const SLOW = '/Users/dev/big-repo'
const NEXT = '/Users/dev/small-repo'
let answerSlowBranches: () => void = () => {}
const branches = (name: string) => ({
  current: name,
  branches: [{ name, current: true, upstream: null, ahead: 0, behind: 0 }],
})
const answers: Record<string, unknown> = {
  platform: 'linux',
  getGitRepoRoot: async (path: string) => path,
  getGitStatus: async (repoRoot: string) => ({ repoRoot, updatedAt: 1, operation: null, files: {} }),
  pathExists: async () => true,
  watchPath: async () => () => {},
  getGitBranches: (repoRoot: string) =>
    repoRoot === SLOW
      ? new Promise((resolve) => {
          answerSlowBranches = () => resolve(branches('left-behind'))
        })
      : Promise.resolve(branches('checked-out-here')),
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

async function settle(): Promise<void> {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
}

test('a slow answer about the checkout that was left does not replace the one on screen', async () => {
  const open = (folderPath: string) =>
    useWorkspaceStore.setState({ workspaces: [{ id: 'w1', name: 'App', mode: 'standard', folderPath }] as never })
  open(SLOW)
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  try {
    await act(async () =>
      root.render(
        <ConfirmDialogProvider>
          <GitPanel workspaceId="w1" />
        </ConfirmDialogProvider>,
      ),
    )
    await settle()
    await act(async () => open(NEXT))
    await settle()
    assert.match(host.textContent ?? '', /checked-out-here/)

    answerSlowBranches()
    await settle()
    assert.match(host.textContent ?? '', /checked-out-here/)
    assert.doesNotMatch(host.textContent ?? '', /left-behind/)
  } finally {
    act(() => root.unmount())
    host.remove()
  }
})
