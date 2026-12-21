import assert from 'node:assert/strict'

import { test } from 'vitest'

import { readScreenPoint, windowAtPoint, type WindowAtPointCandidate } from './window-at-point'

// Where a tab that was dragged out of its window was let go: which of the
// app's windows is there, the one that took focus last when they overlap.

const window = (
  kind: WindowAtPointCandidate['kind'],
  bounds: WindowAtPointCandidate['bounds'],
  focusedAt: number,
  shown = true,
): WindowAtPointCandidate => ({ kind, bounds, focusedAt, shown, reportedTarget: false })

const main = window({ kind: 'workspace', windowId: 'primary' }, { x: 0, y: 0, width: 800, height: 600 }, 3)
const editor = window({ kind: 'file' }, { x: 600, y: 400, width: 500, height: 400 }, 5)
const popOut = window({ kind: 'pane', popOutId: 'p1' }, { x: 1200, y: 0, width: 400, height: 300 }, 1)

test('a point inside one window names that window', () => {
  assert.deepEqual(windowAtPoint({ x: 1300, y: 100 }, [main, editor, popOut]), { kind: 'pane', popOutId: 'p1' })
  assert.deepEqual(windowAtPoint({ x: 100, y: 100 }, [main, editor, popOut]), {
    kind: 'workspace',
    windowId: 'primary',
  })
})

test('where two windows overlap, the one that took focus last is in front', () => {
  assert.deepEqual(windowAtPoint({ x: 700, y: 500 }, [main, editor]), { kind: 'file' })
  const mainInFront = { ...main, focusedAt: 9 }
  assert.deepEqual(windowAtPoint({ x: 700, y: 500 }, [mainInFront, editor]), { kind: 'workspace', windowId: 'primary' })
})

test('the window that said the tab would land in it wins where it overlaps a window that took focus later', () => {
  const reportedMain = { ...main, reportedTarget: true }
  assert.deepEqual(windowAtPoint({ x: 700, y: 500 }, [reportedMain, editor]), {
    kind: 'workspace',
    windowId: 'primary',
  })
})

test('a window that said the tab would land in it but does not contain the point is passed over', () => {
  const reportedMain = { ...main, reportedTarget: true }
  // The editor alone is there.
  assert.deepEqual(windowAtPoint({ x: 1000, y: 700 }, [reportedMain, editor]), { kind: 'file' })
  // Nothing is there.
  assert.equal(windowAtPoint({ x: 2000, y: 2000 }, [reportedMain, editor]), null)
  // A hidden window is not there either, so the hit-test decides.
  assert.deepEqual(windowAtPoint({ x: 700, y: 500 }, [{ ...reportedMain, shown: false }, editor]), { kind: 'file' })
})

test('a hidden or minimized window is not there, and empty desktop is null', () => {
  assert.equal(windowAtPoint({ x: 1300, y: 100 }, [{ ...popOut, shown: false }]), null)
  assert.equal(windowAtPoint({ x: 2000, y: 2000 }, [main, editor, popOut]), null)
  // The right and bottom edges belong to the desktop.
  assert.equal(windowAtPoint({ x: 800, y: 100 }, [main]), null)
})

test('only a finite point is read from a renderer', () => {
  assert.deepEqual(readScreenPoint({ x: 10, y: -20 }), { x: 10, y: -20 })
  assert.equal(readScreenPoint({ x: Number.NaN, y: 0 }), null)
  assert.equal(readScreenPoint({ x: '10', y: 0 }), null)
  assert.equal(readScreenPoint(null), null)
})
