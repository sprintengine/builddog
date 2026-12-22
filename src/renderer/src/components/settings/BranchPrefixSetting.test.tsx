// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const fixtures = vi.hoisted(() => ({
  state: {
    appSettings: { worktreeBranchPrefix: 'agent' },
    setWorktreeBranchPrefix: (prefix: string) => {
      fixtures.prefixes.push(prefix)
    },
  },
  prefixes: [] as string[],
}))
vi.mock('../../store/workspaceStore', () => {
  const useWorkspaceStore = (select: (state: typeof fixtures.state) => unknown) => select(fixtures.state)
  useWorkspaceStore.getState = () => fixtures.state
  return { useWorkspaceStore }
})

const { BranchPrefixSetting } = await import('./BranchPrefixSetting')

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  fixtures.prefixes.length = 0
  fixtures.state.appSettings.worktreeBranchPrefix = 'agent'
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

function render(): void {
  act(() => root.render(<BranchPrefixSetting />))
}

test('the branch prefix names the branch it makes as it is typed, and is saved sanitized when left', async () => {
  render()
  const input = host.querySelector<HTMLInputElement>('input[placeholder="No prefix"]')!
  const example = document.getElementById(input.getAttribute('aria-describedby')!)!
  expect(input.value).toBe('agent')
  expect(example.textContent).toBe('New worktrees are named agent/fix-login')

  const type = async (value: string) =>
    act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setValue.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  await type('my team//')
  expect(example.textContent).toBe('New worktrees are named my-team/fix-login')
  // Nothing is saved while typing.
  expect(fixtures.prefixes).toEqual([])
  await act(async () => {
    input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  })
  expect(fixtures.prefixes).toEqual(['my-team'])
  expect(input.value).toBe('my-team')

  await type('')
  expect(example.textContent).toBe('New worktrees are named fix-login, with no prefix')
  await act(async () => {
    input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
  })
  expect(fixtures.prefixes).toEqual(['my-team', ''])
})

test('the branch prefix warns, as it is typed, about a remote’s name or one git keeps for itself', async () => {
  render()
  const input = host.querySelector<HTMLInputElement>('input[placeholder="No prefix"]')!
  const type = async (value: string) =>
    act(async () => {
      const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!
      setValue.call(input, value)
      input.dispatchEvent(new Event('input', { bubbles: true }))
    })
  const warning = () => host.querySelector('[role="status"]')?.textContent ?? null
  expect(warning()).toBeNull()
  await type('origin')
  expect(warning()).toContain('“origin” is a common name for a git remote. You can’t make worktrees with this prefix')
  expect(input.getAttribute('aria-describedby')?.split(' ')).toHaveLength(2)
  await type('refs/feat')
  expect(warning()).toContain('Git uses the name “refs” itself')
  expect(host.textContent).toContain('New worktrees are named feat/fix-login')
  await type('feat')
  expect(warning()).toBeNull()
})
