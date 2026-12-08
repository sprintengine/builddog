import { beforeEach, expect, test } from 'vitest'
import { forgetVisualHeights, rememberedVisualHeight, rememberVisualHeight } from './visualHeights'

beforeEach(() => forgetVisualHeights())

test('a source is remembered at the height it was last drawn at', () => {
  expect(rememberedVisualHeight('<p>Chart</p>')).toBeNull()
  rememberVisualHeight('<p>Chart</p>', 312)
  rememberVisualHeight('<p>Chart</p>', 280)
  expect(rememberedVisualHeight('<p>Chart</p>')).toBe(280)
  expect(rememberedVisualHeight('<p>Other</p>')).toBeNull()
})

test('a height that is not a size is not kept', () => {
  rememberVisualHeight('<p>Chart</p>', 0)
  rememberVisualHeight('<p>Chart</p>', Number.NaN)
  expect(rememberedVisualHeight('<p>Chart</p>')).toBeNull()
})

test('the sources remembered are bounded, and the one drawn longest ago goes first', () => {
  rememberVisualHeight('first', 100)
  for (let index = 0; index < 255; index += 1) rememberVisualHeight(`source ${index}`, 200)
  // Drawn again, so no longer the oldest.
  rememberVisualHeight('first', 120)
  rememberVisualHeight('one more', 200)
  expect(rememberedVisualHeight('first')).toBe(120)
  expect(rememberedVisualHeight('source 0')).toBeNull()
  expect(rememberedVisualHeight('source 1')).toBe(200)
})
