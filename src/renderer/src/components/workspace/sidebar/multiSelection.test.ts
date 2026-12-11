import assert from 'node:assert/strict'
import {
  collapseSelectionTo,
  effectiveSelection,
  extendSelectionTo,
  isMultiSelectionActive,
  pruneSelection,
  toggleSelection,
  EMPTY_MULTI_SELECTION,
  type MultiSelection,
} from './multiSelection'
import { test } from 'vitest'

test('multiSelection', async () => {
  // The pure selection model behind the sidebar's bulk selection:
  // plain, cmd and shift click semantics, range stepping, and pruning when
  // rows leave the list. The React wiring lives in sidebarBulkSelection.ts.

  const ORDER = ['a1', 'a2', 'a3', 'a4', 'b1', 'b2']

  function keys(state: MultiSelection): string[] {
    return [...(state.keys ?? [])].sort()
  }

  // ── plain click collapses to single ─────────────────────────────────────────
  {
    const state = collapseSelectionTo('a2')
    assert.equal(state.keys, null, 'plain click leaves multi mode')
    assert.equal(state.anchorKey, 'a2', 'plain click anchors the clicked row')
    assert.deepEqual([...effectiveSelection(state, 'a2')], ['a2'], 'single mode selects the cursor row alone')
    assert.equal(isMultiSelectionActive(state), false)
  }

  // ── cmd-click toggles, starting from the cursor row ─────────────────────────
  {
    let state = EMPTY_MULTI_SELECTION
    state = toggleSelection(state, 'a1', 'a3')
    assert.deepEqual(keys(state), ['a1', 'a3'], 'first toggle keeps the cursor row selected')
    assert.equal(state.anchorKey, 'a3', 'the toggled row becomes the anchor')
    assert.equal(isMultiSelectionActive(state), true)

    state = toggleSelection(state, 'a3', 'a1')
    assert.deepEqual(keys(state), ['a3'], 'toggling a selected row removes it')
    assert.equal(state.keys?.size, 1, 'multi mode persists at one row (no re-select flicker)')
    assert.equal(isMultiSelectionActive(state), false)

    state = toggleSelection(state, 'a1', 'a3')
    assert.deepEqual(keys(state), [], 'the set may empty without leaving multi mode')
    assert.deepEqual([...effectiveSelection(state, 'a3')], [], 'an emptied set selects nothing')
  }

  // ── shift-click ranges from the anchor over list order ──────────────────────
  {
    let state = collapseSelectionTo('a2')
    state = extendSelectionTo(state, 'a2', 'a4', ORDER)
    assert.deepEqual(keys(state), ['a2', 'a3', 'a4'], 'range is inclusive of both ends')
    assert.equal(state.anchorKey, 'a2', 'the anchor stays for the next range')

    state = extendSelectionTo(state, 'a4', 'a1', ORDER)
    assert.deepEqual(keys(state), ['a1', 'a2'], 'a second shift re-ranges from the SAME anchor')

    // shift+↓ stepping: extend to the next row, then back — the range shrinks.
    state = extendSelectionTo(collapseSelectionTo('a2'), 'a2', 'a3', ORDER)
    state = extendSelectionTo(state, 'a3', 'a4', ORDER)
    assert.deepEqual(keys(state), ['a2', 'a3', 'a4'], 'shift+down twice grows from the anchor')
    state = extendSelectionTo(state, 'a4', 'a3', ORDER)
    assert.deepEqual(keys(state), ['a2', 'a3'], 'shift+up steps the range back')
  }

  // ── pruning across re-scans / lens changes ───────────────────────────────────
  {
    const state = extendSelectionTo(collapseSelectionTo('a1'), 'a1', 'a3', ORDER)
    const pruned = pruneSelection(state, new Set(['a1', 'a3', 'b1']))
    assert.deepEqual(keys(pruned), ['a1', 'a3'], 'vanished rows drop out')
    assert.equal(pruned.anchorKey, 'a1', 'a surviving anchor stays')

    const gone = pruneSelection(state, new Set(['b1']))
    assert.equal(gone.keys, null, 'a fully vanished selection collapses to single mode')
    assert.equal(gone.anchorKey, null)

    assert.equal(pruneSelection(state, new Set(ORDER)), state, 'no change returns the same state')
  }

  console.log('multiSelection tests passed')
})
