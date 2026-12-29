// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { visibleTextOf } from './element-describe'

test("a drawing's words are what it shows, without its stylesheet", () => {
  const page = document.createElement('div')
  page.innerHTML = '<svg><style>#a{fill:red}</style><g><text>Parser</text></g></svg>'
  expect(visibleTextOf(page.querySelector('svg')!)).toBe('Parser')
  expect(page.querySelector('style')).not.toBeNull()
})
