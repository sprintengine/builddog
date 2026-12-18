// A usage-limit provider's worker method: what it answers, which BuildDog
// holds to its shape, and the registration that answers a handler's result
// or its thrown error as a refusal with its words.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import { USAGE_LIMITS_PROVIDER_FAILED, usageLimitsProviderMethods, usageLimitsReadResultProblem } from '../src/index'

const daily = {
  id: 'daily',
  label: 'Daily tokens',
  usedPercent: 62,
  resetsAt: 1_797_600_000_000,
  durationMs: 86_400_000,
}

test('a reading names a runtime that it covers, and holds its windows to their shape', () => {
  assert.equal(usageLimitsReadResultProblem({ limits: [] }), null)
  assert.equal(
    usageLimitsReadResultProblem({ limits: [{ runtime: 'claude-code', plan: 'Team', windows: [daily] }] }),
    null,
  )
  // A share may pass 100, and a window may say where it stands without one.
  assert.equal(
    usageLimitsReadResultProblem({
      limits: [
        {
          runtime: 'codex',
          windows: [
            { ...daily, usedPercent: 120 },
            { id: 'week', label: 'Week', usedPercent: null, status: 'rejected' },
          ],
        },
      ],
    }),
    null,
  )
  assert.match(usageLimitsReadResultProblem(null)!, /"limits"/)
  assert.match(usageLimitsReadResultProblem({ limits: [{ runtime: 'gemini', windows: [] }] })!, /runtime/)
  // Only the runtimes that extension.json lists.
  assert.match(
    usageLimitsReadResultProblem({ limits: [{ runtime: 'codex', windows: [] }] }, ['claude-code'])!,
    /does not list/,
  )
  assert.match(
    usageLimitsReadResultProblem({
      limits: [
        { runtime: 'codex', windows: [] },
        { runtime: 'codex', windows: [] },
      ],
    })!,
    /has a reading already/,
  )
  const windowProblem = (window: unknown) =>
    usageLimitsReadResultProblem({ limits: [{ runtime: 'claude-code', windows: [window] }] })
  assert.match(windowProblem({ ...daily, id: 'Daily tokens' })!, /\.id/)
  assert.match(windowProblem({ ...daily, label: '' })!, /\.label/)
  assert.match(windowProblem({ ...daily, usedPercent: -1 })!, /\.usedPercent/)
  assert.match(windowProblem({ ...daily, resetsAt: 'midnight' })!, /\.resetsAt/)
  assert.match(windowProblem({ ...daily, status: 'blocked' })!, /\.status/)
  assert.match(
    usageLimitsReadResultProblem({ limits: [{ runtime: 'claude-code', windows: [daily, daily] }] })!,
    /used twice/,
  )
})

test("the registration answers the handler's reading, or its error as a refusal with its words", async () => {
  const methods = usageLimitsProviderMethods({
    read: () => ({ limits: [{ runtime: 'claude-code', windows: [daily] }] }),
  })
  assert.deepEqual(Object.keys(methods), ['readUsageLimits'])
  const method = methods.readUsageLimits!
  assert.equal(method.access, 'read')
  assert.deepEqual(method.params(undefined), { ok: true, params: {} })
  const context = { clientId: 'owner' } as Parameters<typeof method.handler>[1]
  assert.deepEqual(await method.handler({}, context), {
    ok: true,
    result: { limits: [{ runtime: 'claude-code', windows: [daily] }] },
  })
  const failing = usageLimitsProviderMethods(
    {
      read: async () => {
        throw new Error('The quota service is down.')
      },
    },
    { read: 'quota.read' },
  )['quota.read']!
  assert.deepEqual(await failing.handler({}, context), {
    ok: false,
    code: USAGE_LIMITS_PROVIDER_FAILED,
    message: 'The quota service is down.',
  })
})
