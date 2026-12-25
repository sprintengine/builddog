// The comparison's own tests: a change must show, and noise must not. Run by
// `npm run test:screens`, with made-up walks, so nothing is started.

import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { PNG } from 'pngjs'

import { comparePictures, compareTrees, compareWalks } from './compare.mjs'

/** A white picture with black boxes, each `[x, y, width, height]`. */
function picture(...boxes) {
  const png = new PNG({ width: 80, height: 60 })
  png.data.fill(255)
  for (const [x, y, width, height] of boxes)
    for (let row = y; row < y + height; row += 1)
      for (let column = x; column < x + width; column += 1)
        png.data.fill(0, (row * 80 + column) * 4, (row * 80 + column) * 4 + 3)
  return PNG.sync.write(png)
}

function walk(root, side, passes) {
  passes.forEach((screens, index) => {
    const at = join(root, side, `pass-${index + 1}`)
    mkdirSync(at, { recursive: true })
    const rows = Object.entries(screens).map(
      ([name, { shot, tree = '- button "Home"', failures = [], errors = [] }]) => {
        writeFileSync(join(at, `${name}.png`), shot ?? picture())
        writeFileSync(join(at, `${name}.yml`), tree)
        return {
          name,
          group: 'Test',
          failures,
          errors,
          shots: [{ size: 'l', theme: 'light', file: `${name}.png` }],
          trees: [{ size: 'l', file: `${name}.yml` }],
        }
      },
    )
    writeFileSync(join(at, 'results.json'), JSON.stringify({ screens: rows }))
  })
  return join(root, side)
}

function verdicts(before, after) {
  const root = mkdtempSync(join(tmpdir(), 'screens-compare-'))
  try {
    const rows = compareWalks(walk(root, 'before', before), walk(root, 'after', after), join(root, 'out'))
    return Object.fromEntries(rows.map((row) => [row.name, row.verdict]))
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('a box that moved counts, and the same picture does not', () => {
  const [there, moved] = [picture([10, 10, 20, 10]), picture([14, 10, 20, 10])]
  assert.ok(comparePictures([there, there], [moved, moved]).changed > 0)
  assert.equal(comparePictures([there, there], [there, there]).changed, 0)
})

test('what moves between two passes over one build is left out, and a change elsewhere still counts', () => {
  const clock = [picture([2, 2, 6, 6]), picture([4, 2, 6, 6])]
  assert.equal(comparePictures(clock, [clock[1], clock[0]]).changed, 0)
  const withChange = [picture([2, 2, 6, 6], [40, 40, 10, 10]), picture([4, 2, 6, 6], [40, 40, 10, 10])]
  assert.equal(comparePictures(clock, withChange).changed, 100)
})

test('a renamed control shows in the tree, and an age or a line that only one pass had does not', () => {
  const before = ['- button "Save"\n- text: Idle 1m ago', '- button "Save"\n- text: Idle 2m ago\n- status: Loading']
  const after = ['- button "Keep"\n- text: Idle 4m ago', '- button "Keep"\n- text: Idle 9m ago']
  assert.deepEqual(compareTrees(before, after), { removed: ['- button "Save"'], added: ['- button "Keep"'] })
})

test('an amount of memory does not show in the tree, and a count does', () => {
  const [before, after] = [['- text: 230 MB\n- text: 3 agents'], ['- text: 221 MB\n- text: 4 agents']]
  assert.deepEqual(compareTrees(before, after), { removed: ['- text: 3 agents'], added: ['- text: 4 agents'] })
})

test('a screen gets the verdict that its steps, its errors and its picture earn', () => {
  const stuck = { failures: ['l: a button never came'] }
  const good = { same: {}, changed: {}, broken: {}, noisy: {}, slipped: {}, never: stuck, mended: stuck, gone: {} }
  const bad = {
    same: {},
    changed: { shot: picture([10, 10, 20, 10]) },
    broken: stuck,
    noisy: { errors: ['Uncaught TypeError at line 12'] },
    slipped: stuck,
    never: stuck,
    mended: {},
    added: {},
  }
  assert.deepEqual(verdicts([good, good], [bad, { ...bad, slipped: {} }]), {
    same: 'same',
    changed: 'changed',
    broken: 'broken',
    noisy: 'broken',
    slipped: 'same',
    never: 'not-run',
    mended: 'new',
    added: 'new',
    gone: 'gone',
  })
})

test('the parts of a split walk are put together', () => {
  const root = mkdtempSync(join(tmpdir(), 'screens-compare-'))
  try {
    walk(join(root, 'before'), 'part-1', [{ one: {} }])
    walk(join(root, 'before'), 'part-2', [{ two: {} }])
    walk(root, 'after', [{ one: {}, two: { failures: ['l: stuck'] } }])
    const rows = compareWalks(join(root, 'before'), join(root, 'after'), join(root, 'out'))
    assert.deepEqual(Object.fromEntries(rows.map((row) => [row.name, row.verdict])), { one: 'same', two: 'broken' })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
