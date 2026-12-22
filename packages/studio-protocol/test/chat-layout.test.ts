import assert from 'node:assert/strict'
import { test } from 'vitest'

import { STUDIO_CHAT_LAYOUT_MAX_BYTES, parseStudioChatLayout } from '../src/chat-layout'

// A chat's layout as it travels between machines: what is kept, what is
// dropped inside it, and what is refused whole.

const files = { type: 'tabset', weight: 20, dock: 'left', tools: ['files'] }
const chats = { type: 'tabset', weight: 80, chats: true, tools: [] }

test('a layout with one strip of chats reads as it was sent', () => {
  const layout = { type: 'row', children: [files, chats] }
  assert.deepEqual(parseStudioChatLayout(layout), layout)
})

test('an unknown tool, a second copy of a single tool and an empty strip are dropped', () => {
  const parsed = parseStudioChatLayout({
    type: 'row',
    children: [
      { type: 'tabset', tools: ['files', 'files', 'teleporter'] },
      { type: 'tabset', tools: ['git', 'git'] },
      { type: 'tabset', tools: ['git'] },
      chats,
    ],
  })
  assert.deepEqual(parsed, {
    type: 'row',
    children: [{ type: 'tabset', tools: ['files'] }, { type: 'tabset', tools: ['git'] }, chats],
  })
})

// The agent's summary was a tool of a layout before it became a card over the chat.
test('a layout saved with the agent summary in it reads without it, and the tool in front stays in front', () => {
  const parsed = parseStudioChatLayout({
    type: 'row',
    children: [
      { type: 'tabset', dock: 'left', tools: ['agent', 'files', 'git'], selected: 2 },
      chats,
      { type: 'tabset', weight: 30, dock: 'right', tools: ['agent'] },
    ],
  })
  assert.deepEqual(parsed, {
    type: 'row',
    children: [{ type: 'tabset', dock: 'left', tools: ['files', 'git'], selected: 1 }, chats],
  })
})

test('the place for open files stands with no tools of its own, and only one strip has it', () => {
  const editor = { type: 'tabset', weight: 36, dock: 'beside', editor: true, tools: [] }
  assert.deepEqual(parseStudioChatLayout({ type: 'row', children: [files, chats, editor] }), {
    type: 'row',
    children: [files, chats, editor],
  })
  assert.deepEqual(
    parseStudioChatLayout({ type: 'row', children: [{ ...files, editor: true }, chats, editor] }),
    { type: 'row', children: [{ ...files, editor: true }, chats] },
    'a second place for open files is an empty strip, and goes',
  )
})

test('a layout with no strip of chats, or two, is not one', () => {
  assert.equal(parseStudioChatLayout({ type: 'row', children: [files] }), null)
  assert.equal(parseStudioChatLayout({ type: 'row', children: [chats, chats] }), null)
  assert.equal(parseStudioChatLayout({ type: 'tabset', tools: [] }), null)
  assert.equal(parseStudioChatLayout('row'), null)
})

test('a layout larger than a list can carry is refused whole', () => {
  // Rows nest at most eight deep, so a long layout is many rows side by side.
  const wrapped = (node: unknown, depth: number): unknown =>
    depth === 0 ? node : { type: 'row', weight: 33.333333333333336, children: [wrapped(node, depth - 1)] }
  const terminals = Array.from({ length: 23 }, () => wrapped({ type: 'tabset', tools: ['terminal'] }, 8))
  const layout = { type: 'row', children: [chats, ...terminals] }
  assert.ok(JSON.stringify(layout).length > STUDIO_CHAT_LAYOUT_MAX_BYTES)
  assert.equal(parseStudioChatLayout(layout), null)
})
