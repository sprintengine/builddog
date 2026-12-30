import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import {
  connect,
  webSocketTransport,
  type ConversationEventStream,
  type ConversationFollowFrame,
} from '../../../packages/client-runtime/src/public'
import { TAILNET_SCOPES } from '../../../packages/studio-protocol/src/tailnet-types'
import { createMemoryChannel, type MemoryChannelEnd } from '../../../tests/memory-channel'
import { memoryWebSocketClass } from '../../../tests/memory-websocket'
import { tailnetDeviceGrant } from '../../main/automation/tailnet/tailnet-studio-endpoint'
import { createConversationModelCatalog } from '../../main/conversation-model-catalog'
import { ConversationRuntime } from '../../main/conversation-runtime'
import { createMockConversationProvider } from '../../main/providers/mock-conversation-provider'
import { createStudioConversationBackend } from '../../main/studio-rpc/studio-conversation-backend'
import type { ConversationProviderAdapter } from '../../main/providers/conversation-provider-adapter'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import type { TailnetDevice } from '../../shared/tailnet'
import { testChatDatabase } from '../../../tests/studio-database'
import { createConversationGatewayHost } from '../core/conversation-host'
import { createTicketAuthenticator, framePortStream, mintStudioTicket } from './studio-frame-port'
import { createStudioRpcServer } from './studio-rpc-server'

// A client that comes back to a chat which went on without it for longer than
// a catch-up carries: it is sent the chat's newest turns instead, and goes on
// from there. The chat log, the runtime, the Studio RPC and the client runtime
// that every client shares are the real ones, over a socket in memory.

const cleanups: Array<() => Promise<unknown> | unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

const TURN_LIMIT = 10
const MOCK = createMockConversationProvider()

type Client = 'window' | 'paired machine'
type Reply = { pieces: number; size: number }

/** Answers each message with as many pieces of text, each of `size` characters, as `reply` says. */
function talker(reply: Reply): ConversationProviderAdapter {
  return {
    ...MOCK,
    sendTurn: ({ sessionId, workspaceId, agentId, providerId, modelId, turnId }) => {
      const event = (type: ConversationEvent['type'], text?: string): ConversationEvent => ({
        id: '',
        sessionId,
        workspaceId,
        agentId,
        providerId,
        modelId,
        type,
        createdAt: 0,
        payload: { turnId, ...(text === undefined ? {} : { text }) },
      })
      return [
        event('turn_started'),
        ...Array.from({ length: reply.pieces }, () => event('content_delta', 'x'.repeat(reply.size))),
        event('turn_completed'),
      ]
    },
  }
}

async function studio(client: Client, agentId = 'agent') {
  const chat = { workspaceId: 'chat', agentId }
  const reply: Reply = { pieces: 1, size: 10 }
  const root = await mkdtemp(join(tmpdir(), 'studio-catch-up-'))
  const project = join(root, 'project')
  await mkdir(project)
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [talker(reply)],
    getProviderById: () => undefined,
  })
  const host = createConversationGatewayHost(
    runtime,
    () => project,
    () => [{ workspaceId: 'chat', workspaceRoot: project }],
    () => 'auto',
    () => 'Chat',
    createConversationModelCatalog({
      listClis: () => [],
      readDiscovered: async () => ({}),
      userModels: () => undefined,
    }),
  )
  const server = createStudioRpcServer({
    dataDir: join(root, 'data'),
    version: 'test',
    environmentId: 'studio-catch-up',
    backend: createStudioConversationBackend({
      host,
      launch: async () => ({ ok: false, message: 'Not served by this test.' }) as never,
      listSessions: (input) => runtime.listSessions(input),
      stopSession: (input) => runtime.stopSession(input),
      getWorkspaceAgents: () => [],
    }),
    authenticator: createTicketAuthenticator(mintStudioTicket()),
  })
  const grant = tailnetDeviceGrant({ id: 'device', name: 'Device', scopes: [...TAILNET_SCOPES] } as TailnetDevice)
  let open: MemoryChannelEnd | null = null
  let reachable = true
  const connected = await connect({
    client: { name: 'BuildDog window' },
    transport: webSocketTransport({
      ticket: async () => {
        const ticket = mintStudioTicket()
        return { url: `ws://127.0.0.1:1/ws?ticket=${encodeURIComponent(ticket)}`, token: ticket }
      },
      WebSocket: memoryWebSocketClass((url) => {
        const ticket = new URL(url).searchParams.get('ticket')
        if (!ticket || !reachable) return null
        const [serverEnd, clientEnd] = createMemoryChannel()
        server.attach(
          framePortStream(serverEnd),
          client === 'window'
            ? { authenticator: createTicketAuthenticator(ticket), ownWindow: true }
            : {
                authenticator: createTicketAuthenticator(ticket, { grant: () => grant }),
                ownWindow: false,
                ownViewFor: (given) => given.owner,
                pairedDevice: true,
                audited: true,
              },
        )
        open = serverEnd
        return clientEnd
      }),
    }),
  })
  cleanups.push(
    () => rm(root, { recursive: true, force: true }),
    () => runtime.shutdown(),
    () => server.stop(),
    () => connected.close(),
  )
  const started = await runtime.startSession({
    workspaceRoot: project,
    ...chat,
    providerId: MOCK.id,
    modelId: MOCK.listModels()[0],
  })
  assert.ok(started.ok)
  const { sessionId } = started.session
  let head = 0
  cleanups.push(
    runtime.onEvent((event) => {
      head = Math.max(head, event.seq ?? 0)
    }),
  )
  return {
    /** The number of the last event that the chat published. */
    head: () => head,
    follow: (cursor?: { afterSeq: number; generation: string }) =>
      connected.conversations.events(chat, { turnLimit: TURN_LIMIT, ...(cursor ? { cursor } : {}) }),
    async say(message: string, answer: Reply = { pieces: 1, size: 10 }) {
      Object.assign(reply, answer)
      assert.ok((await runtime.sendTurn({ sessionId, message })).ok)
    },
    /** The connection drops, and none is made until `comeBack`. */
    goAway() {
      reachable = false
      open?.close()
    },
    comeBack() {
      reachable = true
      connected.wake()
    },
  }
}

/** What the stream says up to the first frame that passes `done`. */
async function readTo(stream: ConversationEventStream, done: (frame: ConversationFollowFrame) => boolean) {
  const frames: ConversationFollowFrame[] = []
  for (;;) {
    const next = await stream.next()
    assert.ok(!next.done, 'the stream goes on')
    frames.push(next.value)
    if (done(next.value)) return frames
  }
}
const joined = (stream: ConversationEventStream) => readTo(stream, (frame) => frame.type === 'synchronized')

/** That a join is one snapshot of the chat's last ten turns, up to its newest event. */
function assertNewestTurns(frames: ConversationFollowFrame[], head: number): void {
  assert.deepEqual(
    frames.map((frame) => frame.type),
    ['snapshot', 'synchronized'],
  )
  const [snapshot, fence] = frames
  assert.ok(snapshot.type === 'snapshot' && fence.type === 'synchronized')
  assert.equal(snapshot.reset, true)
  assert.deepEqual(
    snapshot.page.events.filter((event) => event.type === 'user_message').map((event) => event.payload?.text),
    Array.from({ length: TURN_LIMIT }, (_, index) => `Message ${MISSED_TURNS - TURN_LIMIT + 1 + index}`),
  )
  assert.equal(snapshot.page.events.at(-1)?.seq, head)
  assert.equal(snapshot.page.hasMore, true)
  assert.equal(fence.seq, head)
}

/** The turns that the client misses, each answered so that together they are past one of a catch-up's two limits. */
const MISSED_TURNS = 12
const GAPS: Array<{ gap: string; answer: Reply }> = [
  { gap: 'more events than a catch-up carries', answer: { pieces: 200, size: 10 } },
  { gap: 'more bytes than a catch-up carries', answer: { pieces: 1, size: 200_000 } },
]

for (const { gap, answer } of GAPS) {
  for (const { client, agentId, who } of [
    { client: 'window' as const, agentId: 'agent', who: 'a window' },
    { client: 'window' as const, agentId: 'agent-sub', who: "a window on a sub-agent's chat" },
    { client: 'paired machine' as const, agentId: 'agent', who: 'a paired machine' },
  ])
    test(`${who} that missed ${gap} is sent the newest turns and goes on from them`, async () => {
      const at = await studio(client, agentId)
      await at.say('Before')
      const stream = at.follow()
      await joined(stream)

      at.goAway()
      for (let turn = 1; turn <= MISSED_TURNS; turn++) await at.say(`Message ${turn}`, answer)
      const missedTo = at.head()
      at.comeBack()
      assertNewestTurns(await joined(stream), missedTo)

      // What is said next arrives after the snapshot, each event once.
      await at.say('Go on.')
      const live = await readTo(stream, (frame) => frame.type === 'event' && frame.event.type === 'turn_completed')
      const seqs = live.map((frame) => (frame.type === 'event' ? frame.event.seq : frame.type))
      assert.deepEqual(
        seqs,
        Array.from({ length: at.head() - missedTo }, (_, index) => missedTo + 1 + index),
      )
    })

  test(`a client left at the start of a chat with ${gap} is sent its newest turns`, async () => {
    const at = await studio('window')
    for (let turn = 1; turn <= MISSED_TURNS; turn++) await at.say(`Message ${turn}`, answer)
    const fence = (await joined(at.follow())).at(-1)
    assert.ok(fence?.type === 'synchronized' && fence.generation)
    // Where an empty snapshot left a client: at the start of this very log.
    const again = await joined(at.follow({ afterSeq: 0, generation: fence.generation }))
    assertNewestTurns(again, at.head())
  })
}
