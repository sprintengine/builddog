import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test } from 'vitest'

import { testChatDatabase } from '../../tests/studio-database'
import type { ConversationEvent } from '../shared/conversation-runtime'
import { ConversationRuntime } from './conversation-runtime'
import { createMockConversationProvider } from './providers/mock-conversation-provider'

// A chat may wait on the person for something its log does not hold, such as
// a secret. It reads as one with an open question does.

const CHAT = { workspaceId: 'workspace', agentId: 'agent' }

test('a chat that waits outside its log needs the person until it no longer does, a new session included', async () => {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'person-awaited-'))
  const adapter = createMockConversationProvider()
  let since: number | undefined
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [adapter],
    getProviderById: () => undefined,
    personAwaitedSince: () => since,
  })
  onTestFinished(async () => {
    await runtime.shutdown()
    await rm(workspaceRoot, { recursive: true, force: true })
  })
  const heard: ConversationEvent[] = []
  runtime.onEvent((event) => heard.push(event))
  const start = async () => {
    const started = await runtime.startSession({
      workspaceRoot,
      ...CHAT,
      providerId: adapter.id,
      modelId: adapter.listModels()[0]!,
      permissionPreset: 'bypass',
    })
    assert.ok(started.ok)
    return started.session
  }
  const read = () => {
    const listed = runtime.listSessions(CHAT)
    return listed.ok ? listed.sessions.find((session) => session.status !== 'stopped') : undefined
  }
  const change = (next: number | undefined) => {
    since = next
    runtime.personAwaitedChanged(CHAT)
  }

  const { sessionId } = await start()
  change(1_000)
  await runtime.sendTurn({ sessionId, message: '/tools' })
  assert.equal(read()?.phase, 'waiting_for_input')
  assert.equal(read()?.status, 'ready')
  assert.equal(read()?.waitingSince, 1_000)
  change(undefined)
  assert.equal(read()?.phase, 'completed')
  assert.equal(read()?.waitingSince, undefined)
  const said = heard.filter((event) => event.payload?.awaitingPerson !== undefined)
  assert.deepEqual(
    said.map((event) => [event.payload?.awaitingPerson, event.seq]),
    [
      [true, undefined],
      [false, undefined],
    ],
    'heard, and not written to the transcript',
  )

  await runtime.stopSession({ sessionId })
  since = 2_000
  await start()
  assert.equal(read()?.phase, 'waiting_for_input')
  assert.equal(read()?.waitingSince, 2_000)
  change(undefined)
  assert.equal(read()?.phase, 'completed')
})
