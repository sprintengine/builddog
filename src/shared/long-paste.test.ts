import { expect, test } from 'vitest'
import { isLongPaste, LONG_PASTE_BYTES, longPasteIn } from './long-paste'

test('a paste is long by its bytes, not its characters', () => {
  expect(isLongPaste('x'.repeat(LONG_PASTE_BYTES - 1))).toBe(false)
  expect(isLongPaste('x'.repeat(LONG_PASTE_BYTES))).toBe(true)
  expect(isLongPaste('é'.repeat(LONG_PASTE_BYTES / 2))).toBe(true)
  expect(isLongPaste('é'.repeat(LONG_PASTE_BYTES / 2 - 1))).toBe(false)
})

test('a long paste is found in an edit, with the words around it', () => {
  const log = `[${'y'.repeat(LONG_PASTE_BYTES)}]`
  expect(longPasteIn('see  please', `see ${log} please`)).toEqual({ pasted: log, rest: 'see  please' })
  expect(longPasteIn('see OLD please', `see ${log} please`)).toEqual({ pasted: log, rest: 'see  please' })
  expect(longPasteIn('see', 'see more')).toBeNull()
  expect(longPasteIn(log, '')).toBeNull()
})
