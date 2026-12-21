import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import { test } from 'vitest'

import { textHash } from './text-hash'

// The hash a window sends with a conditional write is the one the Studio
// that checks it computes with Node's own: for any text, any length, any script.
test('the text hash is SHA-256 of the UTF-8 text, as Node computes it', () => {
  const node = (text: string) => createHash('sha256').update(text, 'utf8').digest('hex')
  assert.equal(textHash(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  assert.equal(textHash('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  const samples = ['é — ü 漢字 😀\r\n', 'x'.repeat(55), 'x'.repeat(56), 'x'.repeat(64), 'y'.repeat(100_000)]
  for (let i = 0; i < 40; i += 1) samples.push(randomBytes(i * 37).toString('base64') + '\u{1F600}'.repeat(i % 3))
  for (const text of samples) assert.equal(textHash(text), node(text), `length ${text.length}`)
})
