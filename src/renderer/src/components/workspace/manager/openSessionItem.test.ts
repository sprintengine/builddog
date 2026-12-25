import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { SessionItem } from '../topbar/SessionsPopover'
import { openSessionItem, type OpenSessionHost } from './openSessionItem'

beforeEach(() => {
  vi.stubGlobal('requestAnimationFrame', (run: () => void) => run())
})
afterEach(() => vi.unstubAllGlobals())

const row = (patch: Partial<SessionItem>): SessionItem =>
  ({
    group: { kind: 'workspace', id: 'ws', label: 'Chat', workspace: { id: 'ws', agents: { 'agent-1': {} } } },
    kind: 'agent',
    transport: 'terminal',
    agentId: 'agent-1',
    terminalId: null,
    label: 'Fix the build',
    cli: 'claude',
    sessionId: 'session-1',
    ...patch,
  }) as SessionItem

function host(processAlive: boolean) {
  return {
    terminalStatus: vi.fn(async () => ({ processAlive })),
    forgetSession: vi.fn(),
    updateAgent: vi.fn(),
    resumeCapabilities: () => undefined,
    showWorkspace: vi.fn(),
    focusAgentTab: vi.fn(() => true),
    focusTerminalTab: vi.fn(() => true),
  } satisfies OpenSessionHost
}

test('a chat agent opens without asking the terminal runtime, which knows no such session', async () => {
  const calls = host(false)
  await openSessionItem(row({ transport: 'conversation' }), calls)
  expect(calls.showWorkspace).toHaveBeenCalledWith('ws')
  expect(calls.focusAgentTab).toHaveBeenCalledWith('ws', 'agent-1', 'Fix the build')
  expect(calls.terminalStatus).not.toHaveBeenCalled()
  expect(calls.updateAgent).not.toHaveBeenCalled()
})

test('a live terminal opens on its tab', async () => {
  const calls = host(true)
  await openSessionItem(row({ kind: 'terminal', agentId: null, terminalId: 'shell' }), calls)
  expect(calls.showWorkspace).toHaveBeenCalledWith('ws')
  expect(calls.focusTerminalTab).toHaveBeenCalledWith('ws', 'shell', 'Fix the build')
})

test('a terminal agent whose process is gone leaves the list and resets its launch flags', async () => {
  const calls = host(false)
  await openSessionItem(row({}), calls)
  expect(calls.forgetSession).toHaveBeenCalledWith('session-1')
  expect(calls.updateAgent).toHaveBeenCalledWith('ws', 'agent-1', {
    cliStartRequested: false,
    cliHasLaunched: false,
    cliOnboardingPromptSent: false,
  })
  expect(calls.showWorkspace).not.toHaveBeenCalled()
})
