import { afterEach, expect, test, vi } from 'vitest'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import type { ConversationSessionSummary } from '../../../shared/conversation-runtime'
import { createEnvironmentChatSource, followEnvironmentChats } from '../studio/environmentChats'
import type { EnvironmentHold } from '../studio/environmentStudio'
import { createConversationSessionsStore } from './conversationSessionsStore'

// The window's session list beside the other machines that the window follows:
// what they do is read from their own sources, and is no reason to read this
// list again, nor to reach a machine that the window leaves at rest.

const list = vi.hoisted(() => vi.fn(async () => ({ ok: true, sessions: [] })))
vi.mock('../components/panels/agentChat/windowChat', () => ({
  windowChatServices: () => ({ sessions: { list, onLifecycleEvent: () => () => undefined } }),
}))

function machine() {
  const pushes = new Set<(payload: unknown) => void>()
  const sessions: ConversationSessionSummary[] = []
  const client = {
    state: 'open',
    welcome: { environment: { id: 'env-box' } },
    supports: () => true,
    grant: { scopes: ['workspaces:read'] },
    request: async (method: string) =>
      method === 'conversation.list' ? { conversations: [] } : { ok: true, sessions: [...sessions] },
    rpc: { 'workspaces.list': async () => ({ workspaces: [] }) },
    subscribe: (_topic: string, _params: unknown, listener: { onPayload(payload: unknown): void }) => {
      pushes.add(listener.onPayload)
      return () => pushes.delete(listener.onPayload)
    },
    closed: new Promise<void>(() => undefined),
  }
  const hold = vi.fn((): EnvironmentHold => ({
    client: Promise.resolve(client as unknown as StudioClient),
    onState: () => () => undefined,
    release: () => undefined,
  }))
  return {
    hold,
    push: (type: string) => {
      for (const push of [...pushes]) push({ type, sessionId: 's-1', workspaceId: 'w-1', agentId: 'agent-1' })
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 20))

afterEach(() => {
  followEnvironmentChats([])
  vi.unstubAllGlobals()
  list.mockClear()
})

test("another machine's work does not read this window's own list again", async () => {
  vi.stubGlobal('window', { api: { studioWindowTicket: () => undefined } })
  const box = machine()
  followEnvironmentChats([{ route: 'ssh:box', name: 'build-box' }], (target) =>
    createEnvironmentChatSource(target, { hold: box.hold, settleMs: 1, cache: null, snapshots: null }),
  )
  await settle()
  const stop = createConversationSessionsStore({ refreshMs: 1 }).subscribe(() => undefined)
  await settle()
  expect(list).toHaveBeenCalledTimes(1)
  for (const type of ['turn_started', 'tool_started', 'tool_output', 'turn_completed']) {
    box.push(type)
    await settle()
  }
  expect(list).toHaveBeenCalledTimes(1)
  stop()
})

test("reading this window's own list reaches no machine that rests", async () => {
  vi.stubGlobal('window', { api: { studioWindowTicket: () => undefined } })
  const debian = machine()
  followEnvironmentChats([{ route: 'wsl:Debian', name: 'Debian', resting: true }], (target) =>
    createEnvironmentChatSource(target, { hold: debian.hold, settleMs: 1, cache: null, snapshots: null }),
  )
  const stop = createConversationSessionsStore({ refreshMs: 1 }).subscribe(() => undefined)
  await settle()
  expect(debian.hold).not.toHaveBeenCalled()
  stop()
})
