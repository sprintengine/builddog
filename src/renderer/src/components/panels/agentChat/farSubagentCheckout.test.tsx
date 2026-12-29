// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

const request = vi.fn()
vi.mock('../../../studio/environmentStudio', () => ({
  withEnvironmentStudio: (_target: unknown, work: (client: { request: typeof request }) => unknown) =>
    Promise.resolve(work({ request })),
}))

import { useFarSubagentCheckout, type FarCheckout } from './farSubagentCheckout'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const target = { route: 'build-box', name: 'build-box' } as never
const key = { workspaceId: 'ws-1', agentId: 'thread-1' }
const frame = (revision: string, changes: object | null) => ({ type: 'changes', key, revision, changes })
const inWorktree = { branch: 'agent/fix-tax', baseOid: 'abc', scope: 'worktree', steps: [], hasUncommitted: true }

function mount(of: typeof key | null) {
  let push: (payload: unknown) => void = () => undefined
  const stop = vi.fn()
  const follow = vi.fn((input: { onPayload: (payload: never) => void }) => {
    push = input.onPayload as never
    return stop
  })
  let seen: FarCheckout | null = null
  const Probe = () => {
    seen = useFarSubagentCheckout(target, follow as never, of)
    return null
  }
  const root = createRoot(document.createElement('div'))
  act(() => root.render(<Probe />))
  return {
    follow,
    stop,
    seen: () => seen,
    push: (payload: unknown) => act(async () => push(payload)),
    unmount: () => act(() => root.unmount()),
  }
}

test('a far sub-agent says the branch it works on and the files it changed, and follows them', async () => {
  request.mockResolvedValueOnce({
    files: [{ status: 'new' }, { status: 'modified' }, { status: 'renamed' }, { status: 'deleted' }],
  })
  const chat = mount(key)
  await chat.push(frame('1', inWorktree))
  expect(request).toHaveBeenLastCalledWith('conversation.changesDiff', { key, selection: { kind: 'span' } })
  expect(chat.seen()).toEqual({
    branch: 'agent/fix-tax',
    worktree: true,
    files: { added: 1, updated: 2, removed: 1 },
  })

  // Said again with nothing moved, it is not read again.
  await chat.push(frame('1', inWorktree))
  expect(request).toHaveBeenCalledTimes(1)

  request.mockResolvedValueOnce({ files: [] })
  await chat.push(frame('2', { ...inWorktree, baseOid: null, scope: 'folder' }))
  expect(request).toHaveBeenLastCalledWith('conversation.changesDiff', { key, selection: { kind: 'uncommitted' } })
  expect(chat.seen()).toEqual({
    branch: 'agent/fix-tax',
    worktree: false,
    files: { added: 0, updated: 0, removed: 0 },
  })

  await chat.push(frame('3', null))
  expect(chat.seen()).toBeNull()
  chat.unmount()
  expect(chat.stop).toHaveBeenCalled()
})

test('a chat that its machine lists asks for nothing', () => {
  const chat = mount(null)
  expect(chat.follow).not.toHaveBeenCalled()
  chat.unmount()
})
