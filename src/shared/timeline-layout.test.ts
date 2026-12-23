import assert from 'node:assert/strict'

import { describe, test } from 'vitest'

import type { TimelineItemData } from '../../packages/extension-sdk/src/components/catalog'
import {
  timelineAncestors,
  timelineEntries,
  timelineFoldedAround,
  timelineGraph,
  timelineList,
  timelineModel,
  TIMELINE_MAX_COLUMNS,
  TIMELINE_MAX_INDENT,
} from './timeline-layout'

const NONE: ReadonlySet<string> = new Set()
const step = (key: string, more: Partial<TimelineItemData> = {}): TimelineItemData => ({ key, title: key, ...more })
const branch = (key: string, more: Partial<TimelineItemData> = {}): TimelineItemData =>
  step(key, { kind: 'branch', state: 'done', ...more })

const listOf = (items: TimelineItemData[], folded = NONE) => timelineList(timelineEntries(timelineModel(items), folded))
const graphOf = (items: TimelineItemData[], folded = NONE) => {
  const model = timelineModel(items)
  return timelineGraph(model, timelineEntries(model, folded))
}
/** The graph as words: a row of keys, with a dot for an empty cell. */
const cellsOf = (items: TimelineItemData[], folded = NONE) =>
  graphOf(items, folded)!.rows.map((row) => row.cells.map((cell) => cell.entry?.item.key ?? '.').join(' '))
const crossingsOf = (items: TimelineItemData[]) =>
  graphOf(items)!.rows.flatMap((row, at) =>
    row.crossings.map(({ kind, from, to, stroke }) => `${at}: ${kind} ${from}>${to} ${stroke}`),
  )

describe('the list', () => {
  test('keeps the items of a branch together under its header, however they arrived', () => {
    const rows = listOf([
      step('a'),
      branch('x'),
      branch('y'),
      step('x1', { branch: 'x' }),
      step('y1', { branch: 'y' }),
      step('x2', { branch: 'x' }),
      step('b'),
    ])
    assert.deepEqual(
      rows.map((row) => `${row.entry.item.key}@${row.indent}`),
      ['a@0', 'x@1', 'x1@1', 'x2@1', 'y@1', 'y1@1', 'b@0'],
    )
    // The main line runs past both branches, since `b` still hangs from it.
    assert.deepEqual(rows[2]!.rails, ['line'])
    assert.equal(rows[1]!.bend, 'line')
    assert.equal(rows[6]!.above, 'line')
  })

  test('has no line past the last thing that hangs from it, and none beside a branch that nothing came before', () => {
    const last = listOf([step('a'), branch('x'), step('x1', { branch: 'x' })])
    assert.deepEqual(last[2]!.rails, ['none'])
    const first = listOf([branch('x'), step('x1', { branch: 'x' }), step('a')])
    assert.equal(first[0]!.bend, 'none')
    assert.deepEqual(first[1]!.rails, ['none'])
  })

  test('leaves out what a folded branch holds, nested branches with it', () => {
    const items = [branch('x'), step('x1', { branch: 'x' }), branch('y', { branch: 'x' }), step('y1', { branch: 'y' })]
    const model = timelineModel(items)
    const entries = timelineEntries(model, new Set(['x']))
    assert.deepEqual(
      entries.map((entry) => [entry.item.key, entry.folds, entry.open]),
      [['x', true, false]],
    )
    assert.deepEqual(timelineAncestors(model, 'y1'), ['y', 'x'])
    assert.deepEqual([...timelineFoldedAround(model, new Set(['x', 'other']), 'y1')], ['other'])
    const folded = new Set(['other'])
    assert.equal(timelineFoldedAround(model, folded, 'y1'), folded, 'nothing hid it, so nothing changes')
  })

  test('sets a dead end beside its line, which goes on past it', () => {
    const rows = listOf([step('a'), step('gone', { state: 'abandoned' }), step('b')])
    assert.equal(rows[1]!.indent, 1)
    assert.equal(rows[1]!.bend, 'dashed')
    assert.deepEqual(rows[1]!.rails, ['line'])
    assert.equal(rows[2]!.above, 'line')
  })

  test('draws a branch that was abandoned with a dashed line, and its steps as steps', () => {
    const rows = listOf([
      step('a'),
      branch('x', { state: 'abandoned' }),
      step('x1', { branch: 'x' }),
      step('x2', { branch: 'x', state: 'abandoned' }),
    ])
    assert.equal(rows[1]!.bend, 'dashed')
    assert.equal(rows[3]!.above, 'dashed')
    assert.equal(rows[3]!.entry.aside, false)
  })

  test('stops indenting a deep nest, so that its titles keep their room', () => {
    const items = Array.from({ length: 30 }, (_, at) => branch(`b${at}`, at === 0 ? {} : { branch: `b${at - 1}` }))
    const rows = listOf(items)
    assert.equal(Math.max(...rows.map((row) => row.indent)), TIMELINE_MAX_INDENT)
    assert.equal(rows.at(-1)!.entry.depth, 29, 'a screen reader still hears how deep it is')
  })
})

describe('the graph', () => {
  test('puts a branch in a column beside the main line, and brings it back where the line goes on after it', () => {
    const items = [step('a'), branch('x'), step('x1', { branch: 'x' }), step('b')]
    assert.deepEqual(cellsOf(items), ['a .', '. x', '. x1', 'b .'])
    assert.deepEqual(crossingsOf(items), ['1: leave 0>1 line', '3: return 1>0 line'])
  })

  test('sets items side by side when their times overlap, and one under the other when they do not', () => {
    const together = [
      step('a', { startedAt: 0, endedAt: 10 }),
      branch('x'),
      step('x1', { branch: 'x', startedAt: 10, endedAt: 30 }),
      step('b', { startedAt: 12, endedAt: 25 }),
      step('c', { startedAt: 40, endedAt: 50 }),
    ]
    // `b` ran while the branch did, so the branch comes back at `c`.
    assert.deepEqual(cellsOf(together), ['a .', 'b x', '. x1', 'c .'])
    assert.deepEqual(crossingsOf(together), ['1: leave 0>1 line', '3: return 1>0 line'])
  })

  test('gives branches that ran at once a column each, and reuses the column of one that is over', () => {
    assert.deepEqual(
      cellsOf([
        step('a'),
        branch('x'),
        branch('y'),
        step('x1', { branch: 'x' }),
        step('y1', { branch: 'y' }),
        step('b'),
      ]),
      ['a . .', '. x y', '. x1 y1', 'b . .'],
    )
    assert.equal(
      graphOf([
        step('a'),
        branch('x'),
        step('x1', { branch: 'x' }),
        step('b'),
        branch('y'),
        step('y1', { branch: 'y' }),
      ])!.columns,
      2,
    )
  })

  test('nests: a branch of a branch leaves it and comes back to it', () => {
    const items = [
      step('a'),
      branch('x'),
      step('x1', { branch: 'x' }),
      branch('y', { branch: 'x' }),
      step('y1', { branch: 'y' }),
      step('x2', { branch: 'x' }),
      step('b'),
    ]
    assert.deepEqual(cellsOf(items), ['a . .', '. x .', '. x1 .', '. . y', '. . y1', '. x2 .', 'b . .'])
    assert.deepEqual(crossingsOf(items), [
      '1: leave 0>1 line',
      '3: leave 1>2 line',
      '5: return 2>1 line',
      '6: return 1>0 line',
    ])
  })

  test('does not bring back a branch that still runs, or one that was abandoned', () => {
    for (const state of ['running', 'pending', 'abandoned'] as const) {
      const kinds = graphOf([step('a'), branch('x', { state }), step('x1', { branch: 'x' }), step('b')])!.rows.flatMap(
        (row) => row.crossings.map((crossing) => crossing.kind),
      )
      assert.deepEqual(kinds, ['leave'], state)
    }
  })

  test('leaves a folded branch as its header, which still comes back', () => {
    const items = [step('a'), branch('x'), step('x1', { branch: 'x' }), step('b')]
    assert.deepEqual(cellsOf(items, new Set(['x'])), ['a .', '. x', 'b .'])
  })

  test('is not drawn when more work ran side by side than it has columns for', () => {
    const many = Array.from({ length: TIMELINE_MAX_COLUMNS }, (_, at) => branch(`b${at}`, { state: 'running' }))
    assert.equal(graphOf([step('a'), ...many]), null)
    assert.notEqual(graphOf([step('a'), ...many.slice(1)]), null)
  })

  test('draws every item once, in a row under the ones that it came after', () => {
    // A fixed sequence of numbers, so that a failure can be run again.
    let seed = 7
    const random = (below: number) => (seed = (seed * 48271) % 2147483647) % below
    for (let round = 0; round < 200; round++) {
      const branches: string[] = []
      const items = Array.from({ length: 40 }, (_, at): TimelineItemData => {
        const into = branches.length > 0 && random(3) > 0 ? { branch: branches[random(branches.length)]! } : {}
        const states = ['pending', 'running', 'done', 'failed', 'abandoned'] as const
        const times = random(2) ? { startedAt: random(500), endedAt: 500 + random(500) } : {}
        if (random(6) === 0) branches.push(`i${at}`)
        return step(`i${at}`, {
          kind: branches.at(-1) === `i${at}` ? 'branch' : 'step',
          state: states[random(5)]!,
          ...into,
          ...times,
        })
      })
      const model = timelineModel(items)
      const entries = timelineEntries(model, NONE)
      assert.equal(entries.length, 40)
      const graph = timelineGraph(model, entries)
      if (!graph) continue
      const rowOf = new Map<string, number>()
      graph.rows.forEach((row, at) => {
        assert.ok(
          row.cells.some((cell) => cell.entry),
          'no row is empty',
        )
        for (const { entry } of row.cells) if (entry) rowOf.set(entry.item.key, at)
      })
      assert.equal(rowOf.size, 40)
      for (const entry of entries)
        if (entry.parent !== null) assert.ok(rowOf.get(entry.item.key)! >= rowOf.get(entry.parent)!)
    }
  })
})

describe('data that is wrong', () => {
  test('an item whose branch is missing, or is not a branch, stands on the main line', () => {
    const rows = listOf([
      step('a'),
      step('b', { branch: 'nowhere' }),
      step('c', { branch: 'a' }),
      step('d', { branch: 'd' }),
    ])
    assert.deepEqual(
      rows.map((row) => row.indent),
      [0, 0, 0, 0],
    )
  })

  test('branches that hold each other are all drawn, and the ring is cut', () => {
    const items = [
      branch('x', { branch: 'z' }),
      branch('y', { branch: 'x' }),
      branch('z', { branch: 'y' }),
      step('in', { branch: 'y' }),
    ]
    assert.deepEqual(new Set(listOf(items).map((row) => row.entry.item.key)), new Set(['x', 'y', 'z', 'in']))
    assert.ok(graphOf(items))
  })

  test('of two items with one key, the first is drawn', () => {
    const rows = listOf([step('a', { title: 'first' }), step('a', { title: 'second' })])
    assert.deepEqual(
      rows.map((row) => row.entry.item.title),
      ['first'],
    )
  })

  test('nothing at all is an empty list and an empty graph', () => {
    assert.deepEqual(listOf([]), [])
    assert.deepEqual(graphOf([])!.rows, [])
  })
})

test('two thousand items are laid out quickly, also as one deep nest', () => {
  const work = Array.from({ length: 2000 }, (_, at): TimelineItemData => {
    const turn = Math.floor(at / 20)
    const times = { startedAt: at * 10, endedAt: at * 10 + 9 }
    if (at % 20 === 5) return branch(`b${turn}`)
    return step(`i${at}`, at % 20 > 5 && at % 20 < 11 ? { branch: `b${turn}`, ...times } : times)
  })
  const nest = Array.from({ length: 2000 }, (_, at) => branch(`n${at}`, at === 0 ? {} : { branch: `n${at - 1}` }))
  for (const items of [work, nest]) {
    const took = [1, 2, 3].map(() => {
      const from = performance.now()
      listOf(items)
      graphOf(items)
      return performance.now() - from
    })
    // The work takes about 3 ms on a laptop, and the nest, which is as deep as data can be, about 45 ms. The best
    // of three is held to a wide bound, so that a busy machine does not fail it.
    assert.ok(Math.min(...took) < 500, `${took.map(Math.round).join(', ')} ms`)
  }
})
