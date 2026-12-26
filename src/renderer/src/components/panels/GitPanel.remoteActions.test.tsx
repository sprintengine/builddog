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
let fetches = 0
const switches: string[] = []
const CHAT = { workspaceId: 'w2', name: 'Fix the build' }
let chatsWork = true
let chatsAnswer = () => Promise.resolve()
const STASH = { ref: 'stash@{0}', hash: 'abc', index: 0, branch: 'main', message: 'Half of the parser', createdAt: 1 }
const droppedStashes: string[] = []
const commits: string[] = []
let statusReads = 0
let files: Record<string, unknown> = {}
const synced = {
  current: 'main',
  ahead: 1,
  behind: 0,
  unpublished: false,
  branches: [{ name: 'main', current: true, upstream: 'origin/main' as string | null }],
}
let branches = synced
const changed = (staged: boolean) => ({
  [`${REPO}/a.ts`]: {
    path: `${REPO}/a.ts`,
    relativePath: 'a.ts',
    status: 'modified',
    staged,
    unstaged: !staged,
  },
})
const answers: Record<string, unknown> = {
  platform: 'linux',
  getGitRepoRoot: async (path: string) => path,
  getGitStatus: async (repoRoot: string) => ({ repoRoot, updatedAt: (statusReads += 1), operation: null, files }),
  pathExists: async () => true,
  watchPath: async () => () => {},
  getGitBranches: async () => branches,
  commitGitChanges: async (_repoRoot: string, message: string) => {
    commits.push(message)
    return { ok: true, stdout: '', stderr: '', message: null }
  },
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
  switchGitBranch: async (_repoRoot: string, name: string) => {
    switches.push(name)
    return { ok: true, stdout: '', stderr: '', message: null }
  },
  fetchGitRemotes: async () => {
    fetches += 1
    return { ok: true, stdout: '', stderr: '', message: null }
  },
  getGitWorkingChats: () => chatsAnswer().then(() => (chatsWork ? [CHAT] : [])),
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
    // With nothing to commit, the push is the pane's main button.
    const push = button(words.syncStep('push', 1))!
    await act(async () => push.click())
    assert.equal(push.getAttribute('aria-busy'), 'true', 'the pressed button shows that it works')
    const stop = button(words.stop)
    assert.ok(stop, 'and says how to end it')
    await act(async () => stop.click())
    assert.deepEqual(stops, [pushId])
    assert.match(host.textContent ?? '', new RegExp(words.stopping))
    assert.equal(button(words.stop)?.disabled, true)

    await act(async () => endPush({ ok: false, stopped: true, stdout: '', stderr: '', message: 'Push stopped.' }))
    await settle()
    assert.match(host.textContent ?? '', /Push stopped\./)
    assert.equal(push.getAttribute('aria-busy'), null)
  } finally {
    close()
  }
})

test('a pull asks first, by name, when a chat is working in the folder', async () => {
  branches = { ...synced, behind: 2 }
  const { button, close } = await open()
  const pull = () => button(words.syncStep('pull', 2))!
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
    branches = synced
    close()
  }
})

test('deleting a stash is asked about by what the person called it', async () => {
  const { host, button, close } = await open()
  try {
    await act(async () => host.querySelector<HTMLElement>('[role="tab"][aria-label^="Stashes"]')!.click())
    await act(async () => button(words.moreForStash('Half of the parser'))!.click())
    const remove = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent === words.deleteStashMenu,
    )!
    await act(async () => remove.click())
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

test('a push that the remote is ahead of says so in a sentence, keeps Git’s words behind it, and offers Pull', async () => {
  const { host, button, close } = await open()
  try {
    await act(async () => button(words.syncStep('push', 1))!.click())
    await act(async () =>
      endPush({ ok: false, stdout: '', stderr: '', failureStep: 'pull', message: 'Pull first.\n\n ! [rejected] main' }),
    )
    await settle()
    const alert = host.querySelector('[role="alert"]')!
    assert.match(alert.textContent ?? '', /^Pull first\./)
    assert.match(alert.querySelector('details')?.textContent ?? '', /\[rejected\]/)
    const before = pulls
    await act(async () => button(words.pull)!.click())
    await settle()
    await act(async () => button(words.pullAnyway)!.click())
    await settle()
    assert.equal(pulls, before + 1)
  } finally {
    close()
  }
})

test('a branch that was never pushed offers to publish it, in the footer and over uncommitted files alike', async () => {
  branches = { ...synced, ahead: 0, unpublished: true, branches: [{ name: 'main', current: true, upstream: null }] }
  const clean = await open()
  assert.ok(clean.button(words.publishBranch))
  clean.close()
  files = changed(false)
  const dirty = await open()
  try {
    assert.ok(dirty.button(words.publishBranch))
    assert.ok(dirty.button(words.commit), 'beside the commit box')
  } finally {
    dirty.close()
    files = {}
    branches = synced
  }
})

test('Commit says what it waits for, and the keyboard commits once it waits for nothing', async () => {
  const attempt = async (staged: boolean) => {
    files = changed(staged)
    const panel = await open()
    const box = panel.host.querySelector('textarea')!
    const waits = panel.host.textContent ?? ''
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'Fix the parser')
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
    const off = panel.button(words.commit)!.getAttribute('aria-disabled')
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    await settle()
    panel.close()
    return { waits, off }
  }
  try {
    const nothingTicked = await attempt(false)
    assert.match(nothingTicked.waits, new RegExp(words.tickFilesToCommit))
    assert.equal(nothingTicked.off, 'true')
    assert.deepEqual(commits, [])
    const ready = await attempt(true)
    assert.match(ready.waits, new RegExp(words.writeAMessage))
    assert.equal(ready.off, null)
    assert.deepEqual(commits, ['Fix the parser'])
  } finally {
    files = {}
  }
})

test('a second press while the first still waits for an answer starts nothing', async () => {
  branches = {
    ...synced,
    behind: 2,
    branches: [...synced.branches, { name: 'topic', current: false, upstream: null }],
  }
  chatsWork = false
  let answer = () => {}
  chatsAnswer = () => new Promise<void>((resolve) => (answer = resolve))
  const { button, close } = await open()
  const before = pulls
  try {
    // A slow machine: the pull waits to hear which chats work there.
    const pull = button(words.syncStep('pull', 2))!
    await act(async () => pull.click())
    const first = answer
    await act(async () => pull.click())
    const branchField = async () => {
      await act(async () => button(copy.panels.git.branchPicker.currentBranchIs('main'))!.click())
      const topic = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
        (row) => row.textContent === 'topic',
      )!
      await act(async () => topic.click())
    }
    await branchField()
    assert.equal(answer, first, 'only the first press asked')
    await act(async () => first())
    await settle()
    assert.equal(pulls, before + 1)
    assert.deepEqual(switches, [])

    // And the pane is free again.
    await branchField()
    await act(async () => answer())
    await settle()
    assert.deepEqual(switches, ['topic'])
  } finally {
    chatsWork = true
    chatsAnswer = () => Promise.resolve()
    branches = synced
    close()
  }
})

test('nothing else starts while a question is open, so what is agreed to does run', async () => {
  const { host, button, close } = await open()
  const before = droppedStashes.length
  try {
    await act(async () => host.querySelector<HTMLElement>('[role="tab"][aria-label^="Stashes"]')!.click())
    await act(async () => button(words.moreForStash('Half of the parser'))!.click())
    const remove = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(
      (item) => item.textContent === words.deleteStashMenu,
    )!
    await act(async () => remove.click())
    const shortcut = () =>
      act(
        async () =>
          void window.dispatchEvent(new CustomEvent('builddog:panel-command', { detail: { id: 'git.fetch' } })),
      )
    await shortcut()
    assert.equal(fetches, 0)
    await act(async () => button(words.deleteStash)!.click())
    await settle()
    assert.equal(droppedStashes.length, before + 1)
    await shortcut()
    await settle()
    assert.equal(fetches, 1)
  } finally {
    close()
  }
})

test('the keyboard goes on where the commit box was, once the last file is committed', async () => {
  files = changed(true)
  const { host, button, close } = await open()
  try {
    const box = host.querySelector('textarea')!
    await act(async () => {
      box.focus()
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, 'Fix the parser')
      box.dispatchEvent(new Event('input', { bubbles: true }))
    })
    files = {}
    await act(async () => {
      box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true, bubbles: true, cancelable: true }))
    })
    await settle()
    assert.ok(!host.querySelector('textarea'), 'the box has gone')
    const push = button(words.syncStep('push', 1))!
    assert.ok(document.activeElement === push)

    await act(async () => push.click())
    branches = { ...synced, ahead: 0 }
    await act(async () => endPush({ ok: true, stdout: '', stderr: '', message: null }))
    await settle()
    assert.ok(document.activeElement === host.querySelector('textarea'), 'and back')
  } finally {
    branches = synced
    files = {}
    close()
  }
})

test('focus elsewhere stays there when the commit box goes', async () => {
  files = changed(true)
  const { host, close } = await open()
  try {
    const tab = host.querySelector<HTMLElement>('[role="tab"]')!
    await act(async () => tab.focus())
    files = {}
    await act(
      async () =>
        void window.dispatchEvent(new CustomEvent('builddog:panel-command', { detail: { id: 'git.refresh' } })),
    )
    await settle()
    assert.ok(!host.querySelector('textarea'))
    assert.ok(document.activeElement === tab)
  } finally {
    files = {}
    close()
  }
})
