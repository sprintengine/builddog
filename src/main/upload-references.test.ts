import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { Readable } from 'node:stream'
import { afterEach, beforeEach, test } from 'vitest'

import { testChatDatabase } from '../../tests/studio-database'
import { createWebUploads, WEB_UPLOADS_DIRNAME } from '../server/web/web-uploads'
import type { ConversationEvent, ConversationEventType } from '../shared/conversation-runtime'
import { createTailnetFileUploads, TAILNET_UPLOADS_DIRNAME } from './automation/tailnet/tailnet-file-uploads'
import { ConversationRuntime } from './conversation-runtime'
import type { ConversationProviderAdapter } from './providers/conversation-provider-adapter'
import { forgetUploadsSent, noteUploadsSent } from './upload-references'

// The files that a phone and a browser sent, and the real runtime that their
// chats run in: what decides whether a file stays is what the runtime wrote.

let dir: string
let roots: string[]
let runtime: ConversationRuntime
let release: (() => void) | null

function agent(): ConversationProviderAdapter {
  const event = (input: object, type: ConversationEventType, payload: object = {}) => {
    const { sessionId, workspaceId, agentId, providerId, modelId } = input as ConversationEvent
    return {
      id: '',
      createdAt: 0,
      sessionId,
      workspaceId,
      agentId,
      providerId,
      modelId,
      type,
      payload,
    } as ConversationEvent
  }
  return {
    id: 'agent',
    capabilities: { fork: true, steer: true } as ConversationProviderAdapter['capabilities'],
    listModels: () => ['model'],
    startSession: (input) => [event(input, 'session_started')],
    async *sendTurn(input) {
      yield event(input, 'turn_started', { turnId: input.turnId })
      if (input.message === 'wait') await new Promise<void>((resolve) => (release = resolve))
      yield event(input, 'content_delta', { turnId: input.turnId, text: 'Done.' })
      yield event(input, 'turn_completed', { turnId: input.turnId })
    },
    steer: async () => ({ ok: true }),
    resolveApproval: () => [],
    interrupt: () => [],
    stopSession: () => [],
  }
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'upload-references-'))
  roots = [join(dir, TAILNET_UPLOADS_DIRNAME), join(dir, WEB_UPLOADS_DIRNAME)]
  release = null
  runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [agent()],
    getProviderById: () => undefined,
    secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
    uploadRoots: roots,
  })
})
afterEach(async () => {
  await runtime.shutdown().catch(() => undefined)
  rmSync(dir, { recursive: true, force: true })
})

const chat = (agentId: string) => ({ workspaceRoot: dir, workspaceId: 'workspace', agentId })

function fromPhone(name: string): string {
  const { path } = createTailnetFileUploads({ root: roots[0]! }).place('phone', name)
  writeFileSync(path, name)
  return path
}
async function fromBrowser(name: string): Promise<string> {
  const request = Object.assign(Readable.from([Buffer.from(name)]), { headers: {} }) as unknown as IncomingMessage
  const saved = await createWebUploads({ dataDir: dir }).save({ sessionId: 'tab', name, request })
  assert.ok(saved.ok)
  return saved.path
}
async function start(agentId: string): Promise<string> {
  const started = await runtime.startSession({ ...chat(agentId), providerId: 'agent', modelId: 'model' })
  assert.ok(started.ok, JSON.stringify(started))
  return started.session.sessionId
}
async function send(sessionId: string, paths: string[], message = 'Read this', steer = false): Promise<void> {
  const files = paths.map((path) => ({ path }))
  const sent = await runtime.sendTurn({ sessionId, message, files, ...(steer ? { steer: true } : {}) })
  assert.ok(sent.ok, JSON.stringify(sent))
}
async function remove(agentId: string): Promise<void> {
  const deleted = await runtime.deleteTranscript(chat(agentId))
  assert.ok(deleted.ok, JSON.stringify(deleted))
}
const age = (path: string) => {
  const monthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000)
  utimesSync(dirname(path), monthAgo, monthAgo)
}
/** Both stores are cleaned up as the next file is put in them. */
async function prune(): Promise<void> {
  fromPhone('next.txt')
  await fromBrowser('next.txt')
}

test('a month-old file stays while its chat is in the database, and goes once the chat is deleted', async () => {
  const files = [fromPhone('phone.pdf'), await fromBrowser('browser.pdf')]
  const unsent = [fromPhone('unsent.pdf'), await fromBrowser('unsent.pdf')]
  await send(await start('one'), files)
  for (const path of [...files, ...unsent]) age(path)
  await prune()
  assert.deepEqual(files.map(existsSync), [true, true])
  assert.deepEqual(unsent.map(existsSync), [false, false])

  await remove('one')
  await prune()
  assert.deepEqual(files.map(existsSync), [false, false])
})

test('a file that two chats were sent stays until both are deleted', async () => {
  const file = fromPhone('shared.pdf')
  await send(await start('one'), [file])
  await send(await start('two'), [file])
  age(file)
  await Promise.all([remove('one'), prune()])
  await prune()
  assert.ok(existsSync(file))
  await remove('two')
  await prune()
  assert.ok(!existsSync(file))
})

test('a fork keeps the files of the messages that it holds after its parent is deleted', async () => {
  const file = fromPhone('parent.pdf')
  await send(await start('parent'), [file])
  const read = await runtime.readTranscript(chat('parent'), { all: true })
  assert.ok(read.ok)
  const turnId = read.events.find((event) => event.type === 'user_message')!.payload!.turnId as string
  const forked = await runtime.forkAtTurn({ key: chat('parent'), newAgentId: 'fork', side: 'assistant', turnId })
  assert.ok(forked.ok, JSON.stringify(forked))
  age(file)
  await remove('parent')
  await prune()
  assert.ok(existsSync(file))
  await remove('fork')
  await prune()
  assert.ok(!existsSync(file))
})

test('a file sent into a running turn is kept as any other is', async () => {
  const file = fromPhone('steered.pdf')
  const session = await start('one')
  const running = send(session, [], 'wait')
  while (!release) await new Promise((resolve) => setTimeout(resolve, 5))
  const steered = send(session, [file], 'And this', true)
  const mark = join(dirname(file), '.sent')
  for (let tries = 0; !existsSync(mark) && tries < 200; tries++) await new Promise((resolve) => setTimeout(resolve, 5))
  release()
  await Promise.all([running, steered])
  age(file)
  await prune()
  assert.ok(existsSync(file))
})

test('a mark from before counts, and goes with its chat after the chat moved to another project', async () => {
  const file = fromPhone('older.pdf')
  await noteUploadsSent(roots, [file], join(dir, 'store-a', 'conversations', 'chat', 'agent.jsonl'))
  age(file)
  const { mtimeMs } = statSync(dirname(file))
  await prune()
  assert.ok(existsSync(file))
  await forgetUploadsSent(roots, join(dir, 'store-b', 'conversations', 'chat', 'other.jsonl'))
  await prune()
  assert.ok(existsSync(file))
  await forgetUploadsSent(roots, join(dir, 'store-b', 'conversations', 'chat', 'agent.jsonl'))
  // Its age is still its own, so it does not wait another week.
  assert.equal(statSync(dirname(file)).mtimeMs, mtimeMs)
  await prune()
  assert.ok(!existsSync(file))
})
