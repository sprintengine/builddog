import { expect, test } from 'vitest'

import { replyTextAfter } from '../../../packages/conversation-protocol/src/public'
import { CLAUDE_AGENT_PROVIDER_ID, mapSdkMessage } from './claude-agent-provider'

// The main chain's reply text reaches the chat from its stream. When a
// request stalls, Claude Code retries it without streaming, and that reply
// arrives only as the finished assistant message: the chat must show it, and
// must still not show a streamed reply twice.

function mapperState() {
  return {
    sessionId: 'conv_1',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: CLAUDE_AGENT_PROVIDER_ID,
    modelId: 'sonnet',
    providerSessionId: 'native' as string | null,
    turn: { turnId: 'turn_1' } as { turnId: string } | null,
    queryCostUsd: 0,
  }
}

const messageStart = (id: string) => ({
  type: 'stream_event',
  session_id: 'native',
  parent_tool_use_id: null,
  event: { type: 'message_start', message: { id, usage: {} } },
})
const textDelta = (text: string) => ({
  type: 'stream_event',
  session_id: 'native',
  parent_tool_use_id: null,
  event: { type: 'content_block_delta', delta: { type: 'text_delta', text } },
})
const assistant = (id: string, content: unknown[], extra: Record<string, unknown> = {}) => ({
  type: 'assistant',
  session_id: 'native',
  parent_tool_use_id: null,
  message: { id, model: 'claude-opus-5-5', role: 'assistant', content },
  ...extra,
})
const texts = (events: ReturnType<typeof mapSdkMessage>) =>
  events.filter((event) => event.type === 'content_delta').map((event) => event.payload?.text)

test('a reply fetched without streaming shows its text from the finished message', () => {
  const state = mapperState()
  const events = mapSdkMessage(
    state,
    assistant('msg_retry', [
      { type: 'thinking', thinking: '' },
      { type: 'text', text: 'The full report.' },
    ]),
  )
  expect(texts(events)).toEqual(['The full report.'])
})

test('a streamed reply is not shown again when its finished message arrives', () => {
  const state = mapperState()
  mapSdkMessage(state, messageStart('msg_1'))
  expect(texts(mapSdkMessage(state, textDelta('Hello')))).toEqual(['Hello'])
  expect(texts(mapSdkMessage(state, assistant('msg_1', [{ type: 'text', text: 'Hello' }])))).toEqual([])
  // The same request's tool call, its own assistant message, adds no text.
  const tool = mapSdkMessage(state, assistant('msg_1', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }]))
  expect(texts(tool)).toEqual([])
  expect(tool.map((event) => event.type)).toContain('tool_started')
})

test('text an earlier attempt streamed does not hide the retry that never streamed', () => {
  const state = mapperState()
  mapSdkMessage(state, messageStart('msg_stalled'))
  mapSdkMessage(state, textDelta('Partial'))
  const retried = mapSdkMessage(state, assistant('msg_retry', [{ type: 'text', text: 'Partial and the rest.' }]))
  expect(texts(retried)).toEqual(['Partial and the rest.'])
})

test('after a streamed request, a later unstreamed one still shows its text', () => {
  const state = mapperState()
  mapSdkMessage(state, messageStart('msg_1'))
  mapSdkMessage(state, textDelta('Looking.'))
  mapSdkMessage(state, assistant('msg_1', [{ type: 'text', text: 'Looking.' }]))
  const later = mapSdkMessage(state, assistant('msg_2', [{ type: 'text', text: 'Done.' }]))
  expect(texts(later)).toEqual(['Done.'])
})

test('a message the CLI made up for an error is not shown as the reply', () => {
  const state = mapperState()
  const synthetic = mapSdkMessage(state, {
    ...assistant('msg_err', [{ type: 'text', text: 'API Error: overloaded' }]),
    message: { id: 'msg_err', model: '<synthetic>', role: 'assistant', content: [{ type: 'text', text: 'API Error' }] },
  })
  expect(texts(synthetic)).toEqual([])
  const limited = mapSdkMessage(
    state,
    assistant('msg_limit', [{ type: 'text', text: 'You have hit your limit' }], { error: 'rate_limit' }),
  )
  expect(texts(limited)).toEqual([])
})

// A request that dies part way leaves the start of a reply in the chat, and
// the next attempt writes the reply again from its start, under a new id.
const reply = (events: ReturnType<typeof mapSdkMessage>) =>
  events
    .filter((event) => event.type === 'content_delta')
    .reduce((text, event) => replyTextAfter(text, event.payload), '')

test('a reply tried again takes the place of what the first attempt wrote', () => {
  for (const unstreamed of [false, true]) {
    const state = mapperState()
    const second = unstreamed
      ? [assistant('msg_2', [{ type: 'text', text: 'Partial and the rest.' }])]
      : [messageStart('msg_2'), textDelta('Partial '), textDelta('and the rest.')]
    const events = [
      messageStart('msg_0'),
      textDelta('Looking.'),
      assistant('msg_0', [{ type: 'text', text: 'Looking.' }]),
      messageStart('msg_1'),
      textDelta(' Par'),
      textDelta('tial'),
      ...second,
    ].flatMap((message) => mapSdkMessage(state, message))
    expect(reply(events)).toBe('Looking.Partial and the rest.')
  }
})

test('text that a finished message holds stays when the request dies after it', () => {
  // Claude Code keeps the block and asks the model to go on from there.
  const state = mapperState()
  const events = [
    messageStart('msg_1'),
    textDelta('First part.'),
    assistant('msg_1', [{ type: 'text', text: 'First part.' }]),
    textDelta(' Seco'),
    messageStart('msg_2'),
    textDelta(' Second part.'),
  ].flatMap((message) => mapSdkMessage(state, message))
  expect(reply(events)).toBe('First part. Second part.')
})

test('an attempt that goes straight to a tool leaves nothing of the text before it', () => {
  const state = mapperState()
  const events = [
    messageStart('msg_1'),
    textDelta('Partial'),
    messageStart('msg_2'),
    assistant('msg_2', [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: {} }]),
  ].flatMap((message) => mapSdkMessage(state, message))
  expect(reply(events)).toBe('')
  expect(events.at(-1)?.type).toBe('tool_started')
})
