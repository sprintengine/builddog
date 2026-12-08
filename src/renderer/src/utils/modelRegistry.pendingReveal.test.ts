import assert from 'node:assert/strict'

import { Model, TabNode, type IJsonModel } from 'flexlayout-react'
import { afterEach, test, vi } from 'vitest'

import { consumePendingAgentReveal, registerModel, revealAgentTabOnMount, unregisterModel } from './modelRegistry'
import { pendingAgentRevealCount, renamePendingAgentReveals } from './pendingAgentReveals'

// A reveal asked for a layer before it mounts waits for its model. Another
// machine's chat is a layer by its view's key until this desktop's copy of it
// arrives, then by the copy's id: the reveal is latched by the view key, so it
// still lands, and one whose layer never mounts does not linger.

const emptyModel = (): Model =>
  Model.fromJson({ global: {}, borders: [], layout: { type: 'row', children: [] } } as IJsonModel)
const agentTabs = (model: Model): string[] => {
  const ids: string[] = []
  model.visitNodes((node) => {
    if (node instanceof TabNode && node.getComponent() === 'agent')
      ids.push(String((node.getConfig() as { agentId?: unknown }).agentId))
  })
  return ids
}

const globals = globalThis as unknown as { window?: unknown }
const hadWindow = 'window' in globals
if (!hadWindow) globals.window = globalThis
afterEach(() => {
  vi.useRealTimers()
})

test('a reveal asked before the layer mounts lands when it mounts under its record id', () => {
  const viewKey = 'env-box-0000000000000001:c-1'
  revealAgentTabOnMount(viewKey, 'agent-1', 'Otter', viewKey)
  // The copy arrived: the layer mounts as the copy's id.
  const model = emptyModel()
  registerModel('c-1', model)
  try {
    consumePendingAgentReveal('c-1', viewKey)
    assert.deepEqual(agentTabs(model), ['agent-1'])
    assert.equal(pendingAgentRevealCount(), 0, 'nothing left waiting')
  } finally {
    unregisterModel('c-1')
  }
})

test('a reveal for a layer that never mounts is dropped, not kept', () => {
  vi.useFakeTimers()
  revealAgentTabOnMount('gone-layer', 'agent-1', 'Otter', 'waiting:ssh:box1|gone')
  assert.equal(pendingAgentRevealCount(), 1)
  vi.advanceTimersByTime(61_000)
  // The next reveal sweeps out what has waited too long.
  revealAgentTabOnMount('other-layer', 'agent-2', 'Heron', 'waiting:ssh:box1|other')
  assert.equal(pendingAgentRevealCount(), 1)
  // And a stale one is not applied if its layer mounts late.
  vi.advanceTimersByTime(61_000)
  const model = emptyModel()
  registerModel('other-layer', model)
  try {
    consumePendingAgentReveal('other-layer', 'waiting:ssh:box1|other')
    assert.deepEqual(agentTabs(model), [])
  } finally {
    unregisterModel('other-layer')
  }
})

test('a reveal latched under a waiting key lands after the view is placed at its address before mounting', () => {
  const waiting = 'waiting:tailnet:desk-b|c-2'
  const loser = 'waiting:ssh:box1|c-2'
  const address = 'env-desk-b-00000000000001:c-2'
  revealAgentTabOnMount(waiting, 'agent-1', 'Otter', waiting)
  revealAgentTabOnMount(loser, 'agent-9', 'Wren', loser)
  // The route answered: one view kept at the address, the other merged into it.
  renamePendingAgentReveals({ [waiting]: { address, kept: true }, [loser]: { address, kept: false } })
  const model = emptyModel()
  registerModel(address, model)
  try {
    consumePendingAgentReveal(address, address)
    assert.deepEqual(agentTabs(model), ['agent-1'], "the kept view's reveal reaches the placed view")
    assert.equal(pendingAgentRevealCount(), 0)
  } finally {
    unregisterModel(address)
  }
})
