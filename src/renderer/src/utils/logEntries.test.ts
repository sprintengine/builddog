import { expect, test } from 'vitest'

import type { AppNotification } from '../../../shared/workspace'
import {
  failureToastFor,
  filterLogEntries,
  logCopyAllText,
  logCounts,
  logEntryCopyText,
  logEntryWhere,
  logLevelName,
  logSourceName,
  onLogEntryRequested,
  requestLogEntry,
  takeRequestedLogEntry,
} from './logEntries'

// Settings ▸ Log and the failure toast read the window's own list of errors
// and warnings, the list the bell read before it was removed.

function entry(over: Partial<AppNotification> = {}): AppNotification {
  return {
    id: 'e-1',
    timestamp: '2026-12-04T14:02:00.000Z',
    level: 'error',
    source: 'workspace',
    title: 'Could not push agent/chat-2efh',
    message: 'The remote rejected it.',
    read: false,
    ...over,
  }
}

test('the filters and their counts', () => {
  const entries = [entry({ id: 'a' }), entry({ id: 'b', level: 'warning' }), entry({ id: 'c' })]
  expect(logCounts(entries)).toEqual({ all: 3, error: 2, warning: 1 })
  expect(filterLogEntries(entries, 'all').map((e) => e.id)).toEqual(['a', 'b', 'c'])
  expect(filterLogEntries(entries, 'error').map((e) => e.id)).toEqual(['a', 'c'])
  expect(filterLogEntries(entries, 'warning').map((e) => e.id)).toEqual(['b'])
})

test('a row says where it came from in a word, and an extension by its own name', () => {
  expect(logSourceName(entry({ source: 'terminal' }))).toBe('Terminal')
  expect(logSourceName(entry({ source: 'marketplace' }))).toBe('Plugins')
  expect(logSourceName(entry({ source: 'module', sourceModule: { id: 'acme.notes', name: 'Release notes' } }))).toBe(
    'Release notes',
  )
  expect(logLevelName('error')).toBe('Error')
  expect(logLevelName('warning')).toBe('Warning')
  expect(logEntryWhere(entry({ workspaceName: 'Rebrand product' }))).toBe('Rebrand product')
  expect(logEntryWhere(entry())).toBeNull()
})

test('copying a row takes its words and where it happened, never a returned message', () => {
  const text = logEntryCopyText(
    entry({
      details: 'exit code 1',
      workspaceName: 'Rebrand product',
      sessionId: 'sid-1',
      returnedPrompt: 'the person wrote this',
    }),
  )
  expect(text).toContain('[ERROR] 2026-12-04T14:02:00.000Z Could not push agent/chat-2efh')
  expect(text).toContain('The remote rejected it.')
  expect(text).toContain('exit code 1')
  expect(text).toContain('Chat: Rebrand product')
  expect(text).toContain('Session: sid-1')
  expect(text).not.toContain('the person wrote this')
  expect(
    logCopyAllText([entry({ id: 'a', title: 'One' }), entry({ id: 'b', title: 'Two' })]).split('\n\n'),
  ).toHaveLength(2)
})

test('a failure gets a toast with Open the log, and pressing it takes the toast down first', () => {
  const calls: string[] = []
  const toast = failureToastFor(entry({ details: 'raw output' }), {
    onScreenWorkspaceId: null,
    openLog: (entryId) => calls.push(`open-log:${entryId}`),
    dismiss: (id) => calls.push(`dismiss:${id}`),
  })
  expect(toast).toMatchObject({
    tone: 'error',
    title: 'Could not push agent/chat-2efh',
    description: 'The remote rejected it.',
    detail: 'raw output',
  })
  expect(toast?.actions?.map((action) => action.label)).toEqual(['Open the log'])
  toast?.actions?.[0].run()
  expect(calls).toEqual([`dismiss:${toast?.id}`, 'open-log:e-1'])
})

test('an agent’s failure in a chat this window can show offers the chat, and the log otherwise', () => {
  const opened: string[] = []
  const context = {
    onScreenWorkspaceId: null,
    openLog: () => {},
    openChat: (workspaceId: string) => (workspaceId === 'ws-1' ? () => opened.push(workspaceId) : null),
    dismiss: () => {},
  }
  const toast = failureToastFor(entry({ workspaceId: 'ws-1', agentId: 'agent-1' }), context)
  expect(toast?.actions?.map((action) => action.label)).toEqual(['Open chat'])
  toast?.actions?.[0].run()
  expect(opened).toEqual(['ws-1'])
  const elsewhere = failureToastFor(entry({ workspaceId: 'ws-9', agentId: 'agent-1' }), context)
  expect(elsewhere?.actions?.map((action) => action.label)).toEqual(['Open the log'])
})

test('the same failure again replaces its toast; a different one does not', () => {
  const context = { onScreenWorkspaceId: null, openLog: () => {}, dismiss: () => {} }
  const first = failureToastFor(entry({ id: 'a' }), context)
  const again = failureToastFor(entry({ id: 'b' }), context)
  const other = failureToastFor(entry({ id: 'c', title: 'Sign-in did not open', source: 'auth' }), context)
  expect(first?.id).toBe(again?.id)
  expect(other?.id).not.toBe(first?.id)
  // Two chats whose agents share a name fail with the same title: two toasts.
  const inOne = failureToastFor(entry({ id: 'd', workspaceId: 'ws-1', agentId: 'a-1' }), context)
  const inOther = failureToastFor(entry({ id: 'e', workspaceId: 'ws-2', agentId: 'a-2' }), context)
  expect(inOne?.id).not.toBe(inOther?.id)
})

test('no toast for a warning, a returned message, or a failure the chat on screen already shows', () => {
  const context = { onScreenWorkspaceId: 'ws-1', openLog: () => {}, dismiss: () => {} }
  expect(failureToastFor(entry({ level: 'warning' }), context)).toBeNull()
  expect(failureToastFor(entry({ returnedPrompt: 'hi', workspaceId: 'ws-2', agentId: 'a' }), context)).toBeNull()
  expect(failureToastFor(entry({ workspaceId: 'ws-1', agentId: 'agent-1' }), context)).toBeNull()
  // Another chat's agent failing, or a failure about the chat on screen that
  // no agent of it shows (moving it to a new window), still says so.
  expect(failureToastFor(entry({ workspaceId: 'ws-2', agentId: 'agent-1' }), context)).not.toBeNull()
  expect(failureToastFor(entry({ workspaceId: 'ws-1' }), context)).not.toBeNull()
})

test('a request for a log row is taken once, and heard by a page already open', () => {
  let heard = 0
  const stop = onLogEntryRequested(() => (heard += 1))
  requestLogEntry('e-7')
  expect(heard).toBe(1)
  expect(takeRequestedLogEntry()).toBe('e-7')
  expect(takeRequestedLogEntry()).toBeNull()
  stop()
})
