// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// This window's own list of sessions: one session of agent a1 in w1, running
// two background subagents.
vi.mock('../../../hooks/conversationSessionsStore', () => {
  const sessions = [{ sessionId: 's1', workspaceId: 'w1', agentId: 'a1', status: 'running', backgroundAgents: 2 }]
  const store = {
    subscribe: () => () => undefined,
    getWorkspaceSnapshot: (workspaceId: string) => (workspaceId === 'w1' ? sessions : []),
  }
  return { conversationSessionsStore: () => store }
})

import { useListedBackgroundAgents } from './useListedSession'

let host: HTMLElement | null = null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})
afterEach(() => {
  host?.remove()
  host = null
})

function countOf(enabled: boolean, listed?: { backgroundAgents?: number }): string {
  function Probe() {
    return <span>{useListedBackgroundAgents('w1', 'a1', enabled, listed)}</span>
  }
  host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  act(() => root.render(<Probe />))
  const text = host.textContent ?? ''
  act(() => root.unmount())
  return text
}

test("a chat of this window's own counts the background subagents in this window's list", () => {
  expect(countOf(true)).toBe('2')
  // Its binding has a `listed` too, which carries no count.
  expect(countOf(true, {})).toBe('2')
})

test('a chat on a paired machine counts the background subagents that its machine lists', () => {
  expect(countOf(true, { backgroundAgents: 3 })).toBe('3')
  expect(countOf(true, { backgroundAgents: 0 }), 'a machine that lists none').toBe('0')
})

test('nothing is counted while the count is not wanted', () => {
  expect(countOf(false)).toBe('0')
  expect(countOf(false, { backgroundAgents: 3 })).toBe('0')
})
