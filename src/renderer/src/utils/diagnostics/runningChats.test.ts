import { expect, test } from 'vitest'

import type { WorkspaceMemorySample } from '../../../../shared/electron-api'
import type { WorkspaceDiagnosticsRollup } from './aggregateDiagnostics'
import { runningChats } from './runningChats'

const terminals = (workspaceId: string, terminalCount: number, liveTerminalCount: number) =>
  ({ workspaceId, terminalCount, liveTerminalCount }) as WorkspaceDiagnosticsRollup

test('a chat whose terminals have all ended is not one that runs', () => {
  const chats = runningChats({
    workspaces: [terminals('ended', 1, 0), terminals('shell', 2, 1), terminals('agent', 1, 0)],
    memory: new Map([
      ['agent', { workspaceId: 'agent', totalMemoryBytes: 5, becameLiveAt: 1 } as WorkspaceMemorySample],
    ]),
    names: new Map([
      ['ended', 'Ended'],
      ['shell', 'Shell'],
      ['agent', 'Agent'],
    ]),
  })
  expect(chats.map((chat) => chat.name)).toEqual(['Agent', 'Shell'])
  // An agent at work keeps what is known of its terminals.
  expect(chats[0].terminals?.terminalCount).toBe(1)
})
