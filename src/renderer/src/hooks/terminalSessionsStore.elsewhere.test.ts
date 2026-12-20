import { afterEach, expect, test, vi } from 'vitest'

vi.mock('../studio/terminals', () => import('../studio/terminals.double'))

import { resetTerminalsDouble, terminalsDouble } from '../studio/terminals.double'
import { terminalSessionsStoreOn } from './terminalSessionsStore'

// Another environment's sessions, such as a paired desktop's, are read off its
// own server's list, one store for each route, which the window's own list
// does not mix with.

afterEach(() => resetTerminalsDouble())

const target = { route: 'tailnet:pair-1', name: 'mac-mini' }

test("a paired desktop's sessions come from its own server, one store for its route", async () => {
  const shell = {
    sessionId: 'terminal-a',
    kind: 'terminal',
    terminalId: 'a',
    workspaceId: 'chat-there',
    processAlive: true,
    activity: { kind: 'idle', since: 1 },
  }
  terminalsDouble.listTerminals = async () => [shell as TerminalSessionSnapshot]
  const store = terminalSessionsStoreOn(target)
  expect(terminalSessionsStoreOn({ ...target })).toBe(store)
  expect(terminalSessionsStoreOn(null)).not.toBe(store)
  const stop = store.subscribeSemantic(() => {})
  await vi.waitFor(() => expect(store.getSemanticSnapshot()).toEqual([shell]))
  expect(store.getWorkspaceSemanticSnapshot('chat-there')).toEqual([shell])
  stop()
  // With no one reading it, it lets go of the list.
  expect(store.getSemanticSnapshot()).toEqual([])
})
