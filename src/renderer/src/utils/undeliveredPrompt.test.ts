import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { TerminalPromptUndelivered } from '../../../shared/electron-api'
import { returnedPromptOf, undeliveredPromptEntry, undeliveredPromptNotice } from './undeliveredPrompt'

const displayName = (cli: string): string => ({ 'kimi-code': 'Kimi Code', grok: 'Grok Build' })[cli] ?? cli

function event(overrides: Partial<TerminalPromptUndelivered> = {}): TerminalPromptUndelivered {
  return {
    sessionId: 'sid',
    workspaceId: 'ws-1',
    agentId: 'agent-1',
    agentName: 'Iris',
    cli: 'kimi-code',
    text: 'Refactor the parser\nand keep the tests green',
    reason: 'exited',
    ...overrides,
  }
}

test('the notice names the agent and says why nothing was typed, for every reason', () => {
  const exited = undeliveredPromptNotice(event(), displayName)
  assert.equal(exited.title, 'Iris did not get your first message')
  assert.match(exited.message, /^Kimi Code exited before it was ready/)
  assert.match(exited.message, /Copy message/)

  assert.match(undeliveredPromptNotice(event({ reason: 'not-ready' }), displayName).message, /message box in time/)
  assert.match(undeliveredPromptNotice(event({ reason: 'write-failed' }), displayName).message, /stopped taking input/)

  const unnamed = undeliveredPromptNotice(event({ agentName: undefined }), displayName)
  assert.equal(unnamed.title, 'Kimi Code did not get your first message')
})

test('the log row keeps the message exactly as written, and names where it came from', () => {
  const at = new Date('2026-09-24T12:00:00Z')
  const entry = undeliveredPromptEntry(event(), undeliveredPromptNotice(event(), displayName), at, 'n-1')
  assert.deepEqual(entry, {
    id: 'n-1',
    timestamp: '2026-09-24T12:00:00.000Z',
    level: 'error',
    source: 'terminal',
    title: 'Iris did not get your first message',
    message: undeliveredPromptNotice(event(), displayName).message,
    returnedPrompt: 'Refactor the parser\nand keep the tests green',
    sessionId: 'sid',
    workspaceId: 'ws-1',
    agentId: 'agent-1',
  })
})

test('the message goes to the chat it was written for, under the log row id', () => {
  const notice = undeliveredPromptNotice(event(), displayName)
  assert.equal(notice.reason, 'Kimi Code exited before it was ready; nothing was typed.')
  assert.match(notice.toastDescription, /kept in its chat/)
  const entry = undeliveredPromptEntry(event(), notice, new Date('2026-09-24T12:00:00Z'), 'n-1')
  assert.deepEqual(returnedPromptOf(event(), notice, entry), {
    id: 'n-1',
    workspaceId: 'ws-1',
    agentId: 'agent-1',
    title: 'Iris did not get your first message',
    reason: 'Kimi Code exited before it was ready; nothing was typed.',
    text: 'Refactor the parser\nand keep the tests green',
    at: '2026-09-24T12:00:00.000Z',
  })
})

test('a message that names no agent has only its log row, and the toast says so', () => {
  const orphan = event({ workspaceId: undefined, agentId: undefined })
  const notice = undeliveredPromptNotice(orphan, displayName)
  assert.match(notice.toastDescription, /Settings ▸ Log/)
  assert.equal(returnedPromptOf(orphan, notice, undeliveredPromptEntry(orphan, notice)), null)
})
