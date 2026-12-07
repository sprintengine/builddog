import assert from 'node:assert/strict'

import { afterEach, test } from 'vitest'

import {
  hasWaitingPanelOpenArgs,
  offerPanelOpenArgs,
  onPanelOpenArgs,
  prunePanelOpenArgs,
  resetPanelOpenArgs,
  takePanelOpenArgs,
} from './extension-panel-args'

// A panel's argument, kept by the window for the pane tab it was opened in
// until the panel takes it.

afterEach(() => resetPanelOpenArgs())

test('an argument waits for the panel’s hello, which takes it once', () => {
  offerPanelOpenArgs('tab-1', { card: 'c-1' })
  assert.deepEqual(takePanelOpenArgs('tab-1'), { card: 'c-1' })
  // A frame of the same tab drawn again later starts with none.
  assert.equal(takePanelOpenArgs('tab-1'), undefined)
  assert.equal(takePanelOpenArgs('restored-tab'), undefined)
})

test('a running panel that took it keeps nothing waiting, and one not yet greeted leaves it for hello', () => {
  const heard: unknown[] = []
  let greeted = true
  const stop = onPanelOpenArgs('tab-1', (args) => {
    heard.push(args)
    return greeted
  })
  offerPanelOpenArgs('tab-1', { card: 'c-2' })
  offerPanelOpenArgs('tab-1', { card: 'c-2' })
  // The same argument again is heard again: the panel was asked to show it again.
  assert.deepEqual(heard, [{ card: 'c-2' }, { card: 'c-2' }])
  assert.equal(takePanelOpenArgs('tab-1'), undefined)
  greeted = false
  offerPanelOpenArgs('tab-1', { card: 'c-3' })
  assert.deepEqual(takePanelOpenArgs('tab-1'), { card: 'c-3' })
  stop()
})

test('an open without an argument clears one that is still waiting', () => {
  offerPanelOpenArgs('tab-1', { card: 'c-1' })
  offerPanelOpenArgs('tab-1', undefined)
  assert.equal(takePanelOpenArgs('tab-1'), undefined)
})

test('a closed tab’s argument is dropped, and an open tab’s is never made to make way', () => {
  offerPanelOpenArgs('closed', 1)
  offerPanelOpenArgs('open', 2)
  prunePanelOpenArgs((id) => id === 'open')
  assert.equal(takePanelOpenArgs('closed'), undefined)
  assert.equal(hasWaitingPanelOpenArgs(), true)
  assert.equal(takePanelOpenArgs('open'), 2)
  assert.equal(hasWaitingPanelOpenArgs(), false)

  // Past the bound, only tabs that are no longer open make way.
  const open = new Set(['tab-0', 'tab-1'])
  for (let index = 0; index < 70; index += 1) offerPanelOpenArgs(`tab-${index}`, index, (id) => open.has(id))
  assert.equal(takePanelOpenArgs('tab-0'), 0)
  assert.equal(takePanelOpenArgs('tab-1'), 1)
  assert.equal(takePanelOpenArgs('tab-2'), undefined)
  assert.equal(takePanelOpenArgs('tab-69'), 69)
})
