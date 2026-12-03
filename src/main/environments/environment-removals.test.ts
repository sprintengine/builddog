import assert from 'node:assert/strict'

import { test } from 'vitest'

import type { EnvironmentRoute } from '../../../packages/studio-protocol/src/environment'
import type { KnownEnvironment } from './environment-registry'
import { createEnvironmentRemovals, type EnvironmentRemoval } from './environment-removals'

// Which Studios a removed route takes with it is decided where every route is
// known: a Studio goes only when its last route does.

const BOX = 'env-build-box-0000000001'
const DESK = 'env-desk-b-00000000000001'
const sshBox: EnvironmentRoute = { kind: 'ssh', machine: 'build-box' }
const tailnetBox: EnvironmentRoute = { kind: 'tailnet', connection: 'tnc_box' }
const desk: EnvironmentRoute = { kind: 'tailnet', connection: 'tnc_desk_b' }

const known = (environmentId: string, ...routes: EnvironmentRoute[]) =>
  ({ environmentId, routes }) as unknown as KnownEnvironment

function harness(listed: KnownEnvironment[], remembered: Record<string, string> = {}) {
  const delivered: EnvironmentRemoval[] = []
  let list = listed
  const removals = createEnvironmentRemovals({
    environments: {
      list: () => list,
      rememberedEnvironmentOfRoute: (route) =>
        (remembered[
          route.kind === 'ssh'
            ? `ssh:${route.machine}`
            : route.kind === 'tailnet'
              ? `tailnet:${route.connection}`
              : route.kind
        ] ?? null) as never,
    },
    deliver: async (removal) => void delivered.push(removal),
  })
  return {
    removals,
    named: () => delivered.map((each) => [each.route, each.environmentIds]),
    setList: (next: KnownEnvironment[]) => void (list = next),
  }
}

test('a Studio goes with its last route, and not while another route reaches it', () => {
  const h = harness([known(BOX, sshBox, tailnetBox), known(DESK, desk)])
  h.removals.removed(desk, DESK)
  h.removals.removed(sshBox, BOX)
  assert.deepEqual(h.named(), [
    ['tailnet:tnc_desk_b', [DESK]],
    ['ssh:build-box', []],
  ])
})

test('a list behind two removals in a row still lets the Studio go with the second', () => {
  // Neither removal has reached the list yet: it still names both routes.
  const h = harness([known(BOX, sshBox, tailnetBox)])
  h.removals.removed(sshBox, BOX)
  h.removals.removed(tailnetBox, BOX)
  assert.deepEqual(h.named(), [
    ['ssh:build-box', []],
    ['tailnet:tnc_box', [BOX]],
  ])
})

test('a list that no longer names the route, or names nothing yet, still lets its Studio go', () => {
  const h = harness([])
  h.removals.removed(desk, DESK)
  assert.deepEqual(h.named(), [['tailnet:tnc_desk_b', [DESK]]])
})

test('a route removed again after it came back is judged afresh', () => {
  const h = harness([known(BOX, sshBox, tailnetBox)])
  h.removals.removed(sshBox, BOX)
  // The list catches up, and later the same route is added again.
  h.setList([known(BOX, tailnetBox)])
  h.removals.removed(desk, null)
  h.setList([known(BOX, sshBox, tailnetBox)])
  h.removals.removed(tailnetBox, BOX)
  assert.deepEqual(h.named().at(-1), ['tailnet:tnc_box', []], 'the box is still reached over SSH')
})

test('a route whose record never said its Studio is named by what the registry remembers it answered as', () => {
  const h = harness([], { 'ssh:build-box': BOX })
  h.removals.removed(sshBox, null)
  assert.deepEqual(h.named(), [['ssh:build-box', [BOX]]])
})

test('a removal made while the Studio is restarting is handed over once it serves again, under the same id', async () => {
  const listeners: Array<() => void> = []
  const delivered: EnvironmentRemoval[] = []
  let serving = false
  const removals = createEnvironmentRemovals({
    environments: { list: () => [], rememberedEnvironmentOfRoute: () => null },
    deliver: async (removal) => {
      if (!serving) throw new Error('The server is restarting.')
      delivered.push(removal)
    },
    onServing: (listener) => {
      listeners.push(listener)
      return () => undefined
    },
  })
  removals.removed(sshBox, BOX)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(delivered.length, 0, 'not taken while the Studio is away')
  serving = true
  for (const listener of listeners) listener()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(
    delivered.map((each) => [each.route, each.environmentIds]),
    [['ssh:build-box', [BOX]]],
  )
  // Taken: a later restart hands nothing over again.
  for (const listener of listeners) listener()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(delivered.length, 1)
})
