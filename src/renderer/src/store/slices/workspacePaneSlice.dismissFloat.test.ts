import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { WorkspacePaneState } from '../../../../shared/workspace'
import { paneCarrier } from './workspacePaneSlice.test-helper'
import { createWorkspacePaneSlice } from './workspacePaneSlice'
import { takePaneReveal } from '../../components/workspace/pane/paneReveal'

// Closing the floating player: it goes away without coming forward in the
// layout, and the tab is the active one, the one the person was last watching.

const WS = 'ws-dismiss-float'

function carrierWith(paneState: WorkspacePaneState) {
  const carrier = paneCarrier(WS, paneState)
  const slice = createWorkspacePaneSlice((mutator) => mutator(carrier))
  return { slice, pane: () => carrier.chatViews[0].paneState! }
}

const FLOATING: WorkspacePaneState = {
  open: false,
  activeTabId: 'term',
  tabs: [
    { id: 'term', kind: 'terminal', terminalId: 'term-1' },
    { id: 'page', kind: 'browser', url: 'http://localhost:5173/', floating: true },
  ],
}

test('closing the player stops it floating and leaves the agent summary as it was', () => {
  const { slice, pane } = carrierWith(structuredClone(FLOATING))
  slice.dismissPaneTabFloat(WS, 'page')
  assert.equal(pane().tabs.find((tab) => tab.id === 'page')?.floating, undefined)
  assert.equal(pane().open, false)
  assert.equal(pane().tabs.length, 2, 'the tab stays in the strip')
})

test('the closed player becomes the active tab', () => {
  const { slice, pane } = carrierWith(structuredClone(FLOATING))
  slice.dismissPaneTabFloat(WS, 'page')
  assert.equal(pane().activeTabId, 'page')
  slice.setPaneOpen(WS, true)
  assert.equal(pane().activeTabId, 'page')
})

test('closing a tab that is not floating changes nothing', () => {
  const { slice, pane } = carrierWith(structuredClone(FLOATING))
  const before = pane()
  slice.dismissPaneTabFloat(WS, 'term')
  assert.equal(pane(), before)
})

test('floating for an agent and docking again round-trip through the same actions', () => {
  const { slice, pane } = carrierWith({
    open: false,
    activeTabId: 'page',
    tabs: [{ id: 'page', kind: 'browser', url: 'http://localhost:5173/' }],
  })
  slice.setPaneTabFloating(WS, 'page', true)
  assert.equal(pane().tabs[0]?.floating, true)
  assert.equal(pane().open, false)
  takePaneReveal(WS)
  slice.setPaneTabFloating(WS, 'page', false)
  assert.equal(pane().tabs[0]?.floating, undefined)
  assert.equal(takePaneReveal(WS), 'page', 'docked again, the tab comes forward in the layout')
})
