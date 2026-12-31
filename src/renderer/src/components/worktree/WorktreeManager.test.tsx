// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const REPO = '/code/app'
const SLOT = '/code/.builddog-worktrees/app/pool-01'
const HEAD = 'a41c9e2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'

const fixtures = vi.hoisted(() => ({
  state: {
    workspaces: [{ id: 'w1', worktreeState: { entries: {}, containerPath: null } }] as unknown[],
    // A window's chats are views by key (`windowChatViews.ts`); none are open here.
    chatViews: [] as unknown[],
    activeChat: null,
    workspaceWindows: [] as unknown[],
    primaryWorkspaceWindowId: null,
    setWorkspaceWorktreeState: () => {},
    upsertWorktreeEntry: () => {},
    removeWorktreeEntry: () => {},
    addWorkspace: () => {},
    setActiveWorkspaceForWindow: () => {},
  },
}))
vi.mock('../../store/workspaceStore', () => {
  const useWorkspaceStore = (select: (state: typeof fixtures.state) => unknown) => select(fixtures.state)
  useWorkspaceStore.getState = () => fixtures.state
  return { useWorkspaceStore }
})

const { default: WorktreeManager } = await import('./WorktreeManager')
const { ConfirmDialogProvider } = await import('../ui')

let root: Root
let host: HTMLDivElement
const actions: unknown[] = []

const listed = (path: string, branch: string | null) => ({
  path,
  head: HEAD,
  branch,
  branchRef: branch ? `refs/heads/${branch}` : null,
  detached: branch === null,
  bare: false,
  locked: false,
  lockedReason: null,
  prunable: false,
  prunableReason: null,
})

beforeEach(() => {
  actions.length = 0
  Object.assign(window, {
    api: {
      listGitWorktrees: async () => ({
        ok: true,
        data: { repoRoot: REPO, worktrees: [listed(REPO, 'main'), listed(SLOT, null)], updatedAt: 0 },
        message: null,
      }),
      pathExists: async () => true,
      getGitStatus: async () => ({ files: {} }),
      getWorktreePoolSnapshot: async () => ({
        poolId: 'p1',
        repoRoot: REPO,
        containerPath: '/code/.builddog-worktrees/app',
        heldByOtherInstance: false,
        defaultRef: 'origin/main',
        lastFetchAt: null,
        slots: [
          {
            id: 'pool-01',
            path: SLOT,
            state: 'idle',
            baseRef: 'origin/main',
            baseSha: HEAD,
            error: null,
            lease: null,
            held: null,
            lastUsedAt: 0,
            uses: 1,
            lastBranch: null,
            size: null,
            kept: null,
          },
        ],
      }),
      onWorktreePoolChanged: () => () => {},
      worktreePoolAction: async (input: unknown) => {
        actions.push(input)
        return { ok: true, message: null }
      },
    },
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  document.body.innerHTML = ''
})

async function click(element: HTMLElement): Promise<void> {
  await act(async () => {
    element.click()
  })
}

function byText(scope: ParentNode, selector: string, text: string): HTMLElement {
  const found = [...scope.querySelectorAll<HTMLElement>(selector)].find((candidate) =>
    candidate.textContent?.trim().startsWith(text),
  )
  if (!found) throw new Error(`no ${selector} "${text}"`)
  return found
}

const open = async () => {
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <WorktreeManager
          workspaceId="w1"
          repoRoot={REPO}
          projectRoot={REPO}
          currentBranch="main"
          branchOptions={[]}
          onChanged={async () => {}}
        />
      </ConfirmDialogProvider>,
    ),
  )
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}
const type = async (input: HTMLInputElement, value: string) =>
  act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })

test('Create says what is missing, and the branch follows the name until it is typed', async () => {
  await open()
  await click(byText(host, 'button', 'New worktree'))
  await click(byText(host, 'button', 'Create worktree'))
  expect(host.textContent).toContain('Give the worktree a name.')
  const [name, branch] = [...host.querySelectorAll<HTMLInputElement>('input:not([type="checkbox"])')]
  await type(name!, 'Fix login')
  expect(branch!.value).toBe('builddog/fix-login')
  await type(branch!, 'mine')
  await type(name!, 'Fix the login')
  expect(branch!.value).toBe('mine')
})

test('removing a ready slot from the pool asks first, as Settings does', async () => {
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <WorktreeManager
          workspaceId="w1"
          repoRoot={REPO}
          projectRoot={REPO}
          currentBranch="main"
          branchOptions={[]}
          onChanged={async () => {}}
        />
      </ConfirmDialogProvider>,
    ),
  )
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  await click(host.querySelector<HTMLElement>(`[aria-label="Actions for worktree Spare worktree (pool-01)"]`)!)
  await click(byText(document.body, '[role="menuitem"]', 'Remove this spare worktree'))
  const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')
  expect(dialog?.textContent).toContain('Remove pool-01?')
  expect(actions).toEqual([])
  await click(byText(dialog!, 'button', 'Remove'))
  expect(actions).toEqual([{ kind: 'evict', repoRoot: REPO, slotId: 'pool-01' }])
})

test("a paired machine's worktree shows its path as that machine spells it", async () => {
  const there = 'paired://pair-1/code/app'
  const api = window.api as unknown as Record<string, unknown>
  api.listGitWorktrees = async () => ({
    ok: true,
    data: { repoRoot: there, worktrees: [listed(there, 'main')], updatedAt: 0 },
    message: null,
  })
  await open()
  const titles = [...host.querySelectorAll('[title]')].map((element) => element.getAttribute('title'))
  expect(titles).toContain('/code/app')
  expect(titles).not.toContain(there)
})
