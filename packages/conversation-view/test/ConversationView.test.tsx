// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ConversationView } from '../src/ConversationView.js'
import { safeTokenValue, themeStyle } from '../src/theme.js'
import type { ConversationFollowSource } from '../src/timeline.js'

let root: Root | null = null
let host: HTMLElement | null = null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root?.unmount())
  host?.remove()
})

const event = (seq: number, type: string, payload: Record<string, unknown>) => ({
  id: `e${seq}`,
  sessionId: 's1',
  workspaceId: 'ws-1',
  agentId: 'agent-1',
  providerId: 'mock-provider',
  type,
  createdAt: 1_000 + seq,
  seq,
  payload,
})

const GREEN_BUILD = [
  event(1, 'user_message', { turnId: 't1', text: 'Is the build green?' }),
  event(2, 'turn_started', { turnId: 't1' }),
  event(3, 'content_delta', {
    turnId: 't1',
    text: 'Yes. See [the run](https://example.com/run) and `npm test`.',
  }),
  event(4, 'turn_completed', { turnId: 't1' }),
]

/** A source that answers with `events`, and stops when it is let go, as a stream does. */
function source(events: ReturnType<typeof event>[] = GREEN_BUILD): ConversationFollowSource {
  return {
    follow: (_ref, _options, onFrame) => {
      let stopped = false
      queueMicrotask(() => {
        if (stopped) return
        onFrame({ type: 'snapshot', page: { events, hasMore: false, beforeCursor: null } } as never)
        onFrame({ type: 'synchronized', seq: events.length })
      })
      return () => {
        stopped = true
      }
    },
    loadEarlier: async () => ({ ok: false, message: 'none' }),
  }
}

/** Draw `view` and let its source answer. */
async function draw(view: React.ReactElement): Promise<void> {
  await act(async () => root?.render(view))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
}
const CHAT = { workspaceId: 'ws-1', agentId: 'agent-1' }

test('draws a conversation read-only in a shadow root of its own, links going to the page', async () => {
  const onLink = vi.fn()
  await draw(<ConversationView source={source()} conversation={CHAT} onLink={onLink} />)
  const shadow = host?.querySelector('div')?.shadowRoot
  expect(shadow).toBeTruthy()
  // Nothing of it leaks into the page's own DOM.
  expect(host?.textContent).toBe('')
  const text = shadow?.textContent ?? ''
  expect(text).toContain('Is the build green?')
  expect(text).toContain('npm test')
  expect(shadow?.querySelector('button, input, textarea, form')).toBeNull()
  const link = shadow?.querySelector('a') as HTMLAnchorElement
  await act(async () => link.click())
  expect(onLink).toHaveBeenCalledWith('https://example.com/run')
})

test('agent-written markup is text, never HTML', async () => {
  const unsafe = source([event(1, 'user_message', { turnId: 't1', text: '<img src=x onerror=alert(1)>' })])
  await draw(<ConversationView source={unsafe} conversation={CHAT} isolation="none" />)
  expect(host?.querySelector('img')).toBeNull()
  expect(host?.textContent).toContain('<img src=x onerror=alert(1)>')
})

test('permissions answered together say how they were answered once', async () => {
  const asked = (seq: number, id: string) => [
    event(seq, 'approval_requested', { turnId: 't1', requestId: id, action: 'Edit', summary: `${id}.ts` }),
    event(seq + 1, 'approval_resolved', { turnId: 't1', requestId: id, approved: true }),
  ]
  const events = [
    event(1, 'user_message', { turnId: 't1', text: 'Rename it' }),
    event(2, 'turn_started', { turnId: 't1' }),
    ...asked(3, 'a'),
    ...asked(5, 'b'),
    event(7, 'content_delta', { turnId: 't1', text: 'Done.' }),
    event(8, 'turn_completed', { turnId: 't1' }),
  ]
  await draw(<ConversationView source={source(events)} conversation={CHAT} isolation="none" />)
  expect([...(host?.querySelectorAll('.se-note') ?? [])].map((note) => note.textContent)).toEqual(['Approved 2 files'])
})

test('what the agent said between its steps is drawn before the step it introduced', async () => {
  const step = (seq: number, id: string, path: string) => [
    event(seq, 'tool_started', { turnId: 't1', toolUseId: id, name: 'Read', summary: `Read: ${path}` }),
    event(seq + 1, 'tool_output', { turnId: 't1', toolUseId: id, status: 'ok', preview: 'ok' }),
  ]
  const events = [
    event(1, 'user_message', { turnId: 't1', text: 'Look around' }),
    event(2, 'turn_started', { turnId: 't1' }),
    ...step(3, 'first', 'one.ts'),
    event(5, 'content_delta', { turnId: 't1', text: 'Now the second file.' }),
    ...step(6, 'second', 'two.ts'),
    event(8, 'content_delta', { turnId: 't1', text: 'Both look fine.' }),
    event(9, 'turn_completed', { turnId: 't1' }),
  ]
  await draw(<ConversationView source={source(events)} conversation={CHAT} isolation="none" />)
  const text = host?.querySelector('[role=log]')?.textContent ?? ''
  const order = ['one.ts', 'Now the second file.', 'two.ts', 'Both look fine.'].map((part) => text.indexOf(part))
  expect(order).not.toContain(-1)
  expect(order).toEqual([...order].sort((a, b) => a - b))
})

test('a conversation opens under StrictMode, which mounts every effect twice', async () => {
  await draw(
    <React.StrictMode>
      <ConversationView source={source()} conversation={CHAT} isolation="none" />
    </React.StrictMode>,
  )
  expect(host?.textContent).toContain('Is the build green?')
})

test('a token value cannot escape its declaration', () => {
  expect(safeTokenValue('#123456')).toBe('#123456')
  expect(safeTokenValue('red; } body { display: none')).toBeNull()
  expect(themeStyle('dark', { bg: '#000000' })['--se-bg']).toBe('#000000')
  expect(themeStyle('light', { bg: 'red;}' })['--se-bg']).toBe('#eaeef2')
})
