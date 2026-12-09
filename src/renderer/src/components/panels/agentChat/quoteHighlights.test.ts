// @vitest-environment jsdom
import { afterEach, expect, test } from 'vitest'

import {
  paintQuotes,
  QUOTE_FLASH_HIGHLIGHT,
  QUOTE_HIGHLIGHT,
  QUOTE_SENT_HIGHLIGHT,
  QUOTES_PAINTED_ATTRIBUTE,
} from './quoteHighlights'

afterEach(() => {
  delete (globalThis as { CSS?: unknown }).CSS
  delete (globalThis as { Highlight?: unknown }).Highlight
})

test('the quote rules are switched on while any chat paints a quote, and off when the last one goes', () => {
  const registry = new Map<string, unknown>()
  ;(globalThis as { CSS?: unknown }).CSS = {
    highlights: {
      set: (name: string, value: unknown) => registry.set(name, value),
      delete: (name: string) => registry.delete(name),
    },
  }
  ;(globalThis as { Highlight?: unknown }).Highlight = class {
    priority = 0
  }
  const root = document.documentElement
  const range = document.createRange()
  const one = {}
  const two = {}

  paintQuotes(one, { draft: [range], sent: [], flash: [] })
  expect(registry.has(QUOTE_HIGHLIGHT)).toBe(true)
  expect(root.hasAttribute(QUOTES_PAINTED_ATTRIBUTE)).toBe(true)

  paintQuotes(two, { draft: [], sent: [range], flash: [range] })
  paintQuotes(one, { draft: [], sent: [], flash: [] })
  // Another chat still paints a sent quote, so the rules stay on.
  expect(registry.has(QUOTE_SENT_HIGHLIGHT)).toBe(true)
  expect(registry.has(QUOTE_FLASH_HIGHLIGHT)).toBe(true)
  expect(root.hasAttribute(QUOTES_PAINTED_ATTRIBUTE)).toBe(true)

  paintQuotes(two, { draft: [], sent: [], flash: [] })
  expect(registry.size).toBe(0)
  expect(root.hasAttribute(QUOTES_PAINTED_ATTRIBUTE)).toBe(false)
})
