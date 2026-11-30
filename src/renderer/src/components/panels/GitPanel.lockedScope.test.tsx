import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { test } from 'vitest'

// A chat in a worktree pool slot runs in a checkout its agent holds with
// `git worktree lock` (agent-worktree-lock.ts), so the slot is the chat's own
// working checkout, not a locked one to restore. The listing is answered by
// the machine the folder is on (an SSH machine's for its chats), and says
// whose lock it is from that machine's side; only a lock that is not that
// BuildDog's own agent's (another profile's, or one placed by hand) is
// "Locked".

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
const anyGlobal = globalThis as unknown as Record<string, unknown>
const domWindow = dom.window as unknown as Record<string, unknown>
Object.assign(anyGlobal, {
  window: domWindow,
  document: dom.window.document,
  navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  MouseEvent: dom.window.MouseEvent,
  KeyboardEvent: dom.window.KeyboardEvent,
  getComputedStyle: dom.window.getComputedStyle,
  localStorage: dom.window.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
  self: domWindow,
  requestAnimationFrame: (callback: FrameRequestCallback) => dom.window.setTimeout(() => callback(Date.now()), 0),
  cancelAnimationFrame: (id: number) => dom.window.clearTimeout(id),
})
dom.window.matchMedia = ((query: string) => ({
  matches: false,
  media: query,
  addEventListener: () => {},
  removeEventListener: () => {},
  addListener: () => {},
  removeListener: () => {},
})) as unknown as typeof dom.window.matchMedia
class NoopResizeObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
anyGlobal.ResizeObserver = NoopResizeObserver
dom.window.ResizeObserver = NoopResizeObserver as unknown as typeof dom.window.ResizeObserver
const SLOT = '/home/dev/.sprintengine-worktrees/proj/proj-01'
const PROJECT = '/home/dev/proj'
let slotLock: { lockedReason: string | null; agentLock?: 'this-profile' | 'other-profile' } = { lockedReason: null }
const worktree = (path: string, branch: string, locked: boolean, extra: Record<string, unknown> = {}) => ({
  path,
  head: 'abc123',
  branch,
  branchRef: `refs/heads/${branch}`,
  detached: false,
  bare: false,
  locked,
  lockedReason: null,
  prunable: false,
  prunableReason: null,
  ...extra,
})
const answers: Record<string, unknown> = {
  platform: 'linux',
  getGitRepoRoot: async () => SLOT,
  getGitStatus: async () => ({ files: {} }),
  watchPath: async () => () => {},
  pathExists: async () => true,
  listGitWorktrees: async () => ({
    ok: true,
    data: {
      worktrees: [worktree(PROJECT, 'master', false), worktree(SLOT, 'agent/chat-0i7i', true, slotLock)],
    },
  }),
}
// Everything else the panel asks stays pending; subscriptions and watches hand back an unsubscribe.
domWindow.api = new Proxy(answers, {
  get: (target, name) =>
    name in target
      ? (target as Record<string | symbol, unknown>)[name]
      : typeof name === 'string' && /^(on|watch|subscribe)/u.test(name)
        ? () => () => {}
        : () => new Promise(() => {}),
})

const LOCKED_NOTICE = 'restore this worktree to work in it'

async function noticeFor(lock: typeof slotLock): Promise<boolean> {
  slotLock = lock
  const React = await import('react')
  const { act } = React
  const { createRoot } = await import('react-dom/client')
  const { default: GitPanel } = await import('./GitPanel')
  const { useWorkspaceStore } = await import('../../store/workspaceStore')
  const { ConfirmDialogProvider } = await import('../ui/ConfirmDialog')
  const id = `w-${Math.random().toString(36).slice(2)}`
  useWorkspaceStore.setState((state) => ({
    ...state,
    workspaces: [
      {
        id,
        name: 'First on box',
        mode: 'standard',
        folderPath: SLOT,
        worktree: { repoRoot: PROJECT, branch: 'agent/chat-0i7i' },
      },
    ] as never,
  }))
  const container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  const root = createRoot(container)
  try {
    await act(async () => {
      root.render(React.createElement(ConfirmDialogProvider, null, React.createElement(GitPanel, { workspaceId: id })))
    })
    for (let i = 0; i < 20; i += 1) {
      await act(async () => {
        await new Promise((resolve) => dom.window.setTimeout(resolve, 0))
      })
    }
    assert.ok(container.textContent?.includes('proj-01'), `the slot was listed and read: ${container.textContent}`)
    return container.textContent?.includes(LOCKED_NOTICE) ?? false
  } finally {
    act(() => root.unmount())
    container.remove()
  }
}

test("a chat's own pool slot, held by its BuildDog's agent, is not 'Locked'", async () => {
  const ownReason = 'agent agent/chat-0i7i (BuildDog profile e279e9ae4202)'
  assert.equal(await noticeFor({ lockedReason: ownReason, agentLock: 'this-profile' }), false)
})

test("a slot locked by another profile's agent, or by hand, still says 'Locked'", async () => {
  const otherReason = 'agent agent/chat-0i7i (BuildDog profile 5f0b3e01b1a3)'
  assert.equal(await noticeFor({ lockedReason: otherReason, agentLock: 'other-profile' }), true, 'another profile')
  assert.equal(await noticeFor({ lockedReason: 'moved to a USB disk' }), true, 'by hand')
})
