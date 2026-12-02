import assert from 'node:assert/strict'
import { test } from 'vitest'

import { chatSettleStep } from './chatSettleCommand'

test('a chat at rest settles here', () => {
  assert.equal(chatSettleStep({}, false), 'settle')
})

test('a settled chat comes back, working or not', () => {
  assert.equal(chatSettleStep({ settledAt: 1 }, false), 'restore')
  assert.equal(chatSettleStep({ settledAt: 1 }, true), 'restore')
})

test('a chat whose agents are working is left alone', () => {
  assert.equal(chatSettleStep({}, true), 'busy')
})
