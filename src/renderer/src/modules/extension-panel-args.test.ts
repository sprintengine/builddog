import assert from 'node:assert/strict'

import { afterEach, test } from 'vitest'

import { onPanelOpenArgs, panelOpenArgs, resetPanelOpenArgs, setPanelOpenArgs } from './extension-panel-args'

// A panel's argument, kept by the window for the pane tab it was opened in.

afterEach(() => resetPanelOpenArgs())

test('a tab keeps the last argument it was handed, and a listener hears each one after it starts listening', () => {
  setPanelOpenArgs('tab-1', { card: 'c-1' })
  const heard: unknown[] = []
  const stop = onPanelOpenArgs('tab-1', (args) => heard.push(args))
  setPanelOpenArgs('tab-1', { card: 'c-2' })
  setPanelOpenArgs('tab-1', { card: 'c-2' })
  setPanelOpenArgs('tab-2', 'other tab')
  assert.deepEqual(panelOpenArgs('tab-1'), { card: 'c-2' })
  // The same argument again is heard again: the panel was asked to show it again.
  assert.deepEqual(heard, [{ card: 'c-2' }, { card: 'c-2' }])
  stop()
  setPanelOpenArgs('tab-1', 3)
  assert.equal(heard.length, 2)
})

test('a tab never handed one has none, and old tabs make way for new ones', () => {
  assert.equal(panelOpenArgs('restored-tab'), undefined)
  for (let index = 0; index < 70; index += 1) setPanelOpenArgs(`tab-${index}`, index)
  assert.equal(panelOpenArgs('tab-0'), undefined)
  assert.equal(panelOpenArgs('tab-69'), 69)
})
