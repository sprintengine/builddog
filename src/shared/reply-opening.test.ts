import assert from 'node:assert/strict'
import { test } from 'vitest'

import { replyOpeningAfter } from './reply-opening'

/** The opening that a list keeps of a reply that came in these parts. */
const openingOf = (...parts: Array<{ text: string; withdraws?: string }>) =>
  parts.reduce((opening, part) => replyOpeningAfter(opening, part, 20), '')

const lost = 'An attempt that died part way.'

test('a reply that was taken back whole leaves nothing of itself in the opening', () => {
  assert.equal(openingOf({ text: lost }, { text: 'The answer.', withdraws: lost }), 'The answer.')
  assert.equal(openingOf({ text: lost }, { text: '', withdraws: lost }), '')
})

test('what stood before the text that was taken back stays', () => {
  assert.equal(openingOf({ text: 'Kept. ' }, { text: lost }, { text: 'New.', withdraws: lost }), 'Kept. New.')
})

test('text taken back from past the opening leaves the opening alone', () => {
  assert.equal(openingOf({ text: 'x'.repeat(30) }, { text: lost }, { text: 'New.', withdraws: lost }), 'x'.repeat(20))
})

test('a short reply is taken back and added to as before', () => {
  assert.equal(openingOf({ text: 'One ' }, { text: 'two' }, { text: 'three', withdraws: 'two' }), 'One three')
})
