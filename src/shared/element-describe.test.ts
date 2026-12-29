// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { selectorFor, visibleTextOf } from './element-describe'

test("a drawing's words are what it shows, without its stylesheet", () => {
  const page = document.createElement('div')
  page.innerHTML = '<svg><style>#a{fill:red}</style><g><text>Parser</text></g></svg>'
  expect(visibleTextOf(page.querySelector('svg')!)).toBe('Parser')
  expect(page.querySelector('style')).not.toBeNull()
})

test('a selector finds an element whose name holds a quote or a backslash', () => {
  const page = document.createElement('div')
  const button = page.appendChild(document.createElement('button'))
  button.setAttribute('data-testid', 'say "a\\"')
  expect(page.querySelector(selectorFor(button))).toBe(button)
  button.removeAttribute('data-testid')
  button.setAttribute('name', 'c:\\new')
  expect(page.querySelector(selectorFor(button))).toBe(button)
})
