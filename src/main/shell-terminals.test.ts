import assert from 'node:assert/strict'
import { test } from 'vitest'

import { SERVER_EVENTS, SERVER_METHODS } from '../server/desktop/server-methods'
import type { TerminalSessionSnapshot } from '../shared/electron-api'
import { createAgentKeepAwake } from './agent-keep-awake'
import { remoteShellTerminals } from './shell-terminals'

// With the Studio server in a process of its own, a prompt the shell is about
// to type to a terminal agent (a tour's) is checked by the server, where the
// terminal and the extensions' hooks run: the shell types what it answers. A
// server that cannot be asked types nothing.
test('out of process, a terminal prompt is hooked by the server that runs the terminal', async () => {
  const calls: Array<{ method: string; params: unknown }> = []
  let answer: () => Promise<unknown> = async () => ({ ok: true, text: 'Why? (checked)' })
  const terminals = remoteShellTerminals({
    on: () => () => undefined,
    call: (async (method: string, params: unknown) => {
      calls.push({ method, params })
      return answer()
    }) as never,
  })
  const tour = { inputKind: 'tour' as const, from: 'studio' as const }
  assert.deepEqual(await terminals.hookPrompt('term-1', 'Why?', tour), { ok: true, text: 'Why? (checked)' })
  assert.deepEqual(calls, [
    { method: SERVER_METHODS.terminalHookPrompt, params: { sessionId: 'term-1', text: 'Why?', hookAs: tour } },
  ])
  answer = () => Promise.reject(new Error('gone'))
  const unreached = await terminals.hookPrompt('term-1', 'Why?', tour)
  assert.equal(unreached.ok, false)
})

/** The shell's terminals, with the server's push of its sessions in hand. */
function pushedTerminals() {
  let push: (payload: unknown) => void = () => undefined
  const terminals = remoteShellTerminals({
    on: (event, listener) => {
      if (event === SERVER_EVENTS.terminalSessions) push = listener
      return () => undefined
    },
    call: (async () => undefined) as never,
  })
  const exits: Array<{ workspaceId?: string; agentId?: string }> = []
  terminals.onAgentExit((agent) => exits.push(agent))
  return { terminals, exits, push: (sessions: TerminalSessionSnapshot[]) => push(sessions) }
}

function agentSession(sessionId: string, extra: Partial<TerminalSessionSnapshot> = {}): TerminalSessionSnapshot {
  return {
    sessionId,
    kind: 'agent',
    processAlive: true,
    workspaceId: 'ws-1',
    agentId: 'agent-1',
    ...extra,
  } as TerminalSessionSnapshot
}

test('an agent whose process ended, or whose terminal was closed, is told once', () => {
  const h = pushedTerminals()
  h.push([agentSession('s-1'), agentSession('s-2', { agentId: 'agent-2' })])
  assert.deepEqual(h.exits, [])
  h.push([agentSession('s-1', { processAlive: false }), agentSession('s-2', { agentId: 'agent-2' })])
  assert.deepEqual(h.exits, [{ workspaceId: 'ws-1', agentId: 'agent-1' }])
  h.push([agentSession('s-1', { processAlive: false })])
  assert.deepEqual(h.exits.slice(1), [{ workspaceId: 'ws-1', agentId: 'agent-2' }])
  h.push([])
  assert.equal(h.exits.length, 2)
})

test('an agent that goes on in another terminal, and a plain terminal that ends, are not told', () => {
  const h = pushedTerminals()
  h.push([agentSession('s-1'), agentSession('plain', { kind: 'terminal', agentId: undefined })])
  h.push([agentSession('s-1', { processAlive: false }), agentSession('s-2')])
  assert.deepEqual(h.exits, [])
})

test('the computer may sleep as soon as the last working terminal agent ends in the middle of its turn', () => {
  const h = pushedTerminals()
  const keepAwake = createAgentKeepAwake({
    blocker: { start: () => 1, stop: () => undefined },
    isEnabled: () => true,
  })
  h.terminals.onAgentExit((agent) => keepAwake.onAgentExit(agent))
  h.push([agentSession('s-1')])
  keepAwake.onAgentPhase({
    workspaceId: 'ws-1',
    agentId: 'agent-1',
    executionId: null,
    phase: 'tool_use',
    previousPhase: null,
    event: null,
    turnEnd: false,
    turnFailure: false,
    ts: 0,
    pendingWakeupAt: null,
  })
  assert.equal(keepAwake.isHolding(), true)
  h.push([agentSession('s-1', { processAlive: false })])
  assert.equal(keepAwake.isHolding(), false)
})
