import assert from 'node:assert/strict'
import { test } from 'vitest'

import { replyTextAfter } from '../../packages/conversation-protocol/src/public'
import { createSecretMask } from '../server/agent-secrets/secret-mask'
import type { ConversationEvent } from '../shared/conversation-runtime'
import { ConversationSecretStream } from './conversation-secret-stream'

// A value that a command or an agent prints never reaches a chat's record,
// however its text is cut, and everything around it does.

const VALUE = 'made-up"value-93471'

function stream() {
  const mask = createSecretMask()
  mask.add(VALUE)
  const masked = new ConversationSecretStream(mask)
  const send = (type: ConversationEvent['type'], payload: Record<string, unknown>) =>
    masked.take('chat', { id: '', sessionId: 's', type, createdAt: 0, payload } as unknown as ConversationEvent)
  return { mask, send }
}
const joined = (events: ConversationEvent[], key: string) => events.map((event) => event.payload?.[key] ?? '').join('')

test('a value cut anywhere in streamed words is masked, and no other word is lost', () => {
  for (let cut = 1; cut < VALUE.length; cut += 1) {
    const { send } = stream()
    const events = [
      ...send('content_delta', { turnId: 't', text: `The key is ${VALUE.slice(0, cut)}` }),
      ...send('content_delta', { turnId: 't', text: `${VALUE.slice(cut)}, made` }),
      ...send('turn_completed', { turnId: 't' }),
    ]
    assert.equal(joined(events, 'text'), 'The key is [redacted], made')
    assert.equal(events.at(-1)!.type, 'turn_completed')
  }
})

test('words that only began like a value go out ahead of what follows them', () => {
  const { send } = stream()
  assert.deepEqual(
    send('content_delta', { turnId: 't', text: 'It is made' }).map((event) => event.payload!.text),
    ['It is '],
  )
  assert.deepEqual(
    send('tool_started', { toolUseId: 'a' }).map((event) => [event.type, event.payload!.text]),
    [
      ['content_delta', 'made'],
      ['tool_started', undefined],
    ],
  )
})

test('output is masked as it is appended, as it is replaced, and at its end', () => {
  const { send } = stream()
  const output = (text: string, more: Record<string, unknown>) =>
    send('tool_output', { toolUseId: 'a', output: text, ...more })
  const appended = { partial: true, outputMode: 'append' }
  assert.equal(
    joined(
      [
        ...output('key=made-up"va', appended),
        ...output('lue-93471\nend m', appended),
        ...output('', { outputMode: 'append' }),
      ],
      'output',
    ),
    'key=[redacted]\nend m',
  )
  assert.equal(joined(output('key=made-up', { partial: true }), 'output'), 'key=')
  assert.equal(joined(output(`key=${VALUE}`, {}), 'output'), 'key=[redacted]')
})

test('a value inside JSON, an address or a nested input is masked, and a short one is left alone', () => {
  const { mask, send } = stream()
  const [event] = send('tool_started', { input: { command: `echo '${VALUE}'`, all: [JSON.stringify({ k: VALUE })] } })
  assert.equal(JSON.stringify(event).includes('93471'), false)
  assert.equal(mask.text(`?k=${encodeURIComponent(VALUE)}`), '?k=[redacted]')
  mask.add('abc')
  assert.equal(mask.text('abc'), 'abc')
})

test('text that a delta takes back is taken back once, though its own end waits', () => {
  const { send } = stream()
  const events = [
    ...send('content_delta', { turnId: 't', text: `Say ${VALUE} ma` }),
    ...send('content_delta', { turnId: 't', text: 'Say made', withdraws: `Say ${VALUE} ma` }),
    ...send('content_delta', { turnId: 't', text: ' it.' }),
    ...send('turn_completed', { turnId: 't' }),
  ]
  const text = events
    .filter((event) => event.type === 'content_delta')
    .reduce((said, event) => replyTextAfter(said, event.payload), '')
  assert.equal(text, 'Say made it.')
  assert.doesNotMatch(JSON.stringify(events), /93471/u)
})
