import assert from 'node:assert/strict'
import type { Terminal } from '@xterm/xterm'
import {
  clearOfFirstLines,
  computeScrollbackFootprint,
  ESTIMATED_BYTES_PER_CELL,
  registerTerminalInstance,
  type ScrollbackEntry,
  unregisterTerminalInstance,
} from './terminalInstanceRegistry'
import { test } from 'vitest'

test('terminalInstanceRegistry', async () => {
  function run(name: string, body: () => void): void {
    try {
      body()
      console.log(`ok - ${name}`)
    } catch (error) {
      console.error(`not ok - ${name}`)
      throw error
    }
  }

  run('totals lines and estimates bytes', () => {
    const entries: ScrollbackEntry[] = [
      { lines: 100, cols: 80 },
      { lines: 25_000, cols: 120 },
    ]
    const footprint = computeScrollbackFootprint(entries)
    assert.equal(footprint.instanceCount, 2)
    assert.equal(footprint.totalLines, 25_100)
    const expected = 100 * 80 * ESTIMATED_BYTES_PER_CELL + 25_000 * 120 * ESTIMATED_BYTES_PER_CELL
    assert.equal(footprint.estimatedBytes, expected)
  })

  run('empty registry yields zeroes', () => {
    const footprint = computeScrollbackFootprint([])
    assert.equal(footprint.instanceCount, 0)
    assert.equal(footprint.totalLines, 0)
    assert.equal(footprint.estimatedBytes, 0)
  })

  console.log('terminal instance registry tests passed')
})

test('a card over a terminal starts below its first lines, where they reach it', () => {
  const screen = { getBoundingClientRect: () => ({ left: 300, top: 40, width: 800, height: 400 }) }
  const show = (lines: string[]) =>
    registerTerminalInstance('session-1', {
      rows: 20,
      cols: 80,
      element: { querySelector: () => screen },
      buffer: {
        active: {
          viewportY: 0,
          getLine: (row: number) => ({ translateToString: () => lines[row] ?? '' }),
        },
      },
    } as unknown as Terminal)

  show(['x'.repeat(50), '$'])
  assert.equal(clearOfFirstLines('session-1', 700), 80, 'below both lines')
  assert.equal(clearOfFirstLines('session-1', 900), null, 'no line reaches this far right')
  show(Array.from({ length: 20 }, () => 'x'.repeat(50)))
  assert.equal(clearOfFirstLines('session-1', 700), null, 'a full screen has no clear ground')
  unregisterTerminalInstance('session-1')
  assert.equal(clearOfFirstLines('session-1', 700), null)
})
