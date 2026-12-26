// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { chatWelcome } from '../../../../../../tests/chat-welcome'
import type { ConversationEvent } from '../../../../../shared/conversation-runtime'
import type { ConversationTransport } from './conversationTransport'

// An agent's box, with its chat's session and transport stood in for: what a
// message leaves in the box once it has gone.

const chat = vi.hoisted(() => ({ source: null as unknown, events: [] as unknown[] }))
vi.mock('./chatSource', () => ({ useChatSource: () => chat.source }))
vi.mock('./useConversationSession', () => ({
  useConversationSession: () => ({ events: chat.events, hydrated: true, catchUp: () => undefined }),
}))
vi.mock('./ComposerField', async () => {
  const { createElement } = await import('react')
  return {
    ComposerField: ({ value, onChange }: { value: string; onChange: (value: string) => void }) =>
      createElement('textarea', {
        value,
        onChange: (event: { target: { value: string } }) => onChange(event.target.value),
      }),
  }
})

const { studioConversationTransport } = await import('./conversationTransport')
const { LaneChatView } = await import('./LaneChatView')

const event = (seq: number, type: string, payload: object) =>
  ({ seq, type, payload, createdAt: seq, sessionId: 's1' }) as unknown as ConversationEvent

let root: Root
let host: HTMLElement
let answer: (result: { ok: true } | { ok: false; message: string }) => void
const sent = vi.fn()

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  sent.mockClear()
  const base = studioConversationTransport(() => chatWelcome())
  const transport: ConversationTransport = {
    ...base,
    capabilities: { ...base.capabilities, operate: true, agentMessages: true },
    environment: base.environment,
    messageSubagent: (input) => {
      sent(input.message)
      return new Promise((resolve) => (answer = resolve))
    },
  }
  chat.source = {
    root: '/Users/dev/app',
    remote: null,
    transport,
    binding: {
      agent: { conversation: { providerId: 'claude-agent', modelId: 'opus' } },
      workspaceRoot: '/Users/dev/app',
      session: { sessionId: 's1', capabilities: { messageSubagent: true } },
    },
  }
  chat.events = [
    event(1, 'tool_started', {
      turnId: 't1',
      toolUseId: 'toolu_agent',
      name: 'Agent',
      subagentLane: true,
      subagentType: 'general',
      input: { description: 'Restyle the boxes' },
    }),
    event(2, 'subagent_status', { toolUseId: 'toolu_agent', taskId: 'task-1', status: 'completed', endedAt: 2 }),
  ]
  host = document.createElement('div')
  document.body.appendChild(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function open() {
  root = createRoot(host)
  await act(async () =>
    root.render(
      <LaneChatView
        workspaceId="ws"
        view={{ kind: 'lane', ownerAgentId: 'parent', laneId: 'toolu_agent' }}
        parentName="Atlas"
        crumbs={[]}
        onCrumb={() => undefined}
        onBack={() => undefined}
      />,
    ),
  )
}
const box = () => host.querySelector('textarea')!
async function type(value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box(), value)
    box().dispatchEvent(new Event('input', { bubbles: true }))
  })
}
const send = () => act(async () => host.querySelector<HTMLButtonElement>('button[aria-label="Send"]')!.click())

test('a chat whose agent cannot pass messages on says so, not that it isn’t running', async () => {
  const source = chat.source as { binding: { session: { capabilities: object } } }
  source.binding.session.capabilities = {}
  await open()
  expect(host.textContent).toContain('can’t pass messages to a subagent')
  expect(host.textContent).not.toContain('isn’t running')
})

test('a message that goes once the person has left the agent is not waiting in its box when they come back', async () => {
  await open()
  await type('Use the blue ones')
  await send()
  expect(sent).toHaveBeenCalledWith('Use the blue ones')
  await act(async () => root.unmount())
  await act(async () => answer({ ok: true }))
  await open()
  expect(box().value).toBe('')
})

test('what is typed while a message is on its way stays in the box', async () => {
  await open()
  await type('Use the blue ones')
  await send()
  await type('Use the blue ones And check 320px')
  await act(async () => answer({ ok: true }))
  expect(box().value).toBe('And check 320px')
  await type('')
})

test('a message that did not go stays in the box, with why above it', async () => {
  await open()
  await type('Use the blue ones')
  await send()
  await act(async () => answer({ ok: false, message: 'mac-mini is offline.' }))
  expect(box().value).toBe('Use the blue ones')
  expect(host.querySelector('[data-tray-warning-area]')?.textContent).toContain('mac-mini is offline.')
})

test('an agent at work with no step to show yet says that what it finds will come here', async () => {
  chat.events = [chat.events[0]!]
  await open()
  expect(host.textContent).toContain('No steps to show yet. What it finds will appear here.')
  await act(async () => root.unmount())
  chat.events = [
    ...chat.events,
    event(2, 'tool_started', {
      turnId: 't1',
      toolUseId: 'toolu_read',
      parentToolUseId: 'toolu_agent',
      name: 'Read',
      input: { file_path: 'a.ts' },
    }),
  ]
  await open()
  expect(host.textContent).not.toContain('No steps to show yet')
})
