/**
 * The main window's placement, read back from its file before the window
 * exists: the place and size that it reopens at, or nothing on a new profile.
 */
import assert from 'node:assert/strict'
import { test, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '/tmp' } }))

const { MAIN_WINDOW_DEFAULT_SIZE, MAIN_WINDOW_MIN_SIZE, parseMainWindowPlacement } =
  await import('./main-window-placement')

test('a placement that was written is read back as it was', () => {
  assert.deepEqual(parseMainWindowPlacement({ bounds: { x: 40, y: 60, width: 1180, height: 760 }, maximized: true }), {
    bounds: { x: 40, y: 60, width: 1180, height: 760 },
    maximized: true,
  })
  assert.equal(parseMainWindowPlacement({ bounds: { x: 0, y: 0, width: 900, height: 700 } })?.maximized, false)
})

test('a file with nothing usable in it opens the window at its default size', () => {
  assert.equal(parseMainWindowPlacement(null), null)
  assert.equal(parseMainWindowPlacement('1000x640'), null)
  assert.equal(parseMainWindowPlacement({ maximized: true }), null)
  assert.equal(parseMainWindowPlacement({ bounds: { x: 0, y: 0, width: '900', height: 700 } }), null)
  assert.equal(parseMainWindowPlacement({ bounds: { x: 0, y: Number.NaN, width: 900, height: 700 } }), null)
  assert.equal(parseMainWindowPlacement({ bounds: { x: 0, y: 0, width: 0, height: 700 } }), null)
})

test('the default size is about half the area of the old one, and no smaller than the minimum', () => {
  const area = MAIN_WINDOW_DEFAULT_SIZE.width * MAIN_WINDOW_DEFAULT_SIZE.height
  assert.ok(area <= 1400 * 900 * 0.55, 'much smaller than the 1400 × 900 that it replaced')
  assert.ok(MAIN_WINDOW_DEFAULT_SIZE.width >= MAIN_WINDOW_MIN_SIZE.width)
  assert.ok(MAIN_WINDOW_DEFAULT_SIZE.height >= MAIN_WINDOW_MIN_SIZE.height)
})
