import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, test, vi } from 'vitest'

import {
  connect,
  webSocketTransport,
  type ConversationEventStream,
  type ConversationFollowFrame,
  type StudioClient,
} from '../../packages/client-runtime/src/public'
import type { StudioGrant } from '../../packages/studio-protocol/src/public'
import { TAILNET_SCOPES } from '../../packages/studio-protocol/src/tailnet-types'
import { tailnetDeviceGrant } from '../../src/main/automation/tailnet/tailnet-studio-endpoint'
import {
  acceptPerMessageDeflate,
  createMessageDeflater,
  type MessageDeflater,
} from '../../src/main/automation/tailnet/websocket-deflate'
import { encodeTextFrame } from '../../src/main/automation/tailnet/websocket-frames'
import { createConversationModelCatalog } from '../../src/main/conversation-model-catalog'
import { ConversationRuntime } from '../../src/main/conversation-runtime'
import { conversationLifecycleEvents, type ConversationService } from '../../src/main/conversation-service'
import { createClaudeAgentProvider } from '../../src/main/providers/claude-agent-provider'
import type { ConversationProviderAdapter } from '../../src/main/providers/conversation-provider-adapter'
import { createStudioChatBackend } from '../../src/main/studio-rpc/studio-chat-backend'
import { createStudioConversationBackend } from '../../src/main/studio-rpc/studio-conversation-backend'
import { workspaceStorePath } from '../../src/main/workspace-store'
import { createEnvironmentChatSource } from '../../src/renderer/src/studio/environmentChats'
import type { EnvironmentHold } from '../../src/renderer/src/studio/environmentStudio'
import { createConversationGatewayHost, type ConversationListWorkspace } from '../../src/server/core/conversation-host'
import { createTicketAuthenticator, framePortStream, mintStudioTicket } from '../../src/server/rpc/studio-frame-port'
import { createStudioRpcServer, type StudioRpcServer } from '../../src/server/rpc/studio-rpc-server'
import type { ConversationEvent, ConversationEventType } from '../../src/shared/conversation-runtime'
import type { TailnetDevice } from '../../src/shared/tailnet'
import { seedChatLog } from '../chat-log-seed'
import { createMemoryChannel } from '../memory-channel'
import { memoryWebSocketClass } from '../memory-websocket'
import { testChatDatabase } from '../studio-database'

// What a chat costs on the wire, in bytes and in calls, as a paired desktop
// and the phone receive it. Every figure is a count, so it is the same on
// every run, and `scripts/measure-wire.mjs` holds each one to a ceiling.
//
// One process holds a machine's Studio and its clients: the conversation
// runtime with a scripted provider as the only stand-in, the conversation
// host and backend, the chat backend, and the Studio RPC server's own
// connection, which does the framing, the snapshot shaping and the
// redaction. Each client is the shared client runtime over an in-memory
// socket, attached as the tailnet listener attaches a paired device
// (`connectDevice` in src/main/studio-rpc/studio-rpc-service.ts). A byte here
// is a byte of a protocol frame as the server writes it: a real socket adds
// its own few bytes of framing to each, and nothing is compressed.
//
// Beside the plain figures, `deflate_bytes` is what the same messages cost on
// a socket compressed with permessage-deflate, as the tailnet listener and
// the web listener compress a phone's or a browser's socket: each message is
// framed as the codec frames it, header included, and compressed by one
// deflater that has carried every message the phone was sent before, so the
// window that it shares with the phone is the one a real socket would have.
//
// No figure depends on the wall clock. A streamed delta waits in the chat's
// log for a flush on a timer, and the runtime sends the text of each flush as
// one delta, so how many pieces share a flush changes what crosses the wire.
// The streamed answer therefore runs on fake timers, with a fixed gap between
// its pieces. The paired desktop's settle before it reads the sessions again
// changes what it asks for too, so that turn runs on fake timers as well.
// The provider's turns are scripted with final tool results only: a running
// tool's partial output is throttled on the clock, and is left out.
//
// Run it with `npm run measure:wire`; it is not part of `npm test`.

/** How the phone and a paired desktop are paired: every scope, as the cross-client gate pairs them. */
const DEVICE_SCOPES = [...TAILNET_SCOPES]
/** The first page a chat opens on: the phone's `TURN_LIMIT` (mobile/src/api/desktopConversations.ts) and the window's (useConversationSession.ts). */
const TURN_LIMIT = 10
/** The paired desktop's own client name (src/renderer/src/studio/environmentStudio.ts). */
const DESKTOP_CLIENT_NAME = 'BuildDog window'
/** The phone's own client name (mobile/src/api/desktopStudio.ts). */
const PHONE_CLIENT_NAME = 'BuildDog phone'

// The long chat: many turns of many steps, each step with a large input or a large output.
const LONG_TURNS = 40
const LONG_STEPS = 30
// The streamed answer: a few hundred small deltas.
const STREAM_DELTAS = 300
/**
 * How far apart the streamed answer's pieces come: about a hundred a second,
 * a fast model sending a token or two at a time. The log's flush window
 * (`DEFAULT_DELTA_FLUSH_MS`, 40 ms) holds four of them.
 */
const STREAM_DELTA_GAP_MS = 10
// The turn on the other machine that a paired desktop watches.
const PAIRED_STEPS = 20
/** How far apart the paired turn's events come: a step that takes a second to start and a second to run. */
const PAIRED_EVENT_GAP_MS = 1_000
// The chats a list holds.
const LISTED_CHATS = 50

const PROVIDER_ID = 'claude-agent'
const MODEL_ID = 'sonnet'
/** The clock of every time the fixture stores, fixed so that the bytes do not move between runs. */
const EPOCH = 1_760_000_000_000

const metrics: Record<string, { value: number; unit: 'bytes' | 'count' }> = {}
const record = (name: string, value: number, unit: 'bytes' | 'count') => {
  assert.ok(Number.isFinite(value), `${name} is a number`)
  metrics[name] = { value, unit }
}

// ── The fixture ─────────────────────────────────────────────────────────────

/** Text of `size` characters, the same on every run. */
const text = (size: number, salt: number) => `line ${salt} of the fixture `.repeat(Math.ceil(size / 20)).slice(0, size)

/** The long chat's history as the chat log stores it, one JSON line per event. */
function longChatLines(workspaceId: string, agentId: string): string {
  const lines: string[] = []
  let seq = 0
  const push = (type: ConversationEventType, payload: Record<string, unknown>) => {
    seq += 1
    lines.push(
      JSON.stringify({
        id: `long-${seq}`,
        seq,
        sessionId: 'long-session',
        workspaceId,
        agentId,
        providerId: PROVIDER_ID,
        modelId: MODEL_ID,
        type,
        createdAt: EPOCH + seq,
        payload,
      }),
    )
  }
  for (let turn = 0; turn < LONG_TURNS; turn++) {
    const turnId = `turn-${turn}`
    push('user_message', { turnId, text: `Turn ${turn}: change the parser and run the tests.` })
    push('turn_started', { turnId })
    for (let step = 0; step < LONG_STEPS; step++) {
      const toolUseId = `${turnId}-step-${step}`
      const file = `/Users/dev/project/src/module-${step}.ts`
      const kind = step % 4
      const [name, input] =
        kind === 0
          ? ['Write', { file_path: file, content: text(30_000, step) }]
          : kind === 1
            ? ['Edit', { file_path: file, old_string: text(3_000, step), new_string: text(3_000, step + 1) }]
            : kind === 2
              ? ['Read', { file_path: file }]
              : ['Bash', { command: `npm test -- module-${step}`, description: `Run the tests of module ${step}` }]
      push('tool_started', { turnId, toolUseId, name, input })
      push('tool_output', { turnId, toolUseId, output: text(kind >= 2 ? 20_000 : 200, step), isError: false })
    }
    push('content_delta', { turnId, text: text(1_500, turn) })
    push('turn_completed', { turnId })
  }
  return `${lines.join('\n')}\n`
}

/** A short chat for the list: one turn and its answer. */
function shortChatLines(workspaceId: string, agentId: string, index: number): string {
  const base = { sessionId: `session-${index}`, workspaceId, agentId, providerId: PROVIDER_ID, modelId: MODEL_ID }
  const events = [
    { type: 'user_message', payload: { turnId: 'turn-0', text: `Look at issue ${index} and fix it.` } },
    { type: 'turn_started', payload: { turnId: 'turn-0' } },
    { type: 'content_delta', payload: { turnId: 'turn-0', text: text(400, index) } },
    { type: 'turn_completed', payload: { turnId: 'turn-0' } },
  ]
  return `${events
    .map((event, offset) =>
      JSON.stringify({
        id: `chat-${index}-${offset + 1}`,
        seq: offset + 1,
        ...base,
        createdAt: EPOCH + offset,
        ...event,
      }),
    )
    .join('\n')}\n`
}

// ── The provider ────────────────────────────────────────────────────────────

/** A provider event before the runtime numbers it. */
type Scripted = { type: ConversationEventType; payload: Record<string, unknown> }

/** What the scripted provider answers each message with. */
const scripts = new Map<string, (turnId: string) => Scripted[]>([
  [
    'stream an answer',
    (turnId) => [
      { type: 'turn_started', payload: { turnId } },
      ...Array.from({ length: STREAM_DELTAS }, (_, index) => ({
        type: 'content_delta' as const,
        payload: { turnId, text: `word${index % 10} and more ` },
      })),
      { type: 'turn_completed', payload: { turnId } },
    ],
  ],
  [
    'run twenty steps',
    (turnId) => [
      { type: 'turn_started', payload: { turnId } },
      ...Array.from({ length: PAIRED_STEPS }, (_, step) => [
        {
          type: 'tool_started' as const,
          payload: {
            turnId,
            toolUseId: `${turnId}-${step}`,
            name: 'Read',
            input: { file_path: `/Users/dev/f${step}.ts` },
          },
        },
        {
          type: 'tool_output' as const,
          payload: { turnId, toolUseId: `${turnId}-${step}`, output: text(2_000, step), isError: false },
        },
      ]).flat(),
      { type: 'content_delta', payload: { turnId, text: 'Done.' } },
      { type: 'turn_completed', payload: { turnId } },
    ],
  ],
])

/** Set while a turn is paced: each scripted event waits for it before it is yielded. */
let pace: (() => Promise<void>) | null = null

/**
 * The Claude Code chat as the runtime sees it, with its turns scripted: the
 * real adapter's capabilities and models, so the list and the welcome carry
 * what a real chat's do, and no CLI started.
 */
function scriptedProvider(): ConversationProviderAdapter {
  const real = createClaudeAgentProvider()
  const event = (
    input: { sessionId: string; workspaceId: string; agentId: string; providerId: string; modelId: string },
    step: Scripted,
  ): ConversationEvent => ({
    id: '',
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    providerId: input.providerId,
    modelId: input.modelId,
    type: step.type,
    createdAt: 0,
    payload: step.payload,
  })
  return {
    id: PROVIDER_ID,
    displayName: real.displayName,
    sessions: 'stateful',
    ...(real.capabilities ? { capabilities: real.capabilities } : {}),
    listModels: () => real.listModels(),
    startSession: (input) => [
      event(input, { type: 'session_started', payload: {} }),
      event(input, { type: 'session_ready', payload: {} }),
    ],
    async *sendTurn(input) {
      const script = scripts.get(input.message)
      assert.ok(script, `a script for "${input.message}"`)
      for (const step of script(input.turnId)) {
        if (pace) await pace()
        yield event(input, step)
      }
    },
    resolveApproval: () => [],
    setPermissionPreset: async () => ({ ok: true }),
    interrupt: () => [],
    stopSession: (input) => [event(input, { type: 'session_closed', payload: {} })],
  }
}

// ── The machine and its clients ─────────────────────────────────────────────

/** What one client's connection carried: each line the server wrote, and each request the client made. */
type Tap = {
  out: string[]
  requests: string[]
  /** The topic of each subscription the client opened, by its id. */
  topics: Map<string, string>
  /** How many of a chat's events, and how many answers, the server has written. */
  events: number
  answers: number
}

type Device = { client: StudioClient; tap: Tap }

/** A paired device's connection, attached as the tailnet listener attaches one (`connectDevice`). */
async function pairDevice(server: StudioRpcServer, name: string): Promise<Device> {
  const grant: StudioGrant = tailnetDeviceGrant({
    id: name.replace(/\W+/gu, '-'),
    name,
    scopes: DEVICE_SCOPES,
  } as TailnetDevice)
  const tap: Tap = { out: [], requests: [], topics: new Map(), events: 0, answers: 0 }
  const WebSocket = memoryWebSocketClass((url) => {
    const ticket = new URL(url).searchParams.get('ticket')
    if (!ticket) return null
    const [serverEnd, deviceEnd] = createMemoryChannel()
    const serverPost = serverEnd.post
    serverEnd.post = (frame) => {
      tap.out.push(frame)
      const written = parseLine(frame)
      if (written && eventOf(written)) tap.events += 1
      if (written?.t === 'res') tap.answers += 1
      serverPost(frame)
    }
    const devicePost = deviceEnd.post
    deviceEnd.post = (frame) => {
      const sent = parseLine(frame)
      if (sent?.t === 'req' && typeof sent.method === 'string') tap.requests.push(sent.method)
      if (sent?.t === 'sub' && typeof sent.id === 'string' && typeof sent.topic === 'string')
        tap.topics.set(sent.id, sent.topic)
      devicePost(frame)
    }
    server.attach(framePortStream(serverEnd), {
      authenticator: createTicketAuthenticator(ticket, { grant: () => grant }),
      ownWindow: false,
      ownViewFor: (given) => given.owner,
      pairedDevice: true,
      audited: true,
    })
    return deviceEnd
  })
  const client = await connect({
    client: { name },
    transport: webSocketTransport({
      ticket: async () => {
        const ticket = mintStudioTicket()
        return { url: `ws://127.0.0.1:1/tailnet/v1/studio?ticket=${encodeURIComponent(ticket)}`, token: ticket }
      },
      WebSocket,
    }),
  })
  return { client, tap }
}

function parseLine(line: string): Record<string, unknown> | null {
  try {
    const value = JSON.parse(line) as unknown
    return value && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    // A chunk of a frame too large for one line is not JSON on its own.
    return null
  }
}

const bytesOf = (lines: readonly string[]) => lines.reduce((total, line) => total + Buffer.byteLength(line), 0)

/** The ids that a run draws at random: a boot's, and a chat session's, an event's or a turn's. */
const RANDOM_ID =
  /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\b(?:conv_evt_|conv_|turn_)[a-z0-9]{6,12}/gu
/** A time on the wall clock, in milliseconds. */
const CLOCK_TIME = /\b1\d{12}\b/gu

/**
 * The phone's socket compressed as a browser's offer is answered: what the
 * messages from `from` to `to` cost there, once the deflater has carried every
 * message before them.
 *
 * What a message compresses to depends on every byte of it, and a few of
 * those bytes differ from run to run: the ids drawn at random, and the times
 * the runtime reads from the clock. Each id is swapped for one of the same
 * length and alphabet, and each time for one a little later than the time
 * before it, both drawn from a generator with a fixed seed. The figure is then
 * the same on every run, and the stand-ins compress no better than the real
 * values do.
 */
function compressedSocket(tap: Tap): (from: number, to: number) => number {
  const negotiated = acceptPerMessageDeflate('permessage-deflate; client_max_window_bits')
  assert.ok(negotiated, 'the offer a browser sends is accepted')
  const deflater: MessageDeflater = createMessageDeflater(negotiated.deflate)
  const ids = new Map<string, string>()
  let seed = 0x2f6b_4a1d
  // A linear congruential generator: the same numbers on every run.
  const draw = (below: number) => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0
    return seed % below
  }
  let time = EPOCH
  const fixed = (line: string) =>
    line
      .replace(RANDOM_ID, (id) => {
        let known = ids.get(id)
        if (!known) {
          const prefix = /^[a-z_]*_/u.exec(id)?.[0] ?? ''
          const alphabet = prefix ? '0123456789abcdefghijklmnopqrstuvwxyz' : '0123456789abcdef'
          known =
            prefix +
            [...id.slice(prefix.length)].map((char) => (char === '-' ? char : alphabet[draw(alphabet.length)])).join('')
          ids.set(id, known)
        }
        return known
      })
      .replace(CLOCK_TIME, () => String((time += draw(1_000))))
  let carried = 0
  return (from, to) => {
    assert.ok(from >= carried, 'a compressed socket is read in order')
    for (; carried < from; carried++) encodeTextFrame(fixed(tap.out[carried]!), deflater)
    let bytes = 0
    for (; carried < to; carried++) bytes += encodeTextFrame(fixed(tap.out[carried]!), deflater).length
    return bytes
  }
}

/** Let every queued microtask, tick and immediate run, until `done` holds. */
async function until(done: () => boolean, what: string): Promise<void> {
  for (let turns = 0; !done(); turns++) {
    assert.ok(turns < 200_000, `waited too long for ${what}`)
    await new Promise((resolve) => setImmediate(resolve))
  }
}

/** Read a stream until a frame passes `done`, collecting what it read. */
async function readUntil(
  stream: ConversationEventStream,
  done: (frame: ConversationFollowFrame) => boolean,
): Promise<ConversationFollowFrame[]> {
  const seen: ConversationFollowFrame[] = []
  for (;;) {
    const step = await stream.next()
    assert.ok(!step.done, 'the stream ended early')
    seen.push(step.value)
    if (done(step.value)) return seen
  }
}

/** The index of the first line from `from` that is a frame of `sub` passing `match`. */
function lineIndex(lines: readonly string[], from: number, match: (frame: Record<string, unknown>) => boolean): number {
  for (let index = from; index < lines.length; index++) {
    const parsed = parseLine(lines[index]!)
    if (parsed && match(parsed)) return index
  }
  return -1
}

const frameOf = (line: Record<string, unknown>) =>
  line.t === 'frame' && line.frame && typeof line.frame === 'object' ? (line.frame as Record<string, unknown>) : null
const eventOf = (line: Record<string, unknown>) => {
  const frame = frameOf(line)
  return frame?.type === 'event' && frame.event && typeof frame.event === 'object'
    ? (frame.event as Record<string, unknown>)
    : null
}

/** Fields that number a frame rather than say what it carries. */
const NUMBERING = new Set(['id', 'seq', 'createdAt', 'updatedAt', 'version', 'revision', 'generation', 'at'])

function withoutNumbering(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutNumbering)
  if (!value || typeof value !== 'object') return value
  return Object.fromEntries(
    Object.entries(value as Record<string, unknown>)
      .filter(([key]) => !NUMBERING.has(key))
      .map(([key, item]) => [key, withoutNumbering(item)]),
  )
}

/**
 * Frames that change nothing: the same as the frame before them for the same
 * subject (a subscription, and for a chat's events the event's kind and step)
 * once the fields that only number a frame are removed.
 */
function unchangedFrames(lines: readonly string[]): number {
  const last = new Map<string, string>()
  let unchanged = 0
  for (const line of lines) {
    const parsed = parseLine(line)
    if (!parsed || (parsed.t !== 'frame' && parsed.t !== 'push')) continue
    const event = eventOf(parsed)
    const payload = (event?.payload ?? null) as Record<string, unknown> | null
    const subject = [
      parsed.sub,
      frameOf(parsed)?.type ?? '',
      event?.type ?? '',
      typeof payload?.toolUseId === 'string' ? payload.toolUseId : '',
    ].join('\u0000')
    const shape = JSON.stringify(withoutNumbering(parsed))
    if (last.get(subject) === shape) unchanged += 1
    last.set(subject, shape)
  }
  return unchanged
}

let root: string
let runtime: ConversationRuntime
let server: StudioRpcServer
const clients: StudioClient[] = []

afterAll(async () => {
  vi.useRealTimers()
  for (const client of clients) client.close()
  await server?.stop()
  await runtime?.shutdown()
})

test('the bytes and calls a chat costs on the wire', async () => {
  root = await mkdtemp(join(tmpdir(), 'measure-wire-'))
  const project = join(root, 'project')
  await mkdir(project, { recursive: true })

  // ── Fifty chats, one of them long ──
  // A chat is a workspace record with one agent, as a desktop keeps it.
  const chats = new Map<string, { agentId: string; name: string }>()
  const records = new Map<string, ConversationListWorkspace>()
  for (let index = 0; index < LISTED_CHATS; index++) {
    const workspaceId = `chat-${String(index).padStart(2, '0')}`
    const agentId = `agent-${String(index).padStart(2, '0')}`
    const name = index === 0 ? 'Rewrite the parser' : `Fix issue ${index}`
    chats.set(workspaceId, { agentId, name })
    records.set(workspaceId, {
      name,
      createdAt: EPOCH,
      lastUserMessageAt: EPOCH + index,
      lastVisitedAt: EPOCH + index,
    })
    const log = workspaceStorePath(project, 'conversations', workspaceId, `${agentId}.jsonl`)
    await seedChatLog(
      log,
      project,
      index === 0 ? longChatLines(workspaceId, agentId) : shortChatLines(workspaceId, agentId, index),
    )
  }
  const long = { workspaceId: 'chat-00', agentId: 'agent-00' }

  runtime = new ConversationRuntime({
    database: testChatDatabase(),
    getProviderById: () => undefined,
    secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
    adapters: [scriptedProvider()],
  })
  // The catalog as the machine's own picker lists it (studio-core.ts): the
  // bundled manifest, and the models the CLI reported, in the discovery cache's shape.
  const manifest = JSON.parse(
    await readFile(join(process.cwd(), 'resources/plugins/claude-code/plugin.json'), 'utf8'),
  ) as {
    displayName: string
    modelSelection?: never
  }
  const modelCatalog = createConversationModelCatalog({
    listClis: () => [
      {
        id: 'claude-code',
        displayName: manifest.displayName,
        ...(manifest.modelSelection ? { modelSelection: manifest.modelSelection } : {}),
      },
    ],
    readDiscovered: async () => ({
      'claude-code': {
        models: [
          { id: 'default', displayName: 'Default (recommended)' },
          { id: 'opus', displayName: 'Opus' },
          { id: 'sonnet', displayName: 'Sonnet' },
          { id: 'sonnet[1m]', displayName: 'Sonnet (1M context)' },
          { id: 'haiku', displayName: 'Haiku' },
        ],
        fetchedAt: '2026-07-28T00:00:00Z',
        source: 'agent-sdk',
      },
    }),
    userModels: () => undefined,
    now: () => Date.parse('2026-07-28T01:00:00Z'),
  })
  // The host as the core builds it for the Studio RPC (`createConversationHost`
  // in src/server/core/studio-core.ts): the records' names, the catalog, and
  // the list that leaves settled chats out. The list's marks (the machine, a
  // chat's branch, its pull requests) are not given, so a real list is larger.
  const host = createConversationGatewayHost(
    runtime,
    (workspaceId) => (chats.has(workspaceId) ? project : null),
    () => [...chats.keys()].map((workspaceId) => ({ workspaceId, workspaceRoot: project })),
    () => 'auto',
    (key) => chats.get(key.workspaceId)?.name,
    modelCatalog,
    {},
    { workspaceOf: (workspaceId) => records.get(workspaceId) ?? null, lifecycleList: true },
  )
  const backend = createStudioConversationBackend({
    host,
    launch: async () => ({ ok: false, message: 'Not measured.' }) as never,
    listSessions: (input) => runtime.listSessions(input),
    stopSession: (input) => runtime.stopSession(input),
    getWorkspaceAgents: () => [],
  })
  // The chat surface over the runtime, with the lifecycle stream main gives it (conversation-service.ts).
  const service = {
    listSessions: (input: never) => runtime.listSessions(input),
    onLifecycleEvent: conversationLifecycleEvents((listener) => runtime.onEvent(listener)),
  } as unknown as ConversationService
  const notServed = async () => ({ ok: false, message: 'Not measured.' }) as never
  const chat = createStudioChatBackend({
    conversation: service,
    readableRoots: () => [project],
    writableRoots: () => [project],
    commandReceipt: async () => 'none',
    commands: notServed,
  })
  server = createStudioRpcServer({
    dataDir: join(root, 'data'),
    version: 'measure',
    environmentId: 'measure-wire',
    backend,
    chat: () => chat,
    authenticator: createTicketAuthenticator(mintStudioTicket()),
  })

  const phone = await pairDevice(server, PHONE_CLIENT_NAME)
  const desktop = await pairDevice(server, DESKTOP_CLIENT_NAME)
  clients.push(phone.client, desktop.client)
  const phoneCompressed = compressedSocket(phone.tap)

  // ── conversation.list with fifty chats ──
  // Asked as the phone and the paired desktop ask it, with no parameters
  // (mobile/src/api/desktopConversations.ts, src/renderer/src/studio/environmentChatRecords.ts).
  {
    const from = phone.tap.out.length
    const listed = (await phone.client.request('conversation.list', {})) as {
      conversations: Array<Record<string, unknown>>
    }
    assert.equal(listed.conversations.length, LISTED_CHATS)
    const answer = phone.tap.out.slice(from)
    record('wire.list_50.bytes', bytesOf(answer), 'bytes')
    // The blocks every row carries again: its models and what its agent can
    // do. The bytes of each copy after the first of the same block.
    const seen = new Set<string>()
    let repeated = 0
    for (const row of listed.conversations) {
      for (const field of ['models', 'capabilities'] as const) {
        if (row[field] === undefined) continue
        const block = JSON.stringify(row[field])
        if (seen.has(block)) repeated += Buffer.byteLength(block) + Buffer.byteLength(`,"${field}":`)
        seen.add(block)
      }
    }
    record('wire.list_50.repeated_block_bytes', repeated, 'bytes')
  }

  // ── Opening the long chat ──
  // Followed as the phone follows a chat, by its key with the first page's
  // turn limit (`events` in mobile/src/api/desktopConversations.ts), which is
  // what the window's chat view asks as well (studioChat.ts).
  const stream = phone.client.conversations.events(long, { turnLimit: TURN_LIMIT })
  {
    const from = phone.tap.out.length
    const opened = await readUntil(stream, (frame) => frame.type === 'synchronized')
    const fence = lineIndex(phone.tap.out, from, (line) => frameOf(line)?.type === 'synchronized')
    assert.ok(fence >= 0, 'the fence is on the wire')
    const lines = phone.tap.out.slice(from, fence + 1)
    const events = opened.reduce(
      (total, frame) => total + (frame.type === 'snapshot' ? frame.page.events.length : 0),
      0,
    )
    assert.ok(events > 0, 'the snapshot carries events')
    record('wire.open_long_chat.bytes', bytesOf(lines), 'bytes')
    record('wire.open_long_chat.deflate_bytes', phoneCompressed(from, fence + 1), 'bytes')
    record('wire.open_long_chat.frames', lines.length, 'count')
    record('wire.open_long_chat.events', events, 'count')
  }

  // ── One streamed answer, to a client following the chat ──
  // Each piece is let out once the one before it is in the chat's log, and
  // the clock then moves on by the gap, so each flush holds the same pieces
  // on every run.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  try {
    const from = phone.tap.out.length
    const gates: Array<() => void> = []
    pace = () => new Promise<void>((resolve) => gates.push(resolve))
    const sent = phone.client.conversations.send(long, { message: 'stream an answer', commandId: 'measure-stream' })
    const steps = scripts.get('stream an answer')!('').length
    for (let step = 0; step < steps; step++) {
      await until(() => gates.length > 0, `step ${step} of the streamed answer`)
      gates.shift()!()
      if (step < steps - 1) await until(() => gates.length > 0, `step ${step} in the chat's log`)
      await vi.advanceTimersByTimeAsync(STREAM_DELTA_GAP_MS)
    }
    pace = null
    await readUntil(stream, (frame) => frame.type === 'event' && frame.event.type === 'turn_completed')
    await sent
    const end = lineIndex(phone.tap.out, from, (line) => eventOf(line)?.type === 'turn_completed')
    assert.ok(end >= 0, 'the turn ends on the wire')
    const lines = phone.tap.out.slice(from, end + 1)
    let textBytes = 0
    let deltas = 0
    for (const line of lines) {
      const event = parseLine(line) && eventOf(parseLine(line)!)
      if (event?.type !== 'content_delta') continue
      deltas += 1
      textBytes += Buffer.byteLength(String((event.payload as { text?: unknown } | undefined)?.text ?? ''))
    }
    assert.ok(deltas > 0, 'the answer is on the wire')
    const bytes = bytesOf(lines)
    record('wire.stream_turn.frames', lines.length, 'count')
    record('wire.stream_turn.delta_frames', deltas, 'count')
    record('wire.stream_turn.bytes', bytes, 'bytes')
    record('wire.stream_turn.deflate_bytes', phoneCompressed(from, end + 1), 'bytes')
    record('wire.stream_turn.text_bytes', textBytes, 'bytes')
    record('wire.stream_turn.envelope_bytes', bytes - textBytes, 'bytes')
    record('wire.stream_turn.unchanged_frames', unchangedFrames(lines), 'count')
  } finally {
    pace = null
    vi.useRealTimers()
  }

  // ── A paired desktop watching a turn of twenty steps on this machine ──
  // The desktop's source of this machine's chats (environmentChats.ts) over
  // its client of this Studio: it reads the sessions again (`session.list`)
  // after each burst of lifecycle events settles, leaving out the steps and
  // usage reports that move nothing it reads (`movesSessionList`).
  // Its timers are fake from the start, so none of them runs on the wall clock.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] })
  {
    const hold: EnvironmentHold = {
      client: Promise.resolve(desktop.client),
      onState: () => () => undefined,
      release: () => undefined,
    }
    const visible = { visible: true, focused: true }
    const source = createEnvironmentChatSource(
      { route: 'tailnet:measure', name: 'build-box' },
      {
        hold: () => hold,
        cache: null,
        snapshots: null,
        activity: { get: () => visible, subscribe: () => () => undefined, dispose: () => undefined } as never,
      },
    )
    source.subscribe(() => undefined)
    const answered = (tap: Tap) => tap.answers
    // Its first reads, before the turn.
    await until(() => desktop.tap.requests.includes('session.list'), 'the first session list')
    await until(() => [...desktop.tap.topics.values()].includes('conversation.events'), 'the lifecycle stream')
    await until(() => answered(desktop.tap) >= desktop.tap.requests.length, 'the first reads to be answered')
    // What the chat said after its last turn ended is read before this one starts.
    await vi.advanceTimersByTimeAsync(PAIRED_EVENT_GAP_MS)
    await until(() => answered(desktop.tap) >= desktop.tap.requests.length, 'the reads before the turn')

    try {
      const gates: Array<() => void> = []
      pace = () => new Promise<void>((resolve) => gates.push(resolve))
      const requestsFrom = desktop.tap.requests.length
      const linesFrom = desktop.tap.out.length
      const sent = phone.client.conversations.send(long, { message: 'run twenty steps', commandId: 'measure-paired' })
      const steps = scripts.get('run twenty steps')!('')
      for (const [step, { type }] of steps.entries()) {
        await until(() => gates.length > 0, `step ${step} of the paired turn`)
        const before = phone.tap.events
        gates.shift()!()
        // The event is out once the phone, which follows the chat, has it. A
        // delta waits in the chat's log for its flush, on the clock, and the
        // provider is asked for the next event meanwhile.
        await until(
          () => phone.tap.events > before || (type === 'content_delta' && gates.length > 0),
          `step ${step} on the wire`,
        )
        await vi.advanceTimersByTimeAsync(PAIRED_EVENT_GAP_MS)
        await until(() => answered(desktop.tap) >= desktop.tap.requests.length, `the reads after step ${step}`)
      }
      pace = null
      await readUntil(stream, (frame) => frame.type === 'event' && frame.event.type === 'turn_completed')
      await sent
      await vi.advanceTimersByTimeAsync(PAIRED_EVENT_GAP_MS)
      await until(() => answered(desktop.tap) >= desktop.tap.requests.length, 'the reads after the turn')
      const requests = desktop.tap.requests.slice(requestsFrom)
      const eventsSubs = new Set(
        [...desktop.tap.topics].filter(([, topic]) => topic === 'conversation.events').map(([sub]) => sub),
      )
      const pushes = desktop.tap.out.slice(linesFrom).filter((line) => {
        const parsed = parseLine(line)
        return parsed?.t === 'push' && eventsSubs.has(String(parsed.sub))
      })
      record(
        'wire.paired.session_list_calls_per_turn',
        requests.filter((method) => method === 'session.list').length,
        'count',
      )
      record('wire.paired.lifecycle_pushes_per_turn', pushes.length, 'count')
      record('wire.paired.unchanged_frames_per_turn', unchangedFrames(desktop.tap.out.slice(linesFrom)), 'count')
    } finally {
      pace = null
      vi.useRealTimers()
      source.close()
    }
  }
  stream.close()

  // ── The phone's chat list while an agent works ──
  // The list screen reads `conversation.list` on a timer while any chat
  // works (`LIST_POLL_MS` in mobile/src/features/conversations/ConversationsScreen.tsx).
  // The screen is a React Native component that only the phone's own harness
  // renders, so the figure is the timer's: the reads one minute of it makes.
  // It leaves out the reads that focus and the app coming to the front add.
  {
    const screen = await readFile(
      join(process.cwd(), 'mobile/src/features/conversations/ConversationsScreen.tsx'),
      'utf8',
    )
    const poll = /const LIST_POLL_MS = ([\d_]+);/u.exec(screen)
    assert.ok(poll, 'the list screen still names its poll as LIST_POLL_MS')
    const intervalMs = Number(poll[1]!.replaceAll('_', ''))
    record('wire.phone.list_calls_per_minute', Math.floor(60_000 / intervalMs), 'count')
  }

  const out = process.env.MEASURE_WIRE_OUT
  if (out) await writeFile(out, `${JSON.stringify({ metrics }, null, 2)}\n`)
  else console.log(JSON.stringify(metrics, null, 2))
})
