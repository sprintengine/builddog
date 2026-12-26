import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { PluginCatalogEntry } from '../../../../shared/workspace'
import { shownDefaultAgent, splitAgentRows } from './setupAgents'

function entry(id: string): PluginCatalogEntry {
  return {
    id,
    displayName: id,
    source: 'bundled',
    version: 1,
    binary: id,
    resumeSession: false,
    sessionIdFromCaller: false,
    agentStateCapable: true,
  }
}

const installedHere = (id: string) => ({
  cli: id,
  installed: true,
  resolvedPath: `/usr/local/bin/${id}`,
  version: '1.0.0',
})

test('the common agents come first in their own order, and the rest wait, without the plain terminal', () => {
  const entries = ['zai', 'codex', 'generic-shell', 'muse', 'claude-code', 'cursor'].map(entry)
  const { first, rest } = splitAgentRows(entries, {})
  assert.deepEqual(
    first.map((row) => row.id),
    ['claude-code', 'codex', 'cursor'],
  )
  assert.deepEqual(
    rest.map((row) => row.id),
    ['zai', 'muse'],
  )
})

test('an agent that is already on this computer is shown first even when it is not a common one', () => {
  const entries = ['claude-code', 'muse', 'zai'].map(entry)
  const { first, rest } = splitAgentRows(entries, { muse: installedHere('muse') })
  assert.deepEqual(
    first.map((row) => row.id),
    ['claude-code', 'muse'],
  )
  assert.deepEqual(
    rest.map((row) => row.id),
    ['zai'],
  )
})

test('the agents that were found as the step opened lead, and one that is installed there keeps its place', () => {
  const entries = ['claude-code', 'codex', 'opencode'].map(entry)
  const now = { opencode: installedHere('opencode'), codex: installedHere('codex') }
  assert.deepEqual(
    splitAgentRows(entries, now, ['opencode']).first.map((row) => row.id),
    ['opencode', 'claude-code', 'codex'],
  )
})

test('the default is the pick, else the stored default, else the first installed agent', () => {
  assert.equal(shownDefaultAgent('codex', 'claude-code', ['claude-code', 'codex']), 'codex')
  assert.equal(shownDefaultAgent(null, 'codex', ['claude-code', 'codex']), 'codex')
  // The app's own default is Claude Code; when it is not installed, the first installed one is shown.
  assert.equal(shownDefaultAgent(null, 'claude-code', ['codex', 'cursor']), 'codex')
  assert.equal(shownDefaultAgent('cursor', 'claude-code', ['codex']), 'codex')
  assert.equal(shownDefaultAgent(null, 'claude-code', []), null)
})

test('an agent that rides another agent is not brought forward by being installed', () => {
  const entries = [entry('claude-code'), { ...entry('zai'), hostedVia: 'claude-code' as const }]
  const { first, rest } = splitAgentRows(entries, {
    'claude-code': installedHere('claude-code'),
    zai: installedHere('zai'),
  })
  assert.deepEqual(
    first.map((row) => row.id),
    ['claude-code'],
  )
  assert.deepEqual(
    rest.map((row) => row.id),
    ['zai'],
  )
})
