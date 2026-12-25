import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { AgentMcpServerStatus } from '../../shared/skills'
import { watchMcpSignIn } from './mcp-sign-in-watch'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

test('a sign-in is read once a poll, and settles when the server no longer asks for one', async () => {
  const states: Array<AgentMcpServerStatus | undefined> = [undefined, 'needs-auth', 'pending', 'connected']
  const read = vi.fn(async () => states.shift())
  const settled = vi.fn()
  void watchMcpSignIn(() => true, read).then(settled)
  await vi.advanceTimersByTimeAsync(3 * 3_000)
  expect(settled).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(10 * 3_000)
  expect(settled).toHaveBeenCalledOnce()
  expect(read).toHaveBeenCalledTimes(4)
})

test('a sign-in nobody finishes, or whose agent has ended, is read no longer', async () => {
  const read = vi.fn(async (): Promise<AgentMcpServerStatus> => 'needs-auth')
  void watchMcpSignIn(() => true, read)
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect(read).toHaveBeenCalledTimes(100)
  void watchMcpSignIn(() => false, read)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(read).toHaveBeenCalledTimes(100)
})
