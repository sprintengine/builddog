// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

vi.mock('../../../studio/terminals', () => import('../../../studio/terminals.double'))

import { resetTerminalsDouble, terminalsDouble } from '../../../studio/terminals.double'
import { publishRemoteChat, resetRemoteChats, type RemoteChatEntry } from './remoteChatRegistry'
import { useChatShells } from './paneChat'

// The terminal keys act on the chat in front's shells where they run. For a
// paired desktop's chat, held here in a layer of its own, those are the
// shells that the desktop's own server lists under the chat's id there,
// whichever window opened them.

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  resetTerminalsDouble()
  resetRemoteChats()
})

const session = (over: Partial<TerminalSessionSnapshot>) =>
  ({
    kind: 'terminal',
    processAlive: true,
    activity: { kind: 'idle', since: 1 },
    ...over,
  }) as TerminalSessionSnapshot

test("a paired chat's shells are the ones its desktop's server lists for the chat there", async () => {
  terminalsDouble.listTerminals = async () => [
    session({ sessionId: 'terminal-a', terminalId: 'a', workspaceId: 'chat-there' }),
    session({ sessionId: 'terminal-b', terminalId: 'b', workspaceId: 'another-chat' }),
    session({ sessionId: 'agent-c', kind: 'agent', workspaceId: 'chat-there' }),
  ]
  const asked: (string | null)[] = []
  const ownTerminalsOn = terminalsDouble.terminalsOn
  terminalsDouble.terminalsOn = (target) => {
    asked.push(target?.route ?? null)
    return ownTerminalsOn(target)
  }
  publishRemoteChat('layer-1', {
    agentId: 'agent-1',
    key: { connectionId: 'pair-1', workspaceId: 'chat-there', agentId: 'agent-1' },
    machineName: 'mac-mini',
  } as RemoteChatEntry)
  let shells: TerminalSessionSnapshot[] = []
  function Probe() {
    shells = useChatShells('layer-1')
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  await vi.waitFor(() => expect(shells.map((shell) => shell.sessionId)).toEqual(['terminal-a']))
  // Asked of the desktop that the pairing reaches, not of this window's own Studio.
  expect(asked).toContain('tailnet:pair-1')
  await act(async () => root.unmount())
})

test('no chat in front has no shells, and asks no machine for any', async () => {
  let asked = 0
  terminalsDouble.listTerminals = async () => {
    asked += 1
    return []
  }
  let shells: TerminalSessionSnapshot[] | null = null
  function Probe() {
    shells = useChatShells(null)
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<Probe />))
  expect(shells).toEqual([])
  expect(asked).toBe(0)
  await act(async () => root.unmount())
})
