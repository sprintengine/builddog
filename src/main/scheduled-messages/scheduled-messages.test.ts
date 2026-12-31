// A message a person scheduled into a chat goes out when its time comes: the
// file it is kept in, the one timer, the wait on a busy chat, a refusal kept
// with Retry, and the ways one is moved, sent early or let go.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, test } from 'vitest'
import { savedStoreRecord, snapshotStorageAt } from '../../../tests/studio-database'

import type { ConversationEvent, ConversationSessionSummary } from '../../shared/conversation-runtime'
import { parseScheduledMessageUpdate } from '../../../packages/studio-protocol/src/public'
import { isStillAhead, limitResetSendAt } from '../../shared/scheduled-messages'
import {
  createScheduledMessages,
  type ScheduledMessageCarried,
  type ScheduledMessageSendResult,
  type ScheduledMessagesStorage,
} from './scheduled-messages'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const T0 = Date.UTC(2026, 9, 7, 21, 0)
const CHAT = { workspaceId: 'ws-1', agentId: 'agent-1' }
const OTHER = { workspaceId: 'ws-2', agentId: 'agent-2' }

const scratch = mkdtempSync(join(tmpdir(), 'se-scheduled-messages-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

function memoryStorage(initial: string | null = null): ScheduledMessagesStorage & { body: string | null } {
  const storage = {
    body: initial,
    read: async () => storage.body,
    write: async (body: string) => {
      storage.body = body
    },
  }
  return storage
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function harness(
  options: {
    storage?: ScheduledMessagesStorage
    now?: number
    idPrefix?: string
    resumesFirst?: () => boolean
    refusal?: () => string | null
  } = {},
) {
  let now = options.now ?? T0
  const timers: Array<{ at: number; callback: () => void; cleared: boolean }> = []
  const eventListeners = new Set<(event: ConversationEvent) => void>()
  const sessions: ConversationSessionSummary[] = []
  const chats = new Set<string>([`${CHAT.workspaceId}/${CHAT.agentId}`, `${OTHER.workspaceId}/${OTHER.agentId}`])
  const sent: Array<{
    chat: typeof CHAT
    text: string
    commandId: string
    carried?: ScheduledMessageCarried
    steer?: true
  }> = []
  const released: Array<{ carried: ScheduledMessageCarried; sent: boolean }> = []
  const storage = options.storage ?? memoryStorage()
  let sendAnswer: () => ScheduledMessageSendResult | Promise<ScheduledMessageSendResult> = () => ({ ok: true })
  let limit: { limited: boolean; resetsAt: number | null } = { limited: false, resetsAt: null }
  const limitAsks: string[] = []
  let ids = 0

  const scheduled = createScheduledMessages({
    storage,
    listSessions: () => sessions,
    onConversationEvent: (listener) => {
      eventListeners.add(listener)
      return () => eventListeners.delete(listener)
    },
    ...(options.resumesFirst ? { resumesFirst: options.resumesFirst } : {}),
    ...(options.refusal ? { refusal: options.refusal } : {}),
    chatExists: (chat) => chats.has(`${chat.workspaceId}/${chat.agentId}`),
    rateLimit: (provider) => {
      limitAsks.push(provider)
      return limit
    },
    send: async (chat, text, commandId, carried, options) => {
      sent.push({ chat, text, commandId, ...(carried ? { carried } : {}), ...options })
      return sendAnswer()
    },
    release: (carried, sent) => released.push({ carried, sent }),
    now: () => now,
    newId: () => `${options.idPrefix ?? 'sm'}-${++ids}`,
    setTimer: (callback, ms) => {
      const timer = { at: now + ms, callback, cleared: false }
      timers.push(timer)
      return timer
    },
    clearTimer: (handle) => {
      ;(handle as { cleared: boolean }).cleared = true
    },
  })

  /** Move the wall clock, running each timer whose time came, as a computer that stays awake would. */
  async function advance(ms: number) {
    const target = now + ms
    for (;;) {
      const next = timers.filter((timer) => !timer.cleared && timer.at <= target).sort((a, b) => a.at - b.at)[0]
      if (!next) break
      next.cleared = true
      now = Math.max(now, next.at)
      next.callback()
      await settle()
    }
    now = target
    await settle()
  }

  function working(chat = CHAT, phase: ConversationSessionSummary['phase'] = 'running') {
    sessions.splice(0, sessions.length, {
      sessionId: `s-${chat.agentId}`,
      ...chat,
      providerId: 'claude-agent',
      modelId: 'default',
      status: 'active',
      createdAt: T0 - HOUR,
      updatedAt: T0,
      phase,
    })
  }

  return {
    scheduled,
    storage,
    sessions,
    chats,
    sent,
    released,
    advance,
    working,
    idle: () => sessions.splice(0, sessions.length),
    jump: (ms: number) => {
      now += ms
    },
    emit: (event: Partial<ConversationEvent>) =>
      eventListeners.forEach((listener) => listener({ ...CHAT, ...event } as ConversationEvent)),
    answerSends: (answer: typeof sendAnswer) => {
      sendAnswer = answer
    },
    limitIs: (next: typeof limit) => {
      limit = next
    },
    limitAsks,
    now: () => now,
  }
}

// Past the start's grace, so a test's first message is not held by it.
async function started(h: ReturnType<typeof harness>) {
  await h.scheduled.start()
  await h.advance(MINUTE)
}

test('after a restart the held messages follow the work that it cut short, in order', async () => {
  const storage = memoryStorage()
  const before = harness({ storage })
  await started(before)
  before.working()
  before.scheduled.hold(CHAT, 'First.', 'one')
  before.scheduled.hold(CHAT, 'Second.', 'two')
  await before.scheduled.dispose()

  let due = true
  const h = harness({ storage, now: T0 + 2 * MINUTE, resumesFirst: () => due })
  await started(h)
  assert.equal(h.sent.length, 0, 'one that went first would take the place of the interrupted work')
  // The interrupted work goes in as a turn of the chat's, and ends.
  due = false
  h.working()
  await h.advance(5 * MINUTE)
  assert.equal(h.sent.length, 0)
  h.idle()
  h.emit({ type: 'turn_completed' })
  await h.advance(MINUTE)
  assert.deepEqual(
    h.sent.map((entry) => entry.text),
    ['First.', 'Second.'],
  )
})

test('a scheduled message waits for its time, then goes into its chat as the person wrote it', async () => {
  const storage = memoryStorage()
  const h = harness({ storage })
  await started(h)
  const state = h.scheduled.update({
    kind: 'schedule',
    ...CHAT,
    text: 'Carry on with the migration.',
    sendAt: h.now() + 2 * HOUR,
  })
  assert.equal(state.messages.length, 1)
  assert.equal(state.messages[0]?.text, 'Carry on with the migration.')
  await h.advance(2 * HOUR - MINUTE)
  assert.equal(h.sent.length, 0, 'not before its time')
  await h.advance(MINUTE)
  assert.deepEqual(h.sent, [{ chat: CHAT, text: 'Carry on with the migration.', commandId: 'scheduled-message:sm-1' }])
  assert.deepEqual(h.scheduled.state().messages, [], 'sent, it is gone')
  assert.deepEqual(JSON.parse(storage.body ?? '{}').messages, [], 'from the file too')
})

test('a message for when the limit resets asks the limit again at its time, and follows a later reset', async () => {
  const h = harness()
  await started(h)
  const reset = h.now() + HOUR
  h.scheduled.update({ kind: 'schedule', ...CHAT, text: 'Pick it back up.', sendAt: reset, untilLimitReset: 'claude' })
  assert.equal(h.scheduled.state().messages[0]?.untilLimitReset, 'claude', 'the tray knows what it waits on')
  // A weekly window behind the session's is still at its limit.
  const weekly = reset + 3 * HOUR
  h.limitIs({ limited: true, resetsAt: weekly })
  await h.advance(HOUR)
  assert.equal(h.sent.length, 0, 'not while the provider is still limited')
  assert.deepEqual(h.limitAsks, ['claude'])
  assert.equal(h.scheduled.state().messages[0]?.sendAt, weekly + MINUTE, 'moved to the later reset, with a buffer')
  h.limitIs({ limited: false, resetsAt: null })
  await h.advance(3 * HOUR + MINUTE)
  assert.deepEqual(
    h.sent.map((entry) => entry.text),
    ['Pick it back up.'],
  )
})

test('a message for when the limit resets, still limited with no reset said, looks again later; Send now skips the limit', async () => {
  const h = harness()
  await started(h)
  h.scheduled.update({ kind: 'schedule', ...CHAT, text: 'Go on.', sendAt: h.now() + HOUR, untilLimitReset: 'codex' })
  h.limitIs({ limited: true, resetsAt: null })
  await h.advance(HOUR)
  assert.equal(h.sent.length, 0)
  await h.advance(5 * MINUTE)
  assert.equal(h.limitAsks.length, 2, 'asked again after a while')
  const id = h.scheduled.state().messages[0]!.id
  h.scheduled.update({ kind: 'send-now', id })
  await h.advance(MINUTE)
  assert.equal(h.sent.length, 1, 'the person asked for it now')
})

test('a message for a picked time never asks the limit', async () => {
  const h = harness()
  await started(h)
  h.limitIs({ limited: true, resetsAt: h.now() + 10 * HOUR })
  h.scheduled.update({ kind: 'schedule', ...CHAT, text: 'Hello.', sendAt: h.now() + HOUR })
  await h.advance(HOUR)
  assert.equal(h.sent.length, 1)
  assert.deepEqual(h.limitAsks, [])
})

test('a chat in a turn when the message comes due gets it once the turn ends, and the tray says it waits', async () => {
  const h = harness()
  await started(h)
  h.scheduled.update({ kind: 'schedule', ...CHAT, text: 'Now the tests.', sendAt: h.now() + HOUR })
  assert.equal(isStillAhead(h.scheduled.state().messages[0]!), true)
  h.working()
  await h.advance(HOUR)
  assert.equal(h.sent.length, 0, 'never into a running turn')
  assert.equal(h.scheduled.state().messages[0]?.waitingSince, h.now(), 'it says it waits')
  assert.equal(isStillAhead(h.scheduled.state().messages[0]!), false, 'due, it goes with the end of the turn')
  h.idle()
  h.emit({ type: 'turn_completed' })
  await h.advance(2_000)
  assert.equal(h.sent.length, 1, 'the turn ending is heard: it goes then, not at the next poll')
  assert.deepEqual(h.scheduled.state().messages, [])
})

test('a busy refusal is waited out like a busy chat; any other is kept, with Retry sending it again', async () => {
  const h = harness()
  await started(h)
  h.scheduled.update({ kind: 'schedule', ...CHAT, text: 'Ship it.', sendAt: h.now() + HOUR })
  h.answerSends(() => ({ ok: false, code: 'busy', retryAfterMs: 5_000 }))
  await h.advance(HOUR)
  assert.equal(h.sent.length, 1)
  assert.ok(h.scheduled.state().messages[0]?.waitingSince, 'busy: it waits')
  h.answerSends(() => ({ ok: false, message: 'The chat has no folder on this machine.' }))
  await h.advance(30_000)
  assert.equal(h.sent.length, 2, 'looked at again')
  const failed = h.scheduled.state().messages[0]
  assert.equal(failed?.failure, 'The chat has no folder on this machine', 'refused: kept, saying why')
  assert.equal(isStillAhead(failed!), false)
  await h.advance(HOUR)
  assert.equal(h.sent.length, 2, 'a refused one is not sent again on its own')
  h.answerSends(() => ({ ok: true }))
  h.scheduled.update({ kind: 'send-now', id: failed!.id })
  await settle()
  assert.equal(h.sent.length, 3, 'Retry sends it')
  assert.equal(h.sent[2]?.commandId, 'scheduled-message:sm-1:1', 'under a command id of its own')
  assert.deepEqual(h.scheduled.state().messages, [])
})

test('send now, a new time, and delete are the person’s to ask for at any time', async () => {
  const h = harness()
  await started(h)
  h.scheduled.update({ kind: 'schedule', ...CHAT, text: 'First.', sendAt: h.now() + HOUR })
  h.scheduled.update({ kind: 'schedule', ...CHAT, text: 'Second.', sendAt: h.now() + 2 * HOUR })
  h.scheduled.update({ kind: 'schedule', ...OTHER, text: 'Elsewhere.', sendAt: h.now() + 3 * HOUR })
  h.scheduled.update({ kind: 'reschedule', id: 'sm-1', sendAt: h.now() + 4 * HOUR })
  h.scheduled.update({ kind: 'delete', id: 'sm-2' })
  h.scheduled.update({ kind: 'send-now', id: 'sm-3' })
  await settle()
  assert.deepEqual(
    h.sent.map((entry) => entry.text),
    ['Elsewhere.'],
  )
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 1, 'the moved one is not sent at its old time')
  await h.advance(HOUR)
  assert.deepEqual(
    h.sent.map((entry) => entry.text),
    ['Elsewhere.', 'First.'],
  )
})

test('a deleted chat takes its scheduled messages with it', async () => {
  const h = harness()
  await started(h)
  h.scheduled.update({ kind: 'schedule', ...CHAT, text: 'Never mind.', sendAt: h.now() + HOUR })
  h.chats.delete(`${CHAT.workspaceId}/${CHAT.agentId}`)
  h.scheduled.prune()
  assert.deepEqual(h.scheduled.state().messages, [])
  await h.advance(2 * HOUR)
  assert.equal(h.sent.length, 0)
})

test('one due while the app was closed goes out once it is open again, after the start’s grace', async () => {
  const dir = mkdtempSync(join(scratch, 'db-'))
  const first = harness({ storage: snapshotStorageAt(dir, 'scheduled_messages') })
  await started(first)
  first.scheduled.update({ kind: 'schedule', ...CHAT, text: 'Overnight job.', sendAt: first.now() + HOUR })
  await first.scheduled.dispose()
  const saved = JSON.parse(savedStoreRecord(dir, 'scheduled_messages')!)
  assert.equal(saved.messages[0].text, 'Overnight job.')

  const second = harness({ storage: snapshotStorageAt(dir, 'scheduled_messages'), now: T0 + 10 * HOUR })
  await second.scheduled.start()
  assert.equal(second.scheduled.state().messages.length, 1, 'read back')
  assert.equal(second.sent.length, 0, 'not in the start’s first seconds: the app is still finding its chats')
  await second.advance(MINUTE)
  assert.deepEqual(
    second.sent.map((entry) => entry.text),
    ['Overnight job.'],
  )
})

test('several due together go one after another', async () => {
  const h = harness()
  await started(h)
  h.scheduled.update({ kind: 'schedule', ...CHAT, text: 'One.', sendAt: h.now() + HOUR })
  h.scheduled.update({ kind: 'schedule', ...OTHER, text: 'Two.', sendAt: h.now() + HOUR })
  await h.advance(HOUR)
  assert.equal(h.sent.length, 1)
  await h.advance(5_000)
  assert.equal(h.sent.length, 2)
})

test('a window’s update is read strictly', () => {
  assert.deepEqual(
    parseScheduledMessageUpdate({ kind: 'schedule', workspaceId: 'ws', agentId: 'a', text: '  hi  ', sendAt: 5 }),
    { kind: 'schedule', workspaceId: 'ws', agentId: 'a', text: 'hi', sendAt: 5 },
  )
  assert.equal(
    parseScheduledMessageUpdate({ kind: 'schedule', workspaceId: 'ws', agentId: 'a', text: ' ', sendAt: 5 }),
    null,
  )
  assert.equal(parseScheduledMessageUpdate({ kind: 'schedule', workspaceId: 'ws', agentId: 'a', text: 'x' }), null)
  assert.deepEqual(parseScheduledMessageUpdate({ kind: 'delete', id: 'sm-1' }), { kind: 'delete', id: 'sm-1' })
  assert.equal(parseScheduledMessageUpdate({ kind: 'reschedule', id: 'sm-1', sendAt: -1 }), null)
  assert.equal(parseScheduledMessageUpdate({ kind: 'explode', id: 'sm-1' }), null)
  const base = { kind: 'schedule', workspaceId: 'ws', agentId: 'a', text: 'hi', sendAt: 5 }
  assert.deepEqual(parseScheduledMessageUpdate({ ...base, untilLimitReset: 'codex' }), {
    ...base,
    untilLimitReset: 'codex',
  })
  assert.deepEqual(
    parseScheduledMessageUpdate({ ...base, untilLimitReset: 'nobody' }),
    base,
    'an unknown provider is dropped',
  )
})

test('when a message for the limit reset would go, from what the provider last said', () => {
  const window = (resetsAt: number | null, status: 'allowed' | 'rejected', scope?: 'model') => ({
    id: `w-${resetsAt}`,
    label: 'w',
    usedPercent: 50,
    resetsAt,
    status,
    observedAt: T0,
    ...(scope ? { scope } : {}),
  })
  const snapshot = (windows: ReturnType<typeof window>[]) => ({
    provider: 'claude' as const,
    billing: 'subscription' as const,
    windows,
    observedAt: T0,
  })
  assert.equal(limitResetSendAt(null, T0), null)
  assert.equal(limitResetSendAt(snapshot([window(null, 'rejected')]), T0), null, 'no reset said')
  assert.equal(
    limitResetSendAt(snapshot([window(T0 + HOUR, 'allowed'), window(T0 + 9 * HOUR, 'allowed')]), T0),
    T0 + HOUR + MINUTE,
    'none at its limit: the soonest reset',
  )
  assert.equal(
    limitResetSendAt(snapshot([window(T0 + HOUR, 'rejected'), window(T0 + 9 * HOUR, 'rejected')]), T0),
    T0 + 9 * HOUR + MINUTE,
    'every window at its limit has to have reset',
  )
  assert.equal(
    limitResetSendAt(snapshot([window(T0 + HOUR, 'allowed'), window(T0 + 20 * HOUR, 'rejected', 'model')]), T0),
    T0 + HOUR + MINUTE,
    'a window metering one model holds back no chat on another',
  )
})

test('a message a paired machine queued is held until the turn ends, then goes from here', async () => {
  const h = harness()
  await started(h)
  h.working()
  const held = h.scheduled.hold(CHAT, '  And add a test for it.  ', 'device-1:cmd-1')
  assert.deepEqual(held, { ok: true, id: 'sm-1' })
  const [message] = h.scheduled.state().messages
  assert.equal(message?.queued, true)
  assert.equal(message?.text, 'And add a test for it.')
  assert.equal(message?.waitingSince, h.now(), 'the tray says it waits on the turn from the start')
  await h.advance(10 * MINUTE)
  assert.equal(h.sent.length, 0, 'never into the running turn')
  h.idle()
  h.emit({ type: 'turn_completed' })
  await h.advance(2_000)
  assert.deepEqual(
    h.sent.map((entry) => [entry.chat, entry.text]),
    [[CHAT, 'And add a test for it.']],
  )
  assert.deepEqual(h.scheduled.state().messages, [])
})

test('a message queued during a compaction goes once it ends, though a monitor the chat left running still watches', async () => {
  const h = harness()
  await started(h)
  // The compaction the chat's agent asked for runs while its monitor waits on CI.
  h.working()
  h.scheduled.hold(CHAT, 'Then look at the review comments.', 'device-1:cmd-1')
  await h.advance(MINUTE)
  assert.equal(h.sent.length, 0, 'never into the running compaction')
  // The compaction's turn is over; the monitor is not, and may watch for an hour.
  h.sessions.splice(0, h.sessions.length, {
    ...h.sessions[0]!,
    status: 'ready',
    phase: 'completed',
    backgroundTasks: [{ taskId: 'monitor-1', kind: 'monitor', description: 'CI checks' }],
  })
  h.emit({ type: 'turn_completed' })
  await h.advance(1_500)
  assert.deepEqual(
    h.sent.map((entry) => entry.text),
    ['Then look at the review comments.'],
    'a background monitor is not a turn: the message goes when the turn ends',
  )
  assert.deepEqual(h.scheduled.state().messages, [])
})

/** Each chat's held messages, as the list shows them. */
const texts = (h: ReturnType<typeof harness>) => h.scheduled.state().messages.map((message) => message.text)
const sentTexts = (h: ReturnType<typeof harness>) => h.sent.map((entry) => entry.text)

/** The chat's turn ends and the message that waited goes; its own turn then runs. */
async function turnEnds(h: ReturnType<typeof harness>) {
  h.idle()
  h.emit({ type: 'turn_completed' })
  await h.advance(5_000)
}

test('each message queued in one turn goes as a turn of its own, in order, and a command keeps its own', async () => {
  const h = harness()
  await started(h)
  h.working()
  h.scheduled.hold(CHAT, 'First this.', 'device-1:cmd-1')
  h.scheduled.hold(CHAT, 'First this.', 'device-1:cmd-1')
  h.scheduled.hold(CHAT, '/compact', 'device-1:cmd-2')
  h.scheduled.hold(CHAT, 'Then that.', 'device-1:cmd-3')
  assert.deepEqual(texts(h), ['First this.', '/compact', 'Then that.'])
  // Held for another chat that is not working, it goes at once.
  h.scheduled.hold(OTHER, 'Elsewhere.', 'device-1:cmd-4')
  await h.advance(0)
  assert.deepEqual(sentTexts(h), ['Elsewhere.'])
  // Each send is answered when its turn ends, so the next waits for that.
  let answer: (result: ScheduledMessageSendResult) => void = () => undefined
  const slow = () => h.answerSends(() => new Promise((resolve) => (answer = resolve)))
  slow()
  await turnEnds(h)
  assert.deepEqual(sentTexts(h), ['Elsewhere.', 'First this.'])
  await h.advance(HOUR)
  assert.deepEqual(sentTexts(h), ['Elsewhere.', 'First this.'], 'the next one waits while this one is on its way')
  answer({ ok: true })
  await settle()
  await turnEnds(h)
  assert.deepEqual(sentTexts(h), ['Elsewhere.', 'First this.', '/compact'])
  answer({ ok: true })
  await settle()
  await turnEnds(h)
  assert.deepEqual(sentTexts(h), ['Elsewhere.', 'First this.', '/compact', 'Then that.'])
})

test('one turned away busy keeps its place, and one the chat refuses holds back none of the others', async () => {
  const h = harness()
  await started(h)
  h.working()
  h.scheduled.hold(CHAT, 'First.', 'device-1:cmd-1')
  h.scheduled.hold(CHAT, 'Second.', 'device-1:cmd-2')
  h.answerSends(() => ({ ok: false, code: 'busy', retryAfterMs: 60_000 }))
  await turnEnds(h)
  await h.advance(20_000)
  assert.deepEqual(sentTexts(h), ['First.'], 'the second never goes ahead of it')
  h.answerSends(() => (h.sent.at(-1)?.text === 'First.' ? { ok: false, message: 'No.' } : { ok: true }))
  await turnEnds(h)
  assert.deepEqual(sentTexts(h), ['First.', 'First.', 'Second.'])
  assert.deepEqual(texts(h), ['First.'], 'the refused one waits on the person')
})

test('a held message goes with the words that are neither kept nor listed, and after a restart with what was kept', async () => {
  const storage = memoryStorage()
  const h = harness({ storage })
  await h.scheduled.start()
  h.working()
  const listed: string[] = []
  h.scheduled.onChanged((state) => listed.push(JSON.stringify(state)))
  assert.ok(h.scheduled.hold(CHAT, 'Pressed “…”', 'press-1', undefined, true, undefined, 'Pressed “eu-west-1”').ok)
  await h.scheduled.flush()
  assert.ok(listed.length > 0 && !(storage.body + listed.join()).includes('eu-west-1'))
  const restarted = harness({ storage: { ...memoryStorage(), read: async () => storage.body } })
  await restarted.scheduled.start()
  for (const each of [h, restarted]) {
    each.sessions.splice(0)
    await each.advance(5 * MINUTE)
  }
  assert.deepEqual(
    [h, restarted].map((each) => each.sent.map(({ text }) => text)),
    [['Pressed “eu-west-1”'], ['Pressed “…”']],
  )
})

test('a held message moves in the order, and the order outlives a restart', async () => {
  const storage = memoryStorage()
  const h = harness({ storage })
  await started(h)
  h.working()
  for (const text of ['A', 'B', 'C']) h.scheduled.hold(CHAT, text, `device-1:${text}`)
  h.scheduled.hold(OTHER, 'Elsewhere', 'device-1:other')
  const id = (text: string) => h.scheduled.state().messages.find((message) => message.text === text)!.id
  assert.equal(h.scheduled.moveHeld(id('C'), id('A')), true)
  assert.equal(h.scheduled.moveHeld(id('A')), true)
  assert.deepEqual(
    texts(h).filter((text) => text !== 'Elsewhere'),
    ['C', 'B', 'A'],
  )
  assert.equal(h.scheduled.moveHeld(id('B'), 'sm-gone'), false)
  assert.equal(h.scheduled.moveHeld(id('B'), id('Elsewhere')), false, 'only among its own chat’s')
  await h.scheduled.dispose()
  const second = harness({ storage, now: h.now() })
  await started(second)
  await turnEnds(second)
  await second.advance(HOUR)
  assert.deepEqual(
    sentTexts(second).filter((text) => text !== 'Elsewhere'),
    ['C', 'B', 'A'],
  )
})

test('a held message sent now goes ahead of the others: into the running turn, or as the next one', async () => {
  const h = harness()
  await started(h)
  h.working()
  for (const text of ['A', 'B', 'C']) h.scheduled.hold(CHAT, text, `device-1:${text}`)
  const id = (text: string) => h.scheduled.state().messages.find((message) => message.text === text)!.id
  assert.equal(h.scheduled.sendHeldNow(id('C'), true), true)
  await h.advance(0)
  assert.deepEqual(
    h.sent.map((entry) => [entry.text, entry.steer]),
    [['C', true]],
  )
  // Not a steer: it waits for the turn to be stopped, at the head.
  h.scheduled.sendHeldNow(id('B'), false)
  assert.deepEqual(texts(h), ['B', 'A'])
  await turnEnds(h)
  assert.deepEqual(sentTexts(h).slice(0, 2), ['C', 'B'])
  // A steer that the turn could not take after all keeps its place.
  h.working()
  h.scheduled.hold(CHAT, 'D', 'device-1:D')
  h.answerSends(() => ({ ok: false, code: 'busy' }))
  h.scheduled.sendHeldNow(id('D'), true)
  await h.advance(0)
  assert.equal(texts(h)[0], 'D')
})

test('what an older version kept is sent as it was kept, once each and in order', async () => {
  const storage = memoryStorage(
    JSON.stringify({
      version: 1,
      messages: [
        // Two that the older version joined into one: nothing says where the second began.
        { id: 'sm-1', ...CHAT, text: 'One.\nTwo.', sendAt: T0, createdAt: T0, queued: true, sources: ['a', 'b'] },
        { id: 'sm-2', ...CHAT, text: 'Three.', sendAt: T0 + 1, createdAt: T0 + 1, queued: true, sources: ['c'] },
      ],
      heldSources: [['z', 'sm-0']],
    }),
  )
  const h = harness({ storage, idPrefix: 'new' })
  h.working()
  await started(h)
  // The device offers each again, never having heard the answer.
  for (const source of ['z', 'a', 'b', 'c']) h.scheduled.hold(CHAT, 'Again.', source)
  h.scheduled.hold(CHAT, 'Four.', 'd')
  assert.deepEqual(texts(h), ['One.\nTwo.', 'Three.', 'Four.'])
  for (let turn = 0; turn < 3; turn += 1) await turnEnds(h)
  assert.deepEqual(sentTexts(h), ['One.\nTwo.', 'Three.', 'Four.'])
})

test('a held message for a chat that is gone, or with no words, is refused rather than kept', async () => {
  const h = harness()
  await started(h)
  h.chats.clear()
  assert.equal(h.scheduled.hold(CHAT, 'Hello?', 'device-1:cmd-1').ok, false)
  h.chats.add(`${CHAT.workspaceId}/${CHAT.agentId}`)
  assert.equal(h.scheduled.hold(CHAT, '   ', 'device-1:cmd-2').ok, false)
  assert.deepEqual(h.scheduled.state().messages, [])
})

test('a held or scheduled message that is code keeps the indentation of its first line', async () => {
  const h = harness()
  await started(h)
  h.working()
  const code = '  if (a) {\n    b()\n  }'
  h.scheduled.hold(CHAT, `\n${code}\n`, 'device-1:cmd-1')
  h.scheduled.scheduleFrom(CHAT, `\n${code}\n`, h.now() + HOUR, 'device-1:cmd-2')
  assert.deepEqual(texts(h), [code, code])
  const update = parseScheduledMessageUpdate({ kind: 'schedule', ...CHAT, text: `${code}\n`, sendAt: 5 })
  assert.equal(update?.kind === 'schedule' && update.text, code)
})

test('a held message outlives a restart, still held for the turn', async () => {
  const storage = memoryStorage()
  const first = harness({ storage })
  await started(first)
  first.working()
  first.scheduled.hold(CHAT, 'Keep this.', 'device-1:cmd-1')
  await first.scheduled.dispose()
  const second = harness({ storage, now: first.now() })
  await second.scheduled.start()
  const [message] = second.scheduled.state().messages
  assert.equal(message?.queued, true)
  assert.equal(message?.text, 'Keep this.')
})

test('the same held command arriving again after its message went is not held or sent a second time', async () => {
  const h = harness()
  await started(h)
  assert.deepEqual(h.scheduled.hold(CHAT, 'Ship it.', 'device-1:cmd-1'), { ok: true, id: 'sm-1' })
  await h.advance(5_000)
  assert.deepEqual(
    h.sent.map((entry) => entry.text),
    ['Ship it.'],
  )
  assert.deepEqual(h.scheduled.state().messages, [])
  // The device lost the answer and offers it again under the same id.
  assert.deepEqual(h.scheduled.hold(CHAT, 'Ship it.', 'device-1:cmd-1'), { ok: true, id: 'sm-1', repeat: true })
  await h.advance(HOUR)
  assert.deepEqual(h.scheduled.state().messages, [])
  assert.equal(h.sent.length, 1, 'sent once')
  // A message taken back is gone too: its command does not bring it back.
  h.working()
  h.scheduled.hold(CHAT, 'Not this.', 'device-1:cmd-2')
  const [held] = h.scheduled.state().messages
  h.scheduled.update({ kind: 'delete', id: held!.id })
  assert.equal(h.scheduled.hold(CHAT, 'Not this.', 'device-1:cmd-2').ok, true)
  assert.deepEqual(h.scheduled.state().messages, [])
})

test('the same held command after a restart is not held or sent a second time', async () => {
  const storage = memoryStorage()
  const first = harness({ storage })
  await started(first)
  first.working()
  first.scheduled.hold(CHAT, 'First this.', 'device-1:cmd-1')
  first.scheduled.hold(CHAT, 'Then that.', 'device-1:cmd-2')
  first.idle()
  first.emit({ type: 'turn_completed' })
  await first.advance(5_000)
  assert.deepEqual(
    first.sent.map((entry) => entry.text),
    ['First this.', 'Then that.'],
  )
  first.working()
  first.scheduled.hold(CHAT, 'Still waiting.', 'device-1:cmd-3')
  await first.scheduled.dispose()

  const second = harness({ storage, now: first.now() })
  second.working()
  await started(second)
  // Gone before the restart, and still held across it: neither is held again.
  for (const [text, source] of [
    ['First this.', 'device-1:cmd-1'],
    ['Then that.', 'device-1:cmd-2'],
    ['Still waiting.', 'device-1:cmd-3'],
  ] as const)
    assert.equal(second.scheduled.hold(CHAT, text, source).ok, true)
  assert.deepEqual(
    second.scheduled.state().messages.map((message) => message.text),
    ['Still waiting.'],
  )
  second.idle()
  second.emit({ type: 'turn_completed' })
  await second.advance(5_000)
  assert.deepEqual(
    second.sent.map((entry) => entry.text),
    ['Still waiting.'],
  )
  // A command first seen now is a message of its own.
  second.scheduled.hold(CHAT, 'Something new.', 'device-1:cmd-4')
  await second.advance(5_000)
  assert.deepEqual(
    second.sent.map((entry) => entry.text),
    ['Still waiting.', 'Something new.'],
  )
})

test('a command held while the file is read, and already in it, is the file’s message', async () => {
  const storage = memoryStorage()
  const first = harness({ storage })
  await started(first)
  first.working()
  first.scheduled.hold(CHAT, 'Keep this.', 'device-1:cmd-1')
  await first.scheduled.dispose()
  // Another run mints other ids, as the app's random ones are.
  const second = harness({ storage, now: first.now(), idPrefix: 'run-2' })
  second.working()
  const starting = second.scheduled.start()
  second.scheduled.hold(CHAT, 'Keep this.', 'device-1:cmd-1')
  await starting
  assert.deepEqual(
    second.scheduled.state().messages.map((message) => message.text),
    ['Keep this.'],
  )
})

test('a message a paired machine scheduled goes at its time from here, and the same command twice is scheduled once', async () => {
  const h = harness()
  await started(h)
  const at = h.now() + HOUR
  assert.deepEqual(h.scheduled.scheduleFrom(CHAT, '  Start the migration.  ', at, 'device-1:cmd-1'), {
    ok: true,
    id: 'sm-1',
  })
  assert.deepEqual(h.scheduled.scheduleFrom(CHAT, 'Start the migration.', at, 'device-1:cmd-1'), {
    ok: true,
    id: 'sm-1',
  })
  const [message] = h.scheduled.state().messages
  assert.equal(h.scheduled.state().messages.length, 1)
  assert.equal(message?.text, 'Start the migration.')
  assert.equal(message?.sendAt, at)
  assert.equal(message?.queued, undefined, 'set for a time, not for the turn')
  assert.equal('sources' in message!, false, 'the commands it came in on stay out of the state')
  await h.advance(HOUR - MINUTE)
  assert.equal(h.sent.length, 0)
  await h.advance(MINUTE)
  assert.deepEqual(
    h.sent.map((entry) => [entry.chat, entry.text]),
    [[CHAT, 'Start the migration.']],
  )
  // Sent and gone: the same command arriving again is the same message.
  assert.deepEqual(h.scheduled.scheduleFrom(CHAT, 'Start the migration.', at, 'device-1:cmd-1'), {
    ok: true,
    id: 'sm-1',
  })
  assert.deepEqual(h.scheduled.state().messages, [])
})

test('a scheduled message from a paired machine is refused for a chat that is gone, with no words, or with no time', async () => {
  const h = harness()
  await started(h)
  assert.equal(h.scheduled.scheduleFrom(CHAT, '   ', h.now() + HOUR, 'device-1:cmd-1').ok, false)
  assert.equal(h.scheduled.scheduleFrom(CHAT, 'Later.', Number.NaN, 'device-1:cmd-2').ok, false)
  h.chats.clear()
  assert.equal(h.scheduled.scheduleFrom(CHAT, 'Later.', h.now() + HOUR, 'device-1:cmd-3').ok, false)
  assert.deepEqual(h.scheduled.state().messages, [])
})

test('a scheduled message from a paired machine outlives a restart, and its command is still known', async () => {
  const storage = memoryStorage()
  const first = harness({ storage })
  await started(first)
  first.scheduled.scheduleFrom(CHAT, 'Tomorrow.', first.now() + 12 * HOUR, 'device-1:cmd-1')
  await first.scheduled.dispose()
  const second = harness({ storage, now: first.now() })
  await second.scheduled.start()
  assert.deepEqual(
    second.scheduled.state().messages.map((message) => message.text),
    ['Tomorrow.'],
  )
  assert.deepEqual(second.scheduled.scheduleFrom(CHAT, 'Tomorrow.', first.now(), 'device-1:cmd-1'), {
    ok: true,
    id: 'sm-1',
  })
  assert.equal(second.scheduled.state().messages.length, 1)
})

const PICTURE = { path: '/data/held-message-pictures/a/0', name: 'screenshot.png', mediaType: 'image/png', bytes: 9 }
const FILE = { path: '/data/tailnet-uploads/device/u-1/notes.txt', name: 'notes.txt', bytes: 9 }

test('a held message keeps what it carries across a restart, says it by name, and goes with it', async () => {
  const storage = memoryStorage()
  const first = harness({ storage })
  await started(first)
  first.working()
  const carried = {
    images: [PICTURE],
    files: [FILE],
    skills: ['review'],
    mentions: [{ path: 'docs', kind: 'folder' as const }],
  }
  assert.deepEqual(first.scheduled.hold(CHAT, '', 'device-1:cmd-1', carried), { ok: true, id: 'sm-1' })
  const [held] = first.scheduled.state().messages
  // A window is told names, never where they are kept.
  assert.deepEqual(held?.carries, {
    images: ['screenshot.png'],
    files: ['notes.txt'],
    skills: ['review'],
    mentions: [{ path: 'docs', kind: 'folder' }],
  })
  assert.equal(JSON.stringify(first.scheduled.state()).includes(PICTURE.path), false)
  await first.scheduled.dispose()

  const second = harness({ storage, now: first.now() })
  second.working()
  await started(second)
  assert.deepEqual(second.scheduled.state().messages[0]?.carries?.images, ['screenshot.png'])
  second.idle()
  second.emit({ type: 'turn_completed' })
  await second.advance(5_000)
  assert.deepEqual(second.sent, [{ chat: CHAT, text: '', commandId: 'scheduled-message:sm-1', carried }])
  assert.deepEqual(second.released, [{ carried, sent: true }])
})

test('each held message keeps what it carries, and a deleted one lets it go', async () => {
  const h = harness()
  await started(h)
  h.working()
  const pictures = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ ...PICTURE, path: `${PICTURE.path}-${index}` }))
  h.scheduled.hold(CHAT, 'First.', 'device-1:cmd-1', { images: pictures(10) })
  h.scheduled.hold(CHAT, 'Second.', 'device-1:cmd-2', { images: pictures(3), skills: ['review'] })
  const messages = h.scheduled.state().messages
  assert.deepEqual(
    messages.map((message) => [message.text, message.carries?.images?.length, message.carries?.skills]),
    [
      ['First.', 10, undefined],
      ['Second.', 3, ['review']],
    ],
  )
  // Repeated, a command keeps nothing new.
  assert.deepEqual(h.scheduled.hold(CHAT, 'Second.', 'device-1:cmd-2', { images: pictures(1) }), {
    ok: true,
    id: messages[1]!.id,
    repeat: true,
  })
  h.scheduled.update({ kind: 'delete', id: messages[1]!.id })
  assert.deepEqual(h.released, [{ carried: { images: pictures(3), skills: ['review'] }, sent: false }])
})

test('a record from before held messages carried anything still loads, and one without words needs a carry', async () => {
  const storage = memoryStorage(
    JSON.stringify({
      version: 1,
      messages: [
        { id: 'sm-1', ...CHAT, text: 'Old.', sendAt: T0, createdAt: T0, queued: true, sources: ['a'] },
        { id: 'sm-2', ...CHAT, text: '', sendAt: T0, createdAt: T0, queued: true, sources: ['b'] },
        { id: 'sm-3', ...CHAT, text: '', sendAt: T0, createdAt: T0, queued: true, carried: { skills: ['review'] } },
      ],
    }),
  )
  const h = harness({ storage })
  h.working()
  await started(h)
  assert.deepEqual(
    h.scheduled.state().messages.map((message) => [message.id, message.carries ?? null]),
    [
      ['sm-1', null],
      ['sm-3', { skills: ['review'] }],
    ],
  )
})

test('one scheduled while the saved messages are being read is saved with them, never over them', async () => {
  const saved = memoryStorage()
  const first = harness({ storage: saved })
  await started(first)
  first.scheduled.update({ kind: 'schedule', ...CHAT, text: 'Saved before.', sendAt: first.now() + HOUR })
  await first.scheduled.dispose()

  // The read is slow; a message is scheduled before it answers.
  let answer: (body: string | null) => void = () => undefined
  const writes: string[] = []
  const second = harness({
    storage: {
      read: () => new Promise<string | null>((resolve) => (answer = resolve)),
      write: async (body) => void writes.push(body),
    },
    idPrefix: 'b',
  })
  const starting = second.scheduled.start()
  second.scheduled.update({ kind: 'schedule', ...OTHER, text: 'Scheduled meanwhile.', sendAt: second.now() + HOUR })
  await Promise.resolve()
  assert.deepEqual(writes, [], 'nothing is written before the saved messages are read')
  answer(saved.body)
  await starting
  await second.scheduled.flush()
  assert.deepEqual(
    (JSON.parse(writes.at(-1)!) as { messages: Array<{ text: string }> }).messages.map((entry) => entry.text),
    ['Saved before.', 'Scheduled meanwhile.'],
  )
})

test('one scheduled while a read that then fails is running is never written over the saved messages', async () => {
  let fail: (error: Error) => void = () => undefined
  const writes: string[] = []
  const h = harness({
    storage: {
      read: () => new Promise<string | null>((_resolve, reject) => (fail = reject)),
      write: async (body) => void writes.push(body),
    },
  })
  const starting = h.scheduled.start()
  h.scheduled.update({ kind: 'schedule', ...CHAT, text: 'Scheduled meanwhile.', sendAt: h.now() + HOUR })
  fail(new Error('database disk image is malformed'))
  await starting
  await h.scheduled.flush()
  assert.deepEqual(writes, [])
})

test('where nothing may go at a set time, a scheduled message stays with the reason, and none goes late after', async () => {
  const storage = memoryStorage()
  const before = harness({ storage })
  await started(before)
  before.scheduled.scheduleFrom(CHAT, 'Early.', T0 + HOUR, 'one')
  before.scheduled.scheduleFrom(OTHER, 'Early too.', T0 + HOUR, 'two')
  before.scheduled.scheduleFrom(CHAT, 'Mine to send.', T0 + HOUR, 'three')
  before.scheduled.scheduleFrom(CHAT, 'Late.', T0 + 10 * HOUR, 'four')
  await before.scheduled.dispose()

  const off = 'On this machine, Acme doesn’t let agents start work at a set time.'
  const held = harness({ storage, now: T0 + 2 * MINUTE, idPrefix: 'held', refusal: () => off })
  await started(held)
  await held.advance(3 * HOUR)
  assert.equal(held.sent.length, 0)
  assert.deepEqual(
    held.scheduled.state().messages.map((entry) => entry.failure),
    [1, 2, 3, 4].map(() => off.slice(0, -1)),
  )
  assert.deepEqual(held.scheduled.scheduleFrom(CHAT, 'New.', T0 + 9 * HOUR, 'five'), { ok: false, reason: off })
  // What waits for the end of a turn has no set time, and what the person sends themselves has none either.
  held.scheduled.hold(OTHER, 'After the turn.', 'six')
  await held.advance(MINUTE)
  held.working()
  held.scheduled.update({ kind: 'send-now', id: held.scheduled.state().messages[2]!.id })
  await held.advance(MINUTE)
  assert.deepEqual(
    held.sent.map((entry) => entry.text),
    ['After the turn.'],
  )
  held.idle()
  await held.advance(MINUTE)
  assert.equal(held.sent.at(-1)!.text, 'Mine to send.')
  await held.scheduled.dispose()

  const after = harness({ storage, now: T0 + 5 * HOUR, idPrefix: 'after' })
  await started(after)
  assert.equal(after.sent.length, 0, 'the two whose time passed do not go together, late')
  assert.deepEqual(
    after.scheduled
      .state()
      .messages.map((entry) => [entry.text, entry.failure?.startsWith('its time passed') ?? false]),
    [
      ['Early.', true],
      ['Early too.', true],
      ['Late.', false],
    ],
  )
  after.scheduled.update({ kind: 'send-now', id: after.scheduled.state().messages[0]!.id })
  await after.advance(6 * HOUR)
  assert.deepEqual(
    after.sent.map((entry) => entry.text),
    ['Early.', 'Late.'],
  )
})
