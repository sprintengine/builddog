import assert from 'node:assert/strict'
import { test } from 'vitest'

import { DEFAULT_CHAT_LINE_PARTS, readChatLineParts } from './chat-line-parts'

test('the stored parts are read as they are, and a missing one as its default', () => {
  const iconOnly = { icon: true, name: false, connection: false }
  assert.deepEqual(readChatLineParts(iconOnly, 'both'), iconOnly)
  assert.deepEqual(readChatLineParts({ name: false, connection: 'yes' }), iconOnly)
})

test('the older choice of four reads as the parts it showed', () => {
  assert.deepEqual(readChatLineParts(undefined, 'title'), { icon: false, name: false, connection: false })
  assert.deepEqual(readChatLineParts(undefined, 'project'), { icon: true, name: true, connection: false })
  assert.deepEqual(readChatLineParts(undefined, 'connection'), { icon: false, name: false, connection: true })
  assert.deepEqual(readChatLineParts(undefined, 'both'), { icon: true, name: true, connection: true })
})

test('nothing stored, or anything unreadable, is the default', () => {
  for (const stored of [undefined, null, 'icon', [true]])
    assert.deepEqual(readChatLineParts(stored, 'toString'), DEFAULT_CHAT_LINE_PARTS)
})
