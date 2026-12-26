import { JSDOM } from 'jsdom'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { renderMarkdown } from './markdown'

const drawn = (markdown: string) =>
  new JSDOM(renderToStaticMarkup(<>{renderMarkdown(markdown, { density: 'chat' })}</>)).window.document.body
const directions = (markdown: string, selector: string) =>
  [...drawn(markdown).querySelectorAll(selector)].map((element) => element.getAttribute('dir'))

test('a block runs the way its own words do', () => {
  expect(directions('שלום `const` עולם\n\nHello\n\nمرحبا', 'p')).toEqual(['rtl', null, 'rtl'])
  expect(directions('# כותרת', 'h1')).toEqual(['rtl'])
  // Its first letter decides: a number or a mark in front does not, nor does code.
  expect(directions('1984: `npm` היה', 'p')).toEqual(['rtl'])
  expect(directions('| a | ב |\n|---|---|\n| c | ד |', 'th, td')).toEqual([null, 'rtl', null, 'rtl'])
})

test('a list or a quote takes the side of its words, and a block inside that runs the other way says so', () => {
  const list = drawn('- ראשון\n- second\n\n  שלישי')
  expect(list.querySelector('ul')?.getAttribute('dir')).toBe('rtl')
  expect([...list.querySelectorAll('li')].map((item) => item.getAttribute('dir'))).toEqual([null, 'ltr'])
  const quote = drawn('> ציטוט\n>\n> quoted')
  expect(quote.querySelector('blockquote')?.getAttribute('dir')).toBe('rtl')
  expect([...quote.querySelectorAll('p')].map((each) => each.getAttribute('dir'))).toEqual([null, 'ltr'])
})

test('code runs from the left wherever it is', () => {
  expect(directions('הרץ `npm test` עכשיו', 'code')).toEqual(['ltr'])
  expect(directions('- שלב\n\n  ```\n  npm test\n  ```', 'pre')).toEqual(['ltr'])
})

test('a document with no such words is drawn as it always was', () => {
  expect(drawn('# Title\n\n- one\n- `two`\n\n> three').innerHTML).not.toContain('dir=')
})
