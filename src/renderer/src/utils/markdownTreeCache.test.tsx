import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'
import type { Root } from 'hast'
import { renderMarkdown } from './markdown'
import { KEPT_SOURCE_LIMIT, keptMarkdownTree, rehypeKeepTree } from './markdownTreeCache'

type Options = NonNullable<Parameters<typeof renderMarkdown>[1]>

const renderLink = (href: string, label: React.ReactNode) => <a data-chat-link={href}>{label}</a>
const reply: Options = {
  density: 'chat',
  math: true,
  repairFileLinks: true,
  codeBlock: ({ code, language, filename }) => (
    <pre data-language={language} data-filename={filename}>
      {code}
    </pre>
  ),
  renderLink,
  renderImage: (src, alt) => <img data-chat-image={src} alt={alt} />,
}
const draw = (text: string, options: Options) => renderToStaticMarkup(<>{renderMarkdown(text, options)}</>)

const EVERYTHING = `# Title with \`code\`

A paragraph with **bold**, a [file](src/app.ts#L3), <https://example.com> and \\(x^2\\).
<b>raw</b> ![shot](/tmp/shot.png)

> [!WARNING]
> Mind the gap.

1. one
2. two
   - [x] done

| a | b |
| :-- | --: |
| 1 | \`2\` |

\`\`\`ts title=app.ts
const a = 1
\`\`\`

A note[^1].

[^1]: The note.
`

test('a finished reply drawn again is not parsed again, and draws the same', () => {
  expect(keptMarkdownTree('math', EVERYTHING)).toBeUndefined()
  const first = draw(EVERYTHING, reply)
  const tree = keptMarkdownTree('math', EVERYTHING)
  expect(tree).toBeDefined()
  expect(draw(EVERYTHING, reply)).toBe(first)
  // A second parse would have kept a tree of its own.
  expect(keptMarkdownTree('math', EVERYTHING)).toBe(tree)
  // What an earlier pass drew did not change the tree for the next.
  expect(draw(EVERYTHING, reply)).toBe(first)
  // A reply that is one code block is read by a shorter way, and kept as it is.
  const fence = '```ts title=app.ts\nconst kept = 1\n```'
  const block = draw(fence, reply)
  expect(block).toContain('const kept = 1')
  expect(draw(fence, reply)).toBe(block)
})

test('the kept tree is drawn by the surface that asks, not by the one that parsed it', () => {
  const text = 'See [it](src/shared.ts).'
  draw(text, reply)
  const other = draw(text, { ...reply, renderLink: (href, label) => <i data-other={href}>{label}</i> })
  expect(other).toContain('data-other="src/shared.ts"')
  expect(other).not.toContain('data-chat-link')
})

test('the same words are parsed apart as a message and as a reply', () => {
  const text = 'one\ntwo <kbd>K</kbd>'
  const asReply = draw(text, reply)
  const asMessage = draw(text, { ...reply, math: false, repairFileLinks: false, userText: true })
  expect(asMessage).toContain('&lt;kbd&gt;')
  expect(asMessage).not.toBe(asReply)
  expect(draw(text, reply)).toBe(asReply)
})

test('text still streaming, and a document whose links are checked or lines are marked, is not kept', () => {
  draw('streaming words', { ...reply, streaming: true })
  draw('a segment', { ...reply, bare: true })
  draw('a document', { math: true })
  draw('changed lines', { ...reply, lineChanges: [] })
  for (const text of ['streaming words', 'a segment', 'a document', 'changed lines'])
    expect(keptMarkdownTree('math', text)).toBeUndefined()
})

test('the kept trees are bounded, and the one drawn longest ago goes first', () => {
  const size = KEPT_SOURCE_LIMIT / 8
  const source = (n: number) => `${n}`.padEnd(size, 'x')
  const keep = (text: string) => rehypeKeepTree('bound', text)()({ type: 'root', children: [] } as Root)
  for (let n = 0; n < 7; n++) keep(source(n))
  expect(keptMarkdownTree('bound', source(0))).toBeDefined()
  for (let n = 7; n < 9; n++) keep(source(n))
  expect(keptMarkdownTree('bound', source(0))).toBeDefined()
  expect(keptMarkdownTree('bound', source(1))).toBeUndefined()
  // One huge message is not worth all the others.
  keep('y'.repeat(KEPT_SOURCE_LIMIT / 2))
  expect(keptMarkdownTree('bound', 'y'.repeat(KEPT_SOURCE_LIMIT / 2))).toBeUndefined()
  expect(keptMarkdownTree('bound', source(8))).toBeDefined()
})
