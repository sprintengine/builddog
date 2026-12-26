// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

import { renderMarkdown } from '../../../utils/markdown'
import { MarkdownPreview, markdownPreviewParts } from './MarkdownPreview'

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })

const SECTION = [
  '## Section %',
  '',
  'A paragraph with **bold** and `code`.',
  '',
  '- one',
  '',
  '  still one',
  '- two',
  '',
  '```ts',
  'const a = 1',
  '',
  '```',
  '',
  '| a | b |',
  '| - | - |',
  '| 1 | 2 |',
  '',
].join('\n')
const LONG = `---\nname: guide\n---\n\n${Array.from({ length: 300 }, (_, index) => SECTION.replace('%', String(index))).join('\n')}`

async function draw(element: React.ReactElement) {
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(element))
  return { host, close: () => act(() => root.unmount()) }
}

test('a long file shows its first screens at once, then the rest, and reads as the file parsed whole', async () => {
  const parts = markdownPreviewParts(LONG)!
  expect(parts.length).toBeGreaterThan(3)
  const { host, close } = await draw(<MarkdownPreview parts={parts} />)
  expect(host.querySelectorAll('h2').length).toBeGreaterThan(20)
  expect(host.querySelectorAll('h2').length).toBeLessThan(300)
  for (let waited = 0; waited < 200 && host.querySelector('[aria-busy]'); waited += 1)
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
  const whole = await draw(<>{renderMarkdown(LONG.replace(/^---\n.*\n---/u, ''))}</>)
  expect(host.textContent).toBe(whole.host.textContent)
  expect(host.querySelectorAll('li').length).toBe(whole.host.querySelectorAll('li').length)
  close()
  whole.close()
})

test('a changed line is marked at its own block, whichever part holds it', async () => {
  const parts = markdownPreviewParts(LONG)!
  const line = LONG.split('\n').indexOf('## Section 45') + 1
  const { host, close } = await draw(
    <MarkdownPreview parts={parts.slice(0, 2)} lineChanges={[{ kind: 'modified', startLine: line, endLine: line }]} />,
  )
  expect([...host.querySelectorAll('.markdown-change-block')].map((block) => block.textContent)).toEqual(['Section 45'])
  close()
})

test('a file written on Windows is drawn in parts too', () => {
  const windows = markdownPreviewParts(`\uFEFF${LONG.replace(/\n/gu, '\r\n')}`)!
  expect(windows.map((part) => part.firstLine)).toEqual(markdownPreviewParts(LONG)!.map((part) => part.firstLine))
})

test('a long file that has to be parsed whole is shown as its source; a short one is not', () => {
  const linked = (text: string) => `${text}\nSee [the guide][g].\n\n[g]: https://example.com/guide\n`
  expect(markdownPreviewParts(linked('Hello.\n'))).toHaveLength(1)
  expect(markdownPreviewParts(linked('A line of text.\n'.repeat(12_000)))).toBeNull()
  expect(markdownPreviewParts('x\n\n'.repeat(1024 * 1024))).toBeNull()
})
