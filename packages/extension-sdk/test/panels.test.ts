// Opening one of your own panels from the worker (`studio.openPanel`): the
// request as Studio reads it, the budget it keeps each extension to, and the
// fake host's side, which holds an extension to the same rules.

import assert from 'node:assert/strict'

import { test } from 'vitest'

import {
  createPanelOpenBudget,
  PANEL_OPEN_ARGS_MAX_BYTES,
  PANEL_OPEN_RATE_LIMIT,
  panelOpenArgsProblem,
  readPanelOpenRequest,
} from '../src/panels.js'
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
  await assert.rejects(
    fake.host.openPanel({ panel: 'settings' }),
    (error: Error & { code?: string }) => error.code === 'invalid_params',
  )
  await assert.rejects(
    fake.host.openPanel({ args: 'x'.repeat(PANEL_OPEN_ARGS_MAX_BYTES) }),
    (error: Error & { code?: string }) => error.code === 'invalid_params',
  )
  await fake.host.openPanel()
  await fake.host.openPanel()
  await assert.rejects(
    fake.host.openPanel(),
    (error: Error & { code?: string; retryAfterMs?: number }) =>
      error.code === 'rate_limited' && error.retryAfterMs === PANEL_OPEN_RATE_LIMIT.refillMs,
  )
  clock += PANEL_OPEN_RATE_LIMIT.refillMs
  assert.deepEqual(await fake.host.openPanel(), { revealed: false })
  assert.equal(fake.undeclared.length, 0)
})
