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
const LONG = `---\nname: guide\n---\n\n${Array.from({ length: 300 }, (_, index) => SECTION.replaceAll('%', String(index))).join('\n')}`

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

test('a long changelog with its links defined at the foot is drawn in parts, with every link', async () => {
  const versions = Array.from({ length: 60 }, (_, index) => `1.${index}.0`)
  const log = [
    ...versions.map((version) => `## [${version}]\n\n${'- Fixed a thing.\n'.repeat(140)}`),
    // Written twice: the first of a name counts.
    ...versions.map((version) => `[${version}]: https://example.com/releases/${version} "Version ${version}"`),
    '[1.0.0]: https://example.com/other',
  ].join('\n')
  expect(log.length).toBeGreaterThan(100_000)
  const parts = markdownPreviewParts(log)!
  expect(parts.length).toBeGreaterThan(3)
  const { host, close } = await draw(<MarkdownPreview parts={parts} />)
  for (let waited = 0; waited < 200 && host.querySelector('[aria-busy]'); waited += 1)
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 20))))
  expect([...host.querySelectorAll('h2 a')].map((link) => link.getAttribute('href'))).toEqual(
    versions.map((version) => `https://example.com/releases/${version}`),
  )
  close()
  // One in a code block is part of the code, and is not taken out of it.
  expect(markdownPreviewParts(`${log}\n\n\`\`\`md\n\n[x]: /y\n\`\`\`\n`)).toBeNull()
})

test('a long file that has to be parsed whole is shown as its source; a short one is not', () => {
  const noted = (text: string) => `${text}\nSee the guide[^g].\n\n[^g]: It is on the site.\n`
  expect(markdownPreviewParts(noted('Hello.\n'))).toHaveLength(1)
  expect(markdownPreviewParts(noted('A line of text.\n'.repeat(12_000)))).toBeNull()
  expect(markdownPreviewParts('x\n\n'.repeat(1024 * 1024))).toBeNull()
})
