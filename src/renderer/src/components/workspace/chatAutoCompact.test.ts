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
    projectId?: string
  } = {},
) => ({
  autoCompactEnabled: overrides.autoCompactEnabled ?? null,
  settledAt: overrides.settledAt ?? null,
  ...(overrides.projectId ? { projectId: overrides.projectId } : {}),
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

test('another machine’s chat, open here by its address with no record, reads its machine’s word', () => {
  expect(chatCompactsByItself(null, 'claude-agent', false, true)).toBe(true)
  expect(chatCompactsByItself(null, 'claude-agent', false, 'project')).toBe('project')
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

test('a project’s chat always does, whatever the switches say', () => {
  const project = { autoCompactEnabled: false, projectId: 'p1' }
  expect(chatCompactsByItself(chat(project), 'claude-agent', false)).toBe('project')
  expect(chatCompactsByItself(chat(project), 'codex-agent', false)).toBe(false)
})
