// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type {
  ConversationEvent,
  ConversationEventType,
  ConversationSessionFrame,
} from '../../../../../shared/conversation-runtime'
import { ConversationTransportProvider, type ConversationTransport } from './conversationTransport'
import { useConversationSession } from './useConversationSession'

// A chat's last-known conversation in its shared session: drawn only where
// nothing live has come, kept through a join that fails and fails again, and
// replaced whole once the live stream reaches its fence.

let seq = 0
const event = (type: ConversationEventType, text?: string): ConversationEvent => {
  seq++
  return {
    id: `event-${seq}`,
    seq,
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'mock',
    modelId: 'mock',
    createdAt: seq,
    type,
    ...(text ? { payload: { text } } : {}),
  }
}
const kept = [event('user_message', 'Then'), event('turn_completed')]
const live = [...kept, event('user_message', 'Since'), event('turn_completed')]

type Follow = { receive: (frame: ConversationSessionFrame) => void; open: boolean }
let follows: Follow[]
let load: { resolve: (value: { events: ConversationEvent[]; savedAt: number } | null) => void }
let save: ReturnType<typeof vi.fn>
let transport: ConversationTransport
let hook: ReturnType<typeof useConversationSession>
let root: Root

function Harness() {
  hook = useConversationSession('/Users/dev/project', 'workspace', 'agent')
  return null
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  follows = []
  save = vi.fn()
  transport = {
    capabilities: {},
    environment: { id: 'env', label: 'build-box', route: 'ssh:box' },
    subscribe: (_input: unknown, receive: (frame: ConversationSessionFrame) => void) => {
      const follow = { receive, open: true }
      follows.push(follow)
      return () => {
        follow.open = false
      }
    },
    lastKnown: {
      load: () => new Promise((resolve) => (load = { resolve })),
      save,
    },
  } as unknown as ConversationTransport
  root = createRoot(document.createElement('div'))
  await act(async () =>
    root.render(
      <ConversationTransportProvider value={transport}>
        <Harness />
      </ConversationTransportProvider>,
    ),
  )
})

afterEach(() => {
  vi.useRealTimers()
  act(() => root.unmount())
})

/** The live stream of the newest follow, as far as its fence. */
const goLive = async (events = live) =>
  act(async () => {
    const follow = follows.filter((each) => each.open).at(-1)!
    follow.receive({ type: 'snapshot', page: { events, hasMore: false, beforeCursor: null }, generation: 'g' })
    follow.receive({ type: 'synchronized', seq: events.at(-1)!.seq!, generation: 'g' })
  })
const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))

test('a live stream that lands before the kept copy is read is the chat; the copy is never drawn', async () => {
  await goLive()
  await act(async () => load.resolve({ events: kept, savedAt: 1 }))
  await settle()
  expect(hook.lastKnown).toBeNull()
  expect(hook.events.map((each) => each.payload?.text).filter(Boolean)).toEqual(['Then', 'Since'])
})

test('a kept copy is drawn through joins that fail, again and again, and the live one replaces it at its fence', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  await act(async () => load.resolve({ events: kept, savedAt: 1 }))
  await act(async () => vi.advanceTimersByTimeAsync(0))
  expect(hook.lastKnown).toEqual({ savedAt: 1 })
  expect(hook.hydrated).toBe(true)
  expect(hook.caughtUp).toBe(false)
  // The machine does not answer: each join ends in an error and is tried again.
  for (let attempt = 0; attempt < 3; attempt++) {
    await act(async () => follows.at(-1)!.receive({ type: 'error', message: 'Not answering.' }))
    expect(hook.lastKnown).toEqual({ savedAt: 1 })
    expect(hook.events).toEqual(kept)
    await act(async () => vi.advanceTimersByTimeAsync(20_000))
  }
  expect(follows.filter((each) => each.open)).toHaveLength(1)
  // A join part-way in draws nothing yet: the copy stays until the fence.
  await act(async () =>
    follows
      .at(-1)!
      .receive({ type: 'snapshot', page: { events: live, hasMore: false, beforeCursor: null }, generation: 'g' }),
  )
  expect(hook.lastKnown).toEqual({ savedAt: 1 })
  await act(async () => follows.at(-1)!.receive({ type: 'synchronized', seq: live.at(-1)!.seq!, generation: 'g' }))
  expect(hook.lastKnown).toBeNull()
  expect(hook.events.map((each) => each.payload?.text).filter(Boolean)).toEqual(['Then', 'Since'])
  // Nothing kept is saved again as if it were the chat; the live one is, once at rest.
  expect(save).not.toHaveBeenCalled()
  await act(async () => vi.advanceTimersByTimeAsync(1_000))
  expect(save).toHaveBeenCalledExactlyOnceWith(hook.events)
})

test('a join that fails after its snapshot and before its fence leaves the kept copy drawn, read only', async () => {
  await act(async () => load.resolve({ events: kept, savedAt: 1 }))
  await settle()
  const follow = follows.at(-1)!
  await act(async () => {
    follow.receive({ type: 'snapshot', page: { events: live, hasMore: false, beforeCursor: null }, generation: 'g' })
    follow.receive({ type: 'error', message: 'Not answering.' })
  })
  expect(hook.lastKnown).toEqual({ savedAt: 1 })
  expect(hook.events).toEqual(kept)
  expect(hook.error).toBe('Not answering.')
  expect(save).not.toHaveBeenCalled()
})
