// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { renderMarkdown } from './markdown'
import { markdownClipboardHtml } from './markdownClipboardHtml'

const reply = (text: string) => renderToStaticMarkup(<>{renderMarkdown(text, { math: true, density: 'chat' })}</>)
const wordsOf = (html: string) => {
  const host = document.createElement('div')
  host.innerHTML = html
  return host.textContent!.replace(/\s+/gu, ' ').trim()
}

test('a reply’s line breaks, key caps, small letters and highlights are drawn', () => {
  const html = reply(
    'Press <kbd>Esc</kbd>, H<sub>2</sub>O, x<sup>2</sup>, <mark>this **one**</mark>.\n\n| a |\n| - |\n| 1<br>2<br/>3 |',
  )
  expect(wordsOf(html)).toBe('Press Esc, H2O, x2, this one. a1 2 3')
  expect(html).toMatch(/<kbd[^>]*>Esc<\/kbd>/u)
  expect(html).toContain('<sub>2</sub>')
  expect(html).toContain('<sup>2</sup>')
  expect(html).toMatch(/<mark[^>]*>this <strong/u)
  expect(html).toMatch(/1<br\/>\s*2<br\/>\s*3/u)
})

test('every other tag, a tag with an attribute and a tag with no partner stay text', () => {
  for (const text of [
    'a <span>b</span>',
    '<div>b</div>',
    'a <kbd class="x">b</kbd>',
    'a <kbd>b',
    'a b</mark>',
    '<details open>\n<summary>More</summary>\n\nbody\n\n</details>',
    '<details>\n<summary>More</summary>\n\nnever closed',
    '<summary>alone</summary>',
    'Use <details> to fold a part.',
    '<img src="https://example.com/a.png" onerror="x">',
  ]) {
    const html = reply(text)
    expect(wordsOf(html)).toBe(text.replace(/\s+/gu, ' '))
    expect(html).not.toMatch(/<(?:span|img|details|summary|button)\b/u)
  }
  expect(reply('`<kbd>x</kbd>` and\n\n```\n<br>\n```')).not.toMatch(/<kbd|<br/u)
})

test('a fold shows its title, and what it holds once it is opened', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  const root = createRoot(host)
  const text =
    'Before\n\n<details>\n<summary>The <kbd>log</kbd></summary>\n\n- one\n- **two**\n\n<details><summary>Inner</summary>deep</details>\n\n</details>\n\nAfter'
  await act(async () => root.render(renderMarkdown(text, { math: true, density: 'chat' })))
  expect(wordsOf(host.innerHTML)).toBe('Before The log After')
  const title = host.querySelector<HTMLButtonElement>('button[aria-expanded="false"]')!
  await act(async () => title.click())
  expect(host.querySelectorAll('li')).toHaveLength(2)
  expect(wordsOf(host.innerHTML)).toBe('Before The log one two Inner After')
  await act(async () => [...host.querySelectorAll('button')].at(-1)!.click())
  expect(wordsOf(host.innerHTML)).toContain('Innerdeep')
  await act(async () => root.unmount())
})

test('a document and a person’s own message keep their HTML as the text it is', () => {
  for (const options of [{}, { userText: true }])
    expect(renderToStaticMarkup(<>{renderMarkdown('a <kbd>b</kbd>', options)}</>)).toContain('&lt;kbd&gt;')
})

test('a copied fold is open where it is pasted', () => {
  const html = markdownClipboardHtml('<details>\n<summary>More</summary>\n\nbody\n\n</details>')
  expect(html).toContain('<div><p><strong>More</strong></p>')
  expect(html).toContain('<p>body</p>')
})
