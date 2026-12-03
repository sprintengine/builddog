import assert from 'node:assert/strict'
import { test } from 'vitest'

import { uptimeWords } from './studioServerWords'

test('uptime in words', () => {
  assert.equal(uptimeWords(10_000), 'under a minute')
  assert.equal(uptimeWords(5 * 60_000), '5 min')
  assert.equal(uptimeWords(125 * 60_000), '2 h 5 min')
})
