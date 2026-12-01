import { expect, test } from 'vitest'

import { chatCompactsByItself, usePairedAutoCompactStore } from './chatAutoCompact'

// Whether a chat compacts by itself, as its marks read it: the chat's own
// switch, else the app-wide default; a paired machine's word for its own
// chats; never for a chat that is not Claude's or is settled, as main's
// runner passes those over.

const chat = (
  overrides: {
    autoCompactEnabled?: boolean | null
    settledAt?: number | null
    remote?: boolean
    on?: 'ssh' | 'wsl'
  } = {},
) => ({
  autoCompactEnabled: overrides.autoCompactEnabled ?? null,
  settledAt: overrides.settledAt ?? null,
  ...(overrides.remote ? { remoteOrigin: { connectionId: 'c', machineName: 'mac-mini' } as never } : {}),
  ...(overrides.on ? { environment: { kind: overrides.on, id: `${overrides.on}-1`, label: 'build-box' } } : {}),
})

test('a chat that left the switch unset follows the default', () => {
  expect(chatCompactsByItself(chat(), 'claude-agent', true)).toBe(true)
  expect(chatCompactsByItself(chat(), 'claude-agent', false)).toBe(false)
})

test('a chat’s own choice beats the default either way', () => {
  expect(chatCompactsByItself(chat({ autoCompactEnabled: false }), 'claude-agent', true)).toBe(false)
  expect(chatCompactsByItself(chat({ autoCompactEnabled: true }), 'claude-agent', false)).toBe(true)
})

test('only a Claude chat that is not settled compacts by itself', () => {
  expect(chatCompactsByItself(chat({ autoCompactEnabled: true }), 'codex-agent', true)).toBe(false)
  expect(chatCompactsByItself(chat({ autoCompactEnabled: true }), null, true)).toBe(false)
  expect(chatCompactsByItself(chat({ autoCompactEnabled: true, settledAt: 1 }), 'claude-agent', true)).toBe(false)
  expect(chatCompactsByItself(null, 'claude-agent', true)).toBe(false)
})

test('a paired machine’s chat reads that machine’s switch, never this one’s default', () => {
  expect(chatCompactsByItself(chat({ remote: true }), 'claude-agent', true)).toBe(false)
  expect(chatCompactsByItself(chat({ remote: true }), 'claude-agent', false, true)).toBe(true)
  expect(chatCompactsByItself(chat({ remote: true, autoCompactEnabled: true }), 'claude-agent', true, false)).toBe(
    false,
  )
  expect(chatCompactsByItself(chat({ remote: true }), 'codex-agent', true, true)).toBe(false)
})

test('an SSH machine’s or WSL distribution’s chat reads that machine’s switch, never this one’s default', () => {
  for (const on of ['ssh', 'wsl'] as const) {
    // This computer's default on, the machine's switch off: off.
    expect(chatCompactsByItself(chat({ on }), 'claude-agent', true, false)).toBe(false)
    // This computer's default off, the machine's switch on: on.
    expect(chatCompactsByItself(chat({ on }), 'claude-agent', false, true)).toBe(true)
    // The record's own copy of the switch is not the machine's word.
    expect(chatCompactsByItself(chat({ on, autoCompactEnabled: true }), 'claude-agent', true, false)).toBe(false)
    // A machine that does not say leaves it off.
    expect(chatCompactsByItself(chat({ on }), 'claude-agent', true, null)).toBe(false)
  }
})

test('a chat open here by its address alone, with no record, reads its machine’s word', () => {
  expect(chatCompactsByItself(null, 'claude-agent', false, true)).toBe(true)
  expect(chatCompactsByItself(undefined, 'claude-agent', true, false)).toBe(false)
  expect(chatCompactsByItself(null, 'claude-agent', true, null)).toBe(false)
  expect(chatCompactsByItself(null, 'codex-agent', true, true)).toBe(false)
})

test('the paired switches are published only when they change', () => {
  const { publish } = usePairedAutoCompactStore.getState()
  publish(new Map([['ws-1', true]]))
  const first = usePairedAutoCompactStore.getState().byWorkspace
  publish(new Map([['ws-1', true]]))
  expect(usePairedAutoCompactStore.getState().byWorkspace).toBe(first)
  publish(new Map([['ws-1', false]]))
  expect(usePairedAutoCompactStore.getState().byWorkspace.get('ws-1')).toBe(false)
})
