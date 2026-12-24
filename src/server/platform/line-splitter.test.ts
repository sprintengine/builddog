import assert from 'node:assert/strict'
import { test } from 'vitest'

import { createLineSplitter } from './line-splitter'

test('lines come out whole however the text is cut, and the unfinished one is held', () => {
  const lines: string[] = []
  const take = createLineSplitter((line) => lines.push(line))
  assert.equal(take('{"a":'), 5)
  assert.equal(take('1}\n\nsec'), 3)
  assert.equal(take('ond\n'), 0)
  assert.deepEqual(lines, ['{"a":1}', '', 'second'])
})
