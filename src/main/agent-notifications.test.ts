import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { AgentPhaseEvent } from '../shared/agent-runtime'
import type { AgentNotificationMode } from '../shared/agent-notifications'
import type { ShellNotice } from '../server/shell-bridge/shell-bridge'
import { createAgentNotifier, type ChatLabel, sendTestBanner } from './agent-notifications'

// The OS banner a chat raises when it finishes or waits on the person while
// they are in another app.

function phase(overrides: Partial<AgentPhaseEvent>): AgentPhaseEvent {
  return {
    workspaceId: 'ws-1',
    agentId: 'agent-1',
    executionId: null,
    phase: 'idle',
    previousPhase: 'thinking',
    event: null,
    turnEnd: true,
    turnFailure: false,
    ts: 0,
    pendingWakeupAt: null,
    ...overrides,
  }
}

function harness(
  options: { mode?: AgentNotificationMode; finishedTurns?: boolean; focused?: boolean; label?: ChatLabel | null } = {},
) {
  const shown: ShellNotice[] = []
  const notifier = createAgentNotifier({
    environmentId: 'env-here',
    mode: () => options.mode ?? 'banner',
    finishedTurns: () => options.finishedTurns ?? true,
    isAnyWindowFocused: () => options.focused ?? false,
    chatLabel: () => (options.label === undefined ? { title: 'Pricing page polish' } : options.label),
    show: (notice) => shown.push(notice),
  })
  return { notifier, shown }
}

test('a finished turn raises a silent banner that opens its chat', () => {
  const { notifier, shown } = harness()
  notifier.onAgentPhase(phase({}))
  assert.deepEqual(shown, [
    {
      key: 'chat:env-here\0ws-1\0agent-1',
      title: 'Pricing page polish',
      body: 'Finished.',
      silent: true,
      activate: { kind: 'chat', environmentId: 'env-here', chatId: 'ws-1', agentId: 'agent-1' },
    },
  ])
})

test('an agent stopping to ask says it is waiting', () => {
  const { notifier, shown } = harness()
  notifier.onAgentPhase(phase({ phase: 'awaiting_input', previousPhase: 'tool_use', turnEnd: false }))
  assert.equal(shown[0]?.body, 'Waiting for you.')
})

test('a failed turn says so', () => {
  const { notifier, shown } = harness()
  notifier.onAgentPhase(phase({ turnFailure: true }))
  assert.equal(shown[0]?.body, 'Stopped with an error.')
})

test('with finished turns off, only a chat that waits or failed raises a banner', () => {
  const { notifier, shown } = harness({ finishedTurns: false })
  notifier.onAgentPhase(phase({}))
  assert.equal(shown.length, 0)
  notifier.onAgentPhase(phase({ phase: 'awaiting_input', previousPhase: 'tool_use', turnEnd: false }))
  notifier.onAgentPhase(phase({ turnFailure: true }))
  assert.deepEqual(
    shown.map((notice) => notice.body),
    ['Waiting for you.', 'Stopped with an error.'],
  )
})

test('a chat is known by its title alone, with no agent named in the body', () => {
  const { notifier, shown } = harness({ label: { title: 'Pricing page polish' } })
  notifier.onAgentPhase(phase({}))
  assert.equal(shown[0]?.title, 'Pricing page polish')
  assert.equal(shown[0]?.body, 'Finished.')
})

test('banner and sound plays the sound', () => {
  const { notifier, shown } = harness({ mode: 'banner-sound' })
  notifier.onAgentPhase(phase({}))
  assert.equal(shown[0]?.silent, false)
})

test('nothing is shown with the setting off', () => {
  const { notifier, shown } = harness({ mode: 'off' })
  notifier.onAgentPhase(phase({}))
  assert.equal(shown.length, 0)
})

test('nothing is shown while a Studio window has focus', () => {
  const { notifier, shown } = harness({ focused: true })
  notifier.onAgentPhase(phase({}))
  assert.equal(shown.length, 0)
})

test('a chat the sidebar does not list is never announced', () => {
  const { notifier, shown } = harness({ label: null })
  notifier.onAgentPhase(phase({}))
  assert.equal(shown.length, 0)
})

test('the steps inside a turn, and a question already asked, raise nothing', () => {
  const { notifier, shown } = harness()
  notifier.onAgentPhase(phase({ phase: 'tool_use', turnEnd: false }))
  notifier.onAgentPhase(phase({ phase: 'awaiting_input', previousPhase: 'awaiting_input', turnEnd: false }))
  notifier.onAgentPhase(phase({ workspaceId: null }))
  assert.equal(shown.length, 0)
})

test('a chat on a WSL distribution, an SSH machine or a container opens by its own address, under its own title', () => {
  // The sidebar here does not list it: its record is on its own server.
  const { notifier, shown } = harness({ label: null })
  notifier.onAgentPhase(phase({ machineChat: { environmentId: 'env-wsl', title: 'Fix the parser' } }))
  assert.deepEqual(shown, [
    {
      key: 'chat:env-wsl\0ws-1\0agent-1',
      title: 'Fix the parser',
      body: 'Finished.',
      silent: true,
      activate: { kind: 'chat', environmentId: 'env-wsl', chatId: 'ws-1', agentId: 'agent-1' },
    },
  ])
})

test('a chat elsewhere follows the same rules: untitled, unlisted and while a window has focus', () => {
  const untitled = harness()
  untitled.notifier.onAgentPhase(phase({ machineChat: { environmentId: 'env-wsl', title: '' } }))
  assert.equal(untitled.shown[0]?.title, 'Chat')
  const unlisted = harness()
  unlisted.notifier.onAgentPhase(phase({ machineChat: { environmentId: 'env-wsl', title: null } }))
  assert.equal(unlisted.shown.length, 0)
  const looking = harness({ focused: true })
  looking.notifier.onAgentPhase(phase({ machineChat: { environmentId: 'env-wsl', title: 'Fix the parser' } }))
  assert.equal(looking.shown.length, 0)
})

test('the test banner answers what the system did with it, and does not wait for ever', async () => {
  const banner = (event: 'show' | 'failed' | null) => ({
    once: (name: string, listener: () => void) => void (name === event && queueMicrotask(listener)),
    show: () => {},
  })
  const send = (event: 'show' | 'failed' | null, supported = true) =>
    sendTestBanner({ supported: () => supported, make: () => banner(event), waitMs: 1 })(true)
  assert.deepEqual(await send('show'), { shown: true })
  assert.deepEqual(await send('failed'), { shown: false })
  assert.deepEqual(await send(null), { shown: false })
  assert.deepEqual(await send('show', false), { shown: false })
})
