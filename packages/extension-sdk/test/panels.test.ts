// Opening one of your own panels from the worker (`studio.openPanel`): the
// request as Studio reads it, the budget it keeps each extension to, and the
// fake host's side, which holds an extension to the same rules.

import assert from 'node:assert/strict'

import { test } from 'vitest'

import {
  createPanelOpenBudget,
  createPanelOpenBudgets,
  PANEL_OPEN_ARGS_MAX_BYTES,
  PANEL_OPEN_ARGS_MAX_DEPTH,
  PANEL_OPEN_RATE_LIMIT,
  panelOpenArgsProblem,
  readPanelOpenRequest,
} from '../src/panels.js'
import * as sdk from '../src/index.js'
import { createFakeMainHost } from '../src/testing.js'

test('a request reads as at most a panel, a workspace and an argument', () => {
  assert.deepEqual(readPanelOpenRequest(undefined), { ok: true, request: {} })
  assert.deepEqual(readPanelOpenRequest({ panel: 'board', workspaceId: 'ws-1', args: { id: 3 } }), {
    ok: true,
    request: { panel: 'board', workspaceId: 'ws-1', args: { id: 3 } },
  })
  assert.equal(readPanelOpenRequest({ moduleId: 'acme.other' }).ok, false)
  assert.equal(readPanelOpenRequest({ panel: 7 }).ok, false)
  assert.equal(readPanelOpenRequest([]).ok, false)
})

test('an argument is JSON of at most 8 KiB, counted in UTF-8 bytes', () => {
  assert.equal(panelOpenArgsProblem(null), null)
  assert.equal(panelOpenArgsProblem({ ids: [1, 2, 3] }), null)
  // Two quotes and the text: exactly the limit fits.
  assert.equal(panelOpenArgsProblem('x'.repeat(PANEL_OPEN_ARGS_MAX_BYTES - 2)), null)
  assert.match(panelOpenArgsProblem('x'.repeat(PANEL_OPEN_ARGS_MAX_BYTES - 1)) ?? '', /8192/u)
  // Each of these takes three bytes in UTF-8.
  assert.notEqual(panelOpenArgsProblem('€'.repeat(3000)), null)
  assert.match(panelOpenArgsProblem({ at: new Map() }) ?? '', /args\.at is a Map/u)
  assert.match(panelOpenArgsProblem(Number.NaN) ?? '', /NaN/u)
})

test('the size is measured first, then the depth, and only then whether it is JSON through and through', () => {
  // Thousands of NaN read as null in JSON text: too large, before any one of them is looked at.
  assert.match(panelOpenArgsProblem(Array.from({ length: 5000 }, () => Number.NaN)) ?? '', /bytes as JSON/u)
  let nested: unknown = 1
  for (let level = 0; level < PANEL_OPEN_ARGS_MAX_DEPTH; level += 1) nested = [nested]
  assert.equal(panelOpenArgsProblem(nested), null)
  assert.match(panelOpenArgsProblem([nested]) ?? '', /nests deeper than 32/u)
  const loop: Record<string, unknown> = {}
  loop.self = loop
  assert.match(panelOpenArgsProblem(loop) ?? '', /not JSON/u)
})

test('one budget for each extension, whichever way its panels are opened', () => {
  const budgets = createPanelOpenBudgets(() => 0)
  for (let index = 0; index < PANEL_OPEN_RATE_LIMIT.burst; index += 1) assert.equal(budgets.take('acme.notes').ok, true)
  assert.equal(budgets.take('acme.notes').ok, false)
  assert.equal(budgets.take('acme.other').ok, true)
})

test('the budget is a burst, then one more each refill, and a full budget saves nothing up', () => {
  let clock = 0
  const budget = createPanelOpenBudget(() => clock)
  for (let index = 0; index < PANEL_OPEN_RATE_LIMIT.burst; index += 1) assert.deepEqual(budget.take(), { ok: true })
  assert.deepEqual(budget.take(), { ok: false, retryAfterMs: PANEL_OPEN_RATE_LIMIT.refillMs })
  clock += 4_000
  assert.deepEqual(budget.take(), { ok: false, retryAfterMs: PANEL_OPEN_RATE_LIMIT.refillMs - 4_000 })
  clock += 6_000
  assert.deepEqual(budget.take(), { ok: true })
  assert.equal(budget.take().ok, false)
  // A long quiet spell fills the budget, and no more than full.
  clock += 10 * 60_000
  for (let index = 0; index < PANEL_OPEN_RATE_LIMIT.burst; index += 1) assert.equal(budget.take().ok, true)
  assert.equal(budget.take().ok, false)
})

test('the fake host records each open, resolves the first panel, and keeps to the host’s rules', async () => {
  let clock = 0
  const fake = createFakeMainHost({
    now: () => clock,
    manifest: { id: 'notes', contributes: { panels: [{ id: 'board' }, { id: 'archive' }] } },
  })
  assert.deepEqual(await fake.host.openPanel({ workspaceId: 'ws-app', args: { note: 'n-1' } }), { revealed: true })
  fake.revealPanels = false
  assert.deepEqual(await fake.host.openPanel({ panel: 'archive' }), { revealed: false })
  assert.deepEqual(fake.panelOpens, [
    { panel: 'board', workspaceId: 'ws-app', args: { note: 'n-1' } },
    { panel: 'archive' },
  ])
  // As the host does, a refused panel or argument still spends an open.
  await assert.rejects(
    fake.host.openPanel({ panel: 'settings' }),
    (error: Error & { code?: string }) => error.code === 'invalid_params',
  )
  await assert.rejects(
    fake.host.openPanel({ args: 'x'.repeat(PANEL_OPEN_ARGS_MAX_BYTES) }),
    (error: Error & { code?: string }) => error.code === 'invalid_params',
  )
  await assert.rejects(
    fake.host.openPanel(),
    (error: Error & { code?: string; retryAfterMs?: number }) =>
      error.code === 'rate_limited' && error.retryAfterMs === PANEL_OPEN_RATE_LIMIT.refillMs,
  )
  clock += PANEL_OPEN_RATE_LIMIT.refillMs
  assert.deepEqual(await fake.host.openPanel(), { revealed: false })
  assert.equal(fake.undeclared.length, 0)
})

test('the SDK exports the shapes and the limits, and none of the host’s own checks', () => {
  assert.equal(sdk.PANEL_OPEN_ARGS_MAX_BYTES, PANEL_OPEN_ARGS_MAX_BYTES)
  assert.equal(sdk.PANEL_OPEN_ARGS_MAX_DEPTH, PANEL_OPEN_ARGS_MAX_DEPTH)
  for (const name of ['panelOpenArgsProblem', 'readPanelOpenRequest', 'jsonValueProblem'])
    assert.equal(name in sdk, false, name)
})
