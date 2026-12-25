// A chat a usage limit stopped picks up again when the limit resets: the
// notice, the schedule kept in a file, the one timer and its re-arming on wake
// and start, every check made when a resume comes due, and the ways one is
// taken back.
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, test } from 'vitest'
import { savedStoreRecord, snapshotStorageAt } from '../../../tests/studio-database'

import type {
  ConversationEvent,
  ConversationMessageOrigin,
  ConversationSessionSummary,
} from '../../shared/conversation-runtime'
import type { UsageLimitHit, UsageLimitProvider } from '../../shared/usage-limits'
import {
  createUsageLimitResumer,
  USAGE_LIMIT_RESUME_MESSAGE,
  usageLimitResumeMessage,
  restartResumeMessage,
  MAX_RESUME_ATTEMPTS,
  RESTART_RESUME_MESSAGE,
  RESUME_BATCH,
  RESUME_GAP_MS,
  RESTART_NOTICE_MS,
  type UsageLimitResumeChatRecord,
  type UsageLimitResumeSendResult,
  type UsageLimitResumeStorage,
} from './resume'
import type { UsageRateLimitAnswer } from './store'

const MINUTE = 60_000
const HOUR = 60 * MINUTE
const T0 = Date.UTC(2026, 9, 7, 21, 0)
const CHAT = { workspaceId: 'ws-1', agentId: 'agent-1' }
const OTHER = { workspaceId: 'ws-2', agentId: 'agent-2' }

const scratch = mkdtempSync(join(tmpdir(), 'se-usage-resume-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

function memoryStorage(initial: string | null = null): UsageLimitResumeStorage & { body: string | null } {
  const storage = {
    body: initial,
    read: async () => storage.body,
    write: async (body: string) => {
      storage.body = body
    },
  }
  return storage
}

type Harness = ReturnType<typeof harness>

function harness(options: { storage?: UsageLimitResumeStorage; now?: number } = {}) {
  let now = options.now ?? T0
  const timers: Array<{ at: number; callback: () => void; cleared: boolean }> = []
  const hitListeners = new Set<(hit: UsageLimitHit) => void>()
  const eventListeners = new Set<(event: ConversationEvent) => void>()
  const sessions: ConversationSessionSummary[] = []
  const records = new Map<string, UsageLimitResumeChatRecord>()
  const rounds: Array<{ chat: typeof CHAT; task: string; at: number }> = []
  const followUps: Array<{ chat: typeof CHAT; ok: boolean }> = []
  let roundsStart = true
  const sent: Array<{ chat: typeof CHAT; message: string; commandId: string }> = []
  const limits = new Map<UsageLimitProvider, UsageRateLimitAnswer>()
  const stops = new Map<string, number>()
  const storage = options.storage ?? memoryStorage()
  let sendAnswer: (chat: typeof CHAT) => UsageLimitResumeSendResult = () => ({ ok: true })
  const logs: string[] = []

  const resumer = createUsageLimitResumer({
    storage,
    onLimitHit: (listener) => {
      hitListeners.add(listener)
      return () => hitListeners.delete(listener)
    },
    rateLimit: (provider) => limits.get(provider) ?? { limited: false, resetsAt: null, windowId: null },
    limitKind: (_provider, windowId) =>
      windowId === 'five_hour' ? 'session' : windowId === 'seven_day' ? 'weekly' : null,
    listSessions: () => sessions,
    onConversationEvent: (listener) => {
      eventListeners.add(listener)
      return () => eventListeners.delete(listener)
    },
    chat: (chat) => records.get(`${chat.workspaceId}/${chat.agentId}`) ?? null,
    stopAskedAt: (sessionId) => stops.get(sessionId),
    // As the lifecycle does: the round starts now, and the record says so.
    beforeSubagentResume: (chat, task) => {
      if (!roundsStart) return null
      rounds.push({ chat: { workspaceId: chat.workspaceId, agentId: chat.agentId }, task, at: now })
      const key = `${chat.workspaceId}/${chat.agentId}`
      const record = records.get(key)
      if (record) records.set(key, { ...record, roundStartedAt: now })
      return now
    },
    afterSubagentResume: (chat, result) => {
      followUps.push({ chat: { workspaceId: chat.workspaceId, agentId: chat.agentId }, ok: result.ok })
    },
    send: async (chat, message, commandId) => {
      sent.push({ chat, message, commandId })
      // The runtime records the message as it goes in, as a real send does:
      // marked as Studio's, which the send asks for.
      for (const listener of eventListeners)
        listener(userMessage(chat, now, { kind: 'studio', reason: 'usage-resume' }))
      return sendAnswer(chat)
    },
    now: () => now,
    random: () => 0.5,
    setTimer: (callback, ms) => {
      const timer = { at: now + ms, callback, cleared: false }
      timers.push(timer)
      return timer
    },
    clearTimer: (handle) => {
      ;(handle as { cleared: boolean }).cleared = true
    },
    log: (message) => logs.push(message),
  })

  function addChat(chat = CHAT, session: Partial<ConversationSessionSummary> = {}) {
    records.set(`${chat.workspaceId}/${chat.agentId}`, { settled: false })
    sessions.push({
      sessionId: `s-${chat.agentId}`,
      ...chat,
      providerId: 'claude-agent',
      modelId: 'default',
      status: 'ready',
      createdAt: T0 - HOUR,
      updatedAt: T0,
      phase: 'failed',
      ...session,
    })
  }

  function hit(chat = CHAT, input: Partial<UsageLimitHit> = {}) {
    const event: UsageLimitHit = {
      provider: 'claude',
      sessionId: `s-${chat.agentId}`,
      resetsAt: now + 2 * HOUR,
      windowId: 'five_hour',
      at: now,
      ...input,
    }
    for (const listener of hitListeners) listener(event)
  }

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
  }

  /** Move the wall clock with no timer running: the computer slept, or the app was closed. */
  function jump(ms: number) {
    now += ms
  }

  function armed(): number[] {
    return timers.filter((timer) => !timer.cleared).map((timer) => timer.at)
  }

  return {
    resumer,
    storage,
    sessions,
    records,
    rounds,
    followUps,
    sent,
    limits,
    stops,
    logs,
    hitListeners,
    addChat,
    hit,
    advance,
    jump,
    armed,
    emit: (event: ConversationEvent) => eventListeners.forEach((listener) => listener(event)),
    /** The lifecycle finds no ended sub-agent: no round can start. */
    refuseRounds: () => {
      roundsStart = false
    },
    answerSends: (answer: typeof sendAnswer) => {
      sendAnswer = answer
    },
    now: () => now,
  }
}

function userMessage(chat: typeof CHAT, at: number, origin?: ConversationMessageOrigin): ConversationEvent {
  return {
    id: `u-${at}`,
    sessionId: `s-${chat.agentId}`,
    ...chat,
    providerId: 'claude-agent',
    modelId: 'default',
    type: 'user_message',
    createdAt: at,
    payload: { text: 'hello', ...(origin ? { origin } : {}) },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

async function started(options?: Parameters<typeof harness>[0]): Promise<Harness> {
  const h = harness(options)
  await h.resumer.start()
  return h
}

const notice = (h: Harness) => h.resumer.state().notices.find((entry) => entry.agentId === CHAT.agentId) ?? null

test('the setting is on by default, so a limit hit schedules the resume of a chat or a sub-agent at once', async () => {
  const h = await started()
  assert.equal(h.resumer.state().autoResume, true)
  h.addChat()
  h.addChat(CHILD)
  h.records.set(`${CHILD.workspaceId}/${CHILD.agentId}`, { settled: false, subagentOf: PARENT.agentId })
  h.hit()
  h.hit(CHILD)
  assert.ok(notice(h)!.resumeAt! > T0 + 2 * HOUR)
  assert.ok(h.resumer.state().notices.find((entry) => entry.agentId === CHILD.agentId)!.resumeAt! > T0 + 2 * HOUR)
})

test('a limit hit puts a notice on the chat, with when it resets, and schedules nothing while the setting is off', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: false })
  h.addChat()
  h.hit()
  assert.deepEqual(notice(h), {
    ...CHAT,
    provider: 'claude',
    limit: 'session',
    resetsAt: T0 + 2 * HOUR,
    hitAt: T0,
    resumeAt: null,
  })
  assert.deepEqual(h.armed(), [])
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 0)
  // Unscheduled, the notice goes once the limit has reset: it says nothing true then.
  assert.equal(notice(h), null)
})

test('Resume at reset schedules the resume a minute and a bit after the reset, and sends it then', async () => {
  const h = await started()
  h.addChat()
  h.hit()
  h.resumer.update({ kind: 'schedule', ...CHAT })
  const resumeAt = notice(h)!.resumeAt!
  assert.ok(resumeAt >= T0 + 2 * HOUR + MINUTE && resumeAt <= T0 + 2 * HOUR + MINUTE + 30_000, String(resumeAt))
  await h.advance(2 * HOUR)
  assert.equal(h.sent.length, 0)
  await h.advance(2 * MINUTE)
  assert.deepEqual(h.sent, [{ chat: CHAT, message: USAGE_LIMIT_RESUME_MESSAGE, commandId: `usage-limit-resume:${T0}` }])
  assert.match(USAGE_LIMIT_RESUME_MESSAGE, /^\[BuildDog\] Continue where you left off/)
  // A turn may have stopped half way through a command: the agent is asked to look first.
  assert.match(USAGE_LIMIT_RESUME_MESSAGE, /check what is already done/)
  // Sent: the notice is gone, and Studio's own message did not count as the person's.
  assert.equal(notice(h), null)
})

test('the setting says that it was turned on here only when somebody turned it on here, not when it was handed over', async () => {
  const h = await harness()
  const said = () => h.resumer.state().turnedOnHere ?? false
  assert.equal(said(), false, 'on from the start is nobody’s choice')
  h.resumer.update({ kind: 'auto', enabled: false })
  h.resumer.update({ kind: 'auto', enabled: true }, { handed: true })
  assert.deepEqual([h.resumer.state().autoResume, said()], [true, false])
  let told = 0
  h.resumer.onChanged(() => (told += 1))
  h.resumer.update({ kind: 'auto', enabled: true })
  assert.deepEqual([said(), told], [true, 1], 'news, though the setting itself was on already')
  h.resumer.update({ kind: 'auto', enabled: false })
  assert.equal(said(), false)
})

test('with the setting on, a hit is scheduled at once, and Cancel keeps the notice without the schedule', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  assert.ok(notice(h)!.resumeAt !== null)
  h.resumer.update({ kind: 'cancel', ...CHAT })
  assert.equal(notice(h)!.resumeAt, null)
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 0)
})

test('Dismiss drops the notice and whatever it had scheduled', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  h.resumer.update({ kind: 'dismiss', ...CHAT })
  assert.equal(notice(h), null)
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 0)
})

test('the person writing to the chat takes the resume back', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  h.jump(10 * MINUTE)
  h.emit(userMessage(CHAT, h.now()))
  assert.equal(notice(h), null)
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 0)
})

test('a message Studio sent the chat (a launched agent’s notice) does not take the resume back', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  h.jump(10 * MINUTE)
  h.emit(userMessage(CHAT, h.now(), { kind: 'studio', reason: 'agent-notice' }))
  assert.notEqual(notice(h), null)
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 1)
})

test('a message the person sent that the event stream missed still stops the resume when it comes due', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  // The chat's own session says the person wrote, as a resumed session reads it back.
  h.sessions[0]!.lastUserMessageAt = T0 + HOUR
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 0)
  assert.equal(notice(h), null)
  assert.match(h.logs.join('\n'), /written to it since/)
})

test('the person writing to another chat in the same workspace does not take this one’s resume back', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  const sibling = { workspaceId: CHAT.workspaceId, agentId: 'agent-sibling' }
  h.addChat(sibling, { lastUserMessageAt: T0 + HOUR })
  h.hit()
  h.jump(HOUR)
  h.emit(userMessage(sibling, h.now()))
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 1)
  assert.deepEqual(h.sent[0]?.chat, CHAT)
})

test('a chat deleted before its resume is forgotten, and none is sent', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  h.records.delete('ws-1/agent-1')
  h.resumer.prune()
  assert.equal(notice(h), null)
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 0)
})

test('a chat put to rest is not resumed', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  h.records.get('ws-1/agent-1')!.settled = true
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 0)
  assert.match(h.logs.join('\n'), /put to rest/)
})

test('a busy chat is looked at again a minute later, and resumed once it is idle', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat(CHAT, { phase: 'running' })
  h.hit()
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 0)
  assert.ok(notice(h)!.resumeAt! > h.now())
  // Waiting on an approval is busy too.
  h.sessions[0].phase = 'waiting_for_approval'
  await h.advance(MINUTE)
  assert.equal(h.sent.length, 0)
  h.sessions[0].phase = 'completed'
  await h.advance(MINUTE)
  assert.equal(h.sent.length, 1)
})

test('a chat that stays busy is given up on', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat(CHAT, { phase: 'running' })
  h.hit()
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 0)
  assert.equal(notice(h), null)
  assert.match(h.logs.join('\n'), /stayed busy/)
})

test('a provider still limited by a window that resets later moves the resume to that reset', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  const weekly = T0 + 3 * 24 * HOUR
  h.limits.set('claude', { limited: true, resetsAt: weekly, windowId: 'seven_day' })
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 0)
  assert.equal(notice(h)!.resetsAt, weekly)
  assert.equal(notice(h)!.limit, 'weekly')
  assert.ok(notice(h)!.resumeAt! > weekly)
  h.limits.delete('claude')
  await h.advance(3 * 24 * HOUR)
  assert.equal(h.sent.length, 1)
})

test('a chat has one resume: a newer hit replaces the one it had', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  h.jump(MINUTE)
  h.hit(CHAT, { resetsAt: h.now() + 4 * HOUR, windowId: 'seven_day' })
  const notices = h.resumer.state().notices
  assert.equal(notices.length, 1)
  assert.equal(notices[0].limit, 'weekly')
  await h.advance(5 * HOUR)
  assert.equal(h.sent.length, 1)
})

test('a limit hit is resumed once: the same hit heard again after its resume is ignored', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 1)
  h.hit(CHAT, { at: T0, resetsAt: h.now() + HOUR })
  assert.equal(notice(h), null)
  await h.advance(2 * HOUR)
  assert.equal(h.sent.length, 1)
})

test('a hit with no reset, or one already past, is a notice only: there is nothing to wait for', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit(CHAT, { resetsAt: null, windowId: null })
  assert.deepEqual(
    { ...notice(h)!, hitAt: 0 },
    { ...CHAT, provider: 'claude', limit: null, resetsAt: null, hitAt: 0, resumeAt: null },
  )
  h.resumer.update({ kind: 'schedule', ...CHAT })
  assert.equal(notice(h)!.resumeAt, null)
  h.hit(CHAT, { resetsAt: h.now() - MINUTE })
  assert.equal(notice(h)!.resetsAt, null)
  assert.deepEqual(h.armed(), [])
})

test('several chats due together go out together, a few at a time', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat(CHAT)
  h.addChat(OTHER)
  const reset = T0 + HOUR
  h.hit(CHAT, { resetsAt: reset })
  h.hit(OTHER, { resetsAt: reset })
  // The same jitter here, so both are due at the same moment.
  const fireAt = h.resumer.state().notices[0].resumeAt!
  assert.equal(h.resumer.state().notices[1].resumeAt, fireAt)
  await h.advance(fireAt - h.now())
  assert.deepEqual(
    h.sent.map((entry) => entry.chat.agentId),
    ['agent-1', 'agent-2'],
  )
})

test('a refused send while a turn started is tried again', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  h.answerSends(() => ({ ok: false, code: 'busy', message: 'The agent is still working.' }))
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  assert.ok(notice(h)!.resumeAt! > h.now(), 'rescheduled')
  h.answerSends(() => ({ ok: true }))
  await h.advance(2 * MINUTE)
  assert.equal(h.sent.length, 2)
  assert.equal(notice(h), null)
})

test('any other refusal stays on the chat as a notice saying why, and Retry sends it again as a new command', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  h.answerSends(() => ({ ok: false, message: 'This chat’s agent isn’t available.' }))
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  assert.deepEqual(notice(h), {
    ...CHAT,
    provider: 'claude',
    limit: 'session',
    resetsAt: T0 + 2 * HOUR,
    hitAt: T0,
    resumeAt: null,
    failure: 'This chat’s agent isn’t available',
  })
  // It stays past the reset it was about: the person has not read it yet.
  await h.advance(6 * HOUR)
  assert.equal(notice(h)?.failure, 'This chat’s agent isn’t available')
  assert.equal(h.sent.length, 1, 'nothing is retried by itself')

  h.answerSends(() => ({ ok: true }))
  h.resumer.update({ kind: 'retry', ...CHAT })
  await h.advance(10_000)
  assert.equal(h.sent.length, 2)
  assert.equal(h.sent[1]?.commandId, `usage-limit-resume:${T0}:1`, 'the first id’s receipt holds its refusal')
  assert.equal(notice(h), null)
})

test('turning the setting on schedules every chat already waiting on a reset still ahead', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: false })
  h.addChat()
  h.addChat(OTHER)
  h.hit()
  h.hit(OTHER, { resetsAt: null })
  assert.equal(notice(h)!.resumeAt, null)
  h.resumer.update({ kind: 'auto', enabled: true })
  const resumeAt = notice(h)!.resumeAt!
  assert.ok(resumeAt >= T0 + 2 * HOUR + MINUTE && resumeAt <= T0 + 2 * HOUR + MINUTE + 30_000, String(resumeAt))
  // One with no reset known has nothing to wait for.
  assert.equal(h.resumer.state().notices.find((entry) => entry.agentId === OTHER.agentId)?.resumeAt, null)
  await h.advance(3 * HOUR)
  assert.deepEqual(
    h.sent.map((entry) => entry.chat),
    [CHAT],
  )
})

test('the schedule and the setting survive a restart, and a resume due while the app was closed goes out after start', async () => {
  const storage = memoryStorage()
  const first = await started({ storage })
  first.resumer.update({ kind: 'auto', enabled: true })
  first.addChat()
  first.hit()
  const saved = notice(first)!
  await first.resumer.dispose()

  // Closed past the reset.
  const second = harness({ storage, now: T0 + 5 * HOUR })
  second.addChat()
  await second.resumer.start()
  assert.equal(second.resumer.state().autoResume, true)
  assert.deepEqual(notice(second), saved)
  // Not at the very start: the app is still finding its chats.
  assert.equal(second.sent.length, 0)
  await second.advance(30_000)
  assert.equal(second.sent.length, 1)
})

test('waking from sleep reads the wall clock again, rather than trusting the timer', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  // The timer armed for the reset never ran: the computer slept through it.
  h.jump(3 * HOUR)
  assert.equal(h.sent.length, 0)
  h.resumer.wake()
  await settle()
  assert.equal(h.sent.length, 1)
})

test('the timer is never armed further ahead than a quarter of an hour', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit(CHAT, { resetsAt: T0 + 3 * 24 * HOUR })
  assert.deepEqual(h.armed(), [T0 + 15 * MINUTE])
})

test('the saved resumes round-trip, and a malformed record is an empty one', async () => {
  const dir = mkdtempSync(join(scratch, 'db-'))
  const storage = snapshotStorageAt(dir, 'usage_limit_resumes')
  const first = harness({ storage })
  await first.resumer.start()
  first.resumer.update({ kind: 'auto', enabled: true })
  first.addChat()
  first.hit()
  await first.resumer.dispose()
  const written = JSON.parse(savedStoreRecord(dir, 'usage_limit_resumes')!)
  assert.equal(written.version, 1)
  assert.equal(written.autoResume, true)
  assert.deepEqual(
    written.pending.map((entry: { workspaceId: string; provider: string; resetsAt: number }) => [
      entry.workspaceId,
      entry.provider,
      entry.resetsAt,
    ]),
    [['ws-1', 'claude', T0 + 2 * HOUR]],
  )

  const second = harness({ storage: snapshotStorageAt(dir, 'usage_limit_resumes') })
  second.addChat()
  await second.resumer.start()
  assert.equal(second.resumer.state().notices.length, 1)

  const broken = harness({ storage: memoryStorage('{"version":1,"pending":[{"workspaceId":7}],"autoResume":"yes"}') })
  await broken.resumer.start()
  // Only an explicit false turns the setting off; anything else reads as its default, on.
  assert.deepEqual(broken.resumer.state(), { autoResume: true, notices: [] })
  const missing = harness({ storage: snapshotStorageAt(mkdtempSync(join(scratch, 'db-')), 'usage_limit_resumes') })
  await missing.resumer.start()
  assert.deepEqual(missing.resumer.state(), { autoResume: true, notices: [] })
})

test('resumes that cannot be read are never written over', async () => {
  const writes: string[] = []
  const h = harness({
    storage: {
      read: async () => {
        throw new Error('database disk image is malformed')
      },
      write: async (body) => void writes.push(body),
    },
  })
  await h.resumer.start()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  await h.resumer.dispose()
  assert.deepEqual(writes, [])
  assert.ok(h.logs.some((message) => message.includes('could not be read')))
})

test('a hit for a session this process does not run is not its to resume', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.hit(CHAT)
  assert.deepEqual(h.resumer.state().notices, [])
})

test('every change is told to the listeners', async () => {
  const h = await started()
  const told: number[] = []
  h.resumer.onChanged((state) => told.push(state.notices.length))
  h.addChat()
  h.hit()
  h.resumer.update({ kind: 'dismiss', ...CHAT })
  assert.deepEqual(told, [1, 0])
})

test('a refused resume is still on the chat after a restart, and its Retry counts on from there', async () => {
  const storage = memoryStorage()
  const first = await started({ storage })
  first.resumer.update({ kind: 'auto', enabled: true })
  first.addChat()
  first.hit()
  first.answerSends(() => ({ ok: false, message: 'This chat’s agent isn’t available.' }))
  await first.advance(2 * HOUR + 2 * MINUTE)
  first.resumer.update({ kind: 'retry', ...CHAT })
  await first.advance(10_000)
  assert.equal(first.sent.at(-1)?.commandId, `usage-limit-resume:${T0}:1`)
  await first.resumer.dispose()

  const second = harness({ storage, now: first.now() + HOUR })
  second.addChat()
  await second.resumer.start()
  assert.equal(notice(second)?.failure, 'This chat’s agent isn’t available')
  second.resumer.update({ kind: 'retry', ...CHAT })
  await second.advance(30_000)
  assert.equal(second.sent.at(-1)?.commandId, `usage-limit-resume:${T0}:2`)
})

test('a hit heard while the file is being read neither overwrites it nor goes unscheduled', async () => {
  const storage = memoryStorage()
  const first = await started({ storage })
  first.resumer.update({ kind: 'auto', enabled: true })
  first.addChat(OTHER)
  first.hit(OTHER)
  await first.resumer.dispose()
  const saved = storage.body

  // The next start's read is slow; a limit hit arrives before it is done.
  let finishRead: () => void = () => undefined
  const slow: UsageLimitResumeStorage & { body: string | null } = {
    body: saved,
    read: () => new Promise((resolve) => (finishRead = () => resolve(slow.body))),
    write: async (body) => {
      slow.body = body
    },
  }
  const second = harness({ storage: slow })
  second.addChat()
  second.addChat(OTHER)
  const starting = second.resumer.start()
  second.hit()
  await settle()
  assert.equal(slow.body, saved, 'nothing is written before the file is read')

  finishRead()
  await starting
  await settle()
  const body = JSON.parse(slow.body!) as { autoResume: boolean; pending: Array<{ agentId: string }> }
  assert.equal(body.autoResume, true, 'the setting survives')
  assert.deepEqual(body.pending.map((entry) => entry.agentId).sort(), [CHAT.agentId, OTHER.agentId])
  // Heard before the setting was known, it is scheduled once it is.
  assert.ok(notice(second)?.resumeAt, 'the new hit is scheduled')
})

// ── Sub-agents ────────────────────────────────────────────────────────────

const PARENT = { workspaceId: 'ws-1', agentId: 'parent-1' }
const CHILD = { workspaceId: 'ws-1', agentId: 'child-1' }

function laneEvent(
  chat: typeof CHAT,
  at: number,
  toolUseId: string,
  status: string,
  description?: string,
): ConversationEvent {
  return {
    id: `lane-${toolUseId}-${status}-${at}`,
    sessionId: `s-${chat.agentId}`,
    ...chat,
    providerId: 'claude-agent',
    modelId: 'default',
    type: 'subagent_status',
    createdAt: at,
    payload: { toolUseId, status, ...(description ? { description } : {}) },
  }
}

test('a sub-agent that the app runs is resumed as a new round of its task, which starts before the send', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat(PARENT)
  h.addChat(CHILD)
  h.records.set(`${CHILD.workspaceId}/${CHILD.agentId}`, { settled: false, subagentOf: PARENT.agentId })
  h.hit(CHILD)
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  assert.deepEqual(
    h.rounds.map((round) => round.chat),
    [CHILD],
  )
  assert.equal(h.rounds[0]!.task, h.sent[0]!.message)
})

test('a sub-agent whose parent gave it another task after the limit stopped it is not resumed', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat(PARENT)
  h.addChat(CHILD)
  h.records.set(`${CHILD.workspaceId}/${CHILD.agentId}`, { settled: false, subagentOf: PARENT.agentId })
  h.hit(CHILD)
  h.records.set(`${CHILD.workspaceId}/${CHILD.agentId}`, {
    settled: false,
    subagentOf: PARENT.agentId,
    roundStartedAt: T0 + HOUR,
  })
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 0)
  assert.deepEqual(h.rounds, [])
})

test('the parent gets one message that names the sub-agents of its CLI that failed in the turn the limit stopped', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat(PARENT)
  h.emit(userMessage(PARENT, T0 - MINUTE))
  h.emit(laneEvent(PARENT, T0 - MINUTE, 'tool-a', 'running', 'Review the diff'))
  h.emit(laneEvent(PARENT, T0 - MINUTE, 'tool-b', 'running', 'Run the tests'))
  h.emit(laneEvent(PARENT, T0 - MINUTE, 'tool-c', 'running', 'Read the docs'))
  h.emit(laneEvent(PARENT, T0 - 30_000, 'tool-a', 'failed', 'Review the diff'))
  h.emit(laneEvent(PARENT, T0 - 30_000, 'tool-b', 'failed', 'Run the tests'))
  h.emit(laneEvent(PARENT, T0 - 30_000, 'tool-c', 'completed', 'Read the docs'))
  h.hit(PARENT)
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  assert.equal(
    h.sent[0]!.message,
    usageLimitResumeMessage({ stopped: true, subagents: ['Review the diff', 'Run the tests'] }),
  )
  assert.match(h.sent[0]!.message, /- Review the diff\n- Run the tests/)
  assert.doesNotMatch(h.sent[0]!.message, /Read the docs/)
})

test('sub-agents of a CLI that failed while the provider was limited get their parent one message at the reset', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat(PARENT)
  h.limits.set('claude', { limited: true, resetsAt: T0 + 2 * HOUR, windowId: 'five_hour' })
  // The parent's turn ended long ago; its background agent fails on the limit.
  h.emit(laneEvent(PARENT, T0 - HOUR, 'tool-a', 'running', 'Index the repository'))
  h.emit(laneEvent(PARENT, T0, 'tool-a', 'failed', 'Index the repository'))
  // Then the parent itself is stopped by the same limit: still one message.
  h.hit(PARENT)
  assert.equal(h.resumer.state().notices.length, 1)
  h.limits.delete('claude')
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0]!.message, usageLimitResumeMessage({ stopped: true, subagents: ['Index the repository'] }))
})

test('when the limit stopped only sub-agents of the CLI, the parent is asked to continue them, not its own turn', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat(PARENT)
  h.limits.set('claude', { limited: true, resetsAt: T0 + 2 * HOUR, windowId: 'five_hour' })
  h.emit(laneEvent(PARENT, T0, 'tool-a', 'running', 'Index the repository'))
  h.emit(laneEvent(PARENT, T0, 'tool-a', 'failed', 'Index the repository'))
  h.limits.delete('claude')
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  assert.match(h.sent[0]!.message, /^\[BuildDog\] Your usage limit has reset\.\n\n/)
  assert.doesNotMatch(h.sent[0]!.message, /Continue where you left off/)
  assert.match(h.sent[0]!.message, /- Index the repository/)
})

test('a sub-agent of a CLI that failed while nothing was limited is not taken for one that the limit stopped', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat(PARENT)
  h.emit(laneEvent(PARENT, T0, 'tool-a', 'running', 'Index the repository'))
  h.emit(laneEvent(PARENT, T0, 'tool-a', 'failed', 'Index the repository'))
  assert.equal(h.resumer.state().notices.length, 0)
  await h.advance(3 * HOUR)
  assert.equal(h.sent.length, 0)
})

// ── A restart, a crash, pacing and the tries ─────────────────────────────

function turnEnd(chat: typeof CHAT, at: number, payload: Record<string, unknown> = {}): ConversationEvent {
  return {
    id: `end-${chat.agentId}-${at}`,
    sessionId: `s-${chat.agentId}`,
    ...chat,
    providerId: 'claude-agent',
    modelId: 'default',
    type: payload.reason || payload.failure ? 'turn_failed' : 'turn_completed',
    createdAt: at,
    payload: { turnId: 't', ...payload },
  }
}

const chatN = (n: number) => ({ workspaceId: 'ws-1', agentId: `agent-${n}` })

/** The app is back: its chats are on record before the ledger starts, as they are at a real start. */
async function restarted(storage: UsageLimitResumeStorage, now: number, setup: (h: Harness) => void): Promise<Harness> {
  const h = harness({ storage, now })
  setup(h)
  await h.resumer.start()
  return h
}

test('a restart writes down only the chats that were working, and sends each one on once the app is back', async () => {
  const storage = memoryStorage()
  const before = await started({ storage })
  const working = chatN(1)
  const finished = chatN(2)
  const failed = chatN(3)
  const stoppedByPerson = chatN(4)
  before.addChat(working, { phase: 'running', turnStartedAt: T0 - MINUTE })
  before.addChat(finished, { phase: 'completed' })
  before.addChat(failed, { phase: 'failed' })
  // The person pressed Stop: the turn ended, and the chat reads as done.
  before.addChat(stoppedByPerson, { phase: 'completed' })
  await before.resumer.recordRestart()
  // What the stop itself does is not heard: the turn it interrupts is not the person's stop.
  before.emit(turnEnd(working, T0, { reason: 'interrupted' }))
  await before.resumer.dispose()

  const after = await restarted(storage, T0 + MINUTE, (h) => {
    for (const chat of [working, finished, failed, stoppedByPerson]) h.addChat(chat, { phase: 'idle' })
  })
  await after.advance(MINUTE)
  assert.deepEqual(
    after.sent.map((sent) => sent.chat),
    [working],
  )
  assert.equal(after.sent[0]!.message, RESTART_RESUME_MESSAGE)
  assert.match(RESTART_RESUME_MESSAGE, /check what is already done/)
  // Once sent, its notice is gone.
  assert.deepEqual(after.resumer.state().notices, [])
})

test('a chat that only waits on the person after its turn was not cut off by a restart; one that waits inside its turn was', async () => {
  const before = await started({ storage: memoryStorage() })
  const afterTurn = chatN(1)
  const insideTurn = chatN(2)
  before.addChat(afterTurn, { phase: 'waiting_for_input', status: 'ready' })
  before.addChat(insideTurn, { phase: 'waiting_for_input', status: 'awaiting_approval' })
  await before.resumer.recordRestart()
  assert.deepEqual(
    before.resumer.state().notices.map((notice) => notice.agentId),
    [insideTurn.agentId],
  )
  await before.resumer.dispose()
})

test('a chat that the person stops while its resume runs is not sent on again', async () => {
  const storage = memoryStorage()
  const before = await started({ storage })
  before.addChat(CHAT, { phase: 'running', turnStartedAt: T0 - MINUTE })
  await before.resumer.recordRestart()
  await before.resumer.dispose()

  const after = await restarted(storage, T0 + MINUTE, (h) => {
    h.addChat(CHAT, { phase: 'idle' })
  })
  await after.advance(MINUTE)
  assert.equal(after.sent.length, 1)
  // The person presses Stop on the resumed turn.
  after.emit(turnEnd(CHAT, after.now(), { reason: 'interrupted' }))
  await after.resumer.recordRestart()
  await after.resumer.dispose()

  const again = await restarted(storage, T0 + 10 * MINUTE, (h) => {
    h.addChat(CHAT, { phase: 'idle' })
  })
  await again.advance(10 * MINUTE)
  assert.equal(again.sent.length, 0)
})

test('after a restart, sub-agents are sent on before the chats that wait on them', async () => {
  const storage = memoryStorage()
  const before = await started({ storage })
  const parent = chatN(1)
  const children = [chatN(2), chatN(3)]
  before.addChat(parent, { phase: 'running', turnStartedAt: T0 - MINUTE })
  for (const child of children) {
    before.addChat(child, { phase: 'running', turnStartedAt: T0 - MINUTE })
    before.records.set(`${child.workspaceId}/${child.agentId}`, { settled: false, subagentOf: parent.agentId })
  }
  await before.resumer.recordRestart()
  await before.resumer.dispose()

  const after = await restarted(storage, T0 + MINUTE, (h) => {
    h.addChat(parent, { phase: 'idle' })
    for (const child of children) {
      h.addChat(child, { phase: 'idle' })
      h.records.set(`${child.workspaceId}/${child.agentId}`, { settled: false, subagentOf: parent.agentId })
    }
  })
  await after.advance(MINUTE)
  assert.deepEqual(
    after.sent.map((sent) => sent.chat.agentId),
    [...children.map((child) => child.agentId), parent.agentId],
  )
  // Each sub-agent goes on as a new round, so that its parent hears how it ends.
  assert.deepEqual(
    after.rounds.map((round) => round.chat.agentId),
    children.map((child) => child.agentId),
  )
})

test('a chat whose CLI still ran sub-agents of its own at the restart is told which of them stopped', async () => {
  const storage = memoryStorage()
  const before = await started({ storage })
  before.addChat(PARENT, { phase: 'idle' })
  before.emit(laneEvent(PARENT, T0 - MINUTE, 'tool-a', 'running', 'Watch the build'))
  await before.resumer.recordRestart()
  await before.resumer.dispose()

  const after = await restarted(storage, T0 + MINUTE, (h) => {
    h.addChat(PARENT, { phase: 'idle' })
  })
  await after.advance(MINUTE)
  assert.equal(after.sent.length, 1)
  assert.equal(after.sent[0]!.message, restartResumeMessage({ stopped: false, subagents: ['Watch the build'] }))
})

test('resumes go out a few at a time, with a short gap between', async () => {
  const storage = memoryStorage()
  const before = await started({ storage })
  const chats = [1, 2, 3, 4, 5].map(chatN)
  for (const chat of chats) before.addChat(chat, { phase: 'running', turnStartedAt: T0 - MINUTE })
  await before.resumer.recordRestart()
  await before.resumer.dispose()

  const after = await restarted(storage, T0 + MINUTE, (h) => {
    for (const chat of chats) h.addChat(chat, { phase: 'idle' })
  })
  // The minute that the notice says so, then the first few.
  await after.advance(RESTART_NOTICE_MS)
  assert.equal(after.sent.length, RESUME_BATCH)
  await after.advance(RESUME_GAP_MS - 1)
  assert.equal(after.sent.length, RESUME_BATCH)
  await after.advance(1)
  assert.equal(after.sent.length, chats.length)
})

test('after a crash a chat is sent on once, and not again when the app goes down during that resume', async () => {
  const storage = memoryStorage()
  const first = await started({ storage })
  first.addChat(CHAT, { phase: 'idle' })
  // The start closed the turn that the crash left open in this chat.
  first.resumer.noteInterruptedTurns([CHAT])
  await first.advance(MINUTE)
  assert.equal(first.sent.length, 1)
  assert.equal(first.sent[0]!.message, RESTART_RESUME_MESSAGE)
  await first.resumer.flush()
  // It crashes again while that resume runs: nothing is written on the way down.

  const second = await restarted(storage, T0 + 5 * MINUTE, (h) => {
    h.addChat(CHAT, { phase: 'idle' })
    h.resumer.noteInterruptedTurns([CHAT])
  })
  await second.advance(10 * MINUTE)
  assert.equal(second.sent.length, 0)
  assert.match(second.logs.join('\n'), /not sent again/)
})

test('a resume that the limit stops again waits for the new reset', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit(CHAT, { resetsAt: T0 + 2 * HOUR })
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  // The resumed turn runs into a weekly limit that resets much later.
  h.hit(CHAT, { resetsAt: T0 + 30 * HOUR, windowId: 'seven_day' })
  h.emit(turnEnd(CHAT, h.now(), { reason: 'provider', failure: { kind: 'usage_limit', retryable: true } }))
  assert.equal(notice(h)!.resetsAt, T0 + 30 * HOUR)
  assert.ok(notice(h)!.resumeAt! > T0 + 30 * HOUR)
  await h.advance(20 * HOUR)
  assert.equal(h.sent.length, 1)
  await h.advance(10 * HOUR)
  assert.equal(h.sent.length, 2)
})

test('one stop is resumed at most three times, and then its notice waits for the person', async () => {
  const h = await started()
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  for (let n = 1; n <= MAX_RESUME_ATTEMPTS; n += 1) {
    await h.advance(2 * HOUR + 2 * MINUTE)
    assert.equal(h.sent.length, n)
    // The same limit stops the resumed turn again.
    h.hit()
    h.emit(turnEnd(CHAT, h.now(), { reason: 'provider', failure: { kind: 'usage_limit', retryable: true } }))
  }
  await h.advance(10 * HOUR)
  assert.equal(h.sent.length, MAX_RESUME_ATTEMPTS)
  const waiting = notice(h)!
  assert.equal(waiting.resumeAt, null)
  assert.match(waiting.failure ?? '', /resumed 3 times and hit the usage limit each time/)
  // The person's Retry sends it, and starts the count again.
  h.resumer.update({ kind: 'retry', ...CHAT })
  await h.advance(MINUTE)
  assert.equal(h.sent.length, MAX_RESUME_ATTEMPTS + 1)
})

test('a resume whose turn finished is forgotten, so that a later restart does not send it again', async () => {
  const storage = memoryStorage()
  const h = await started({ storage })
  h.resumer.update({ kind: 'auto', enabled: true })
  h.addChat()
  h.hit()
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  h.emit(turnEnd(CHAT, h.now()))
  await h.resumer.recordRestart()
  await h.resumer.dispose()
  const after = await restarted(storage, h.now() + MINUTE, (h) => {
    h.addChat()
  })
  await after.advance(10 * MINUTE)
  assert.equal(after.sent.length, 0)
})

test('a quit while the CLI is still confirming the person’s Stop does not take the turn or its sub-agents for stopped work', async () => {
  const storage = memoryStorage()
  const before = await started({ storage })
  before.addChat(CHAT, { phase: 'running', turnStartedAt: T0 - MINUTE })
  before.addChat(PARENT, { phase: 'idle' })
  before.emit(laneEvent(PARENT, T0 - MINUTE, 'tool-a', 'running', 'Watch the build'))
  // The person pressed Stop in both chats a moment before the quit.
  before.stops.set(`s-${CHAT.agentId}`, T0)
  before.stops.set(`s-${PARENT.agentId}`, T0)
  await before.resumer.recordRestart()
  await before.resumer.dispose()

  const after = await restarted(storage, T0 + MINUTE, (h) => {
    h.addChat(CHAT, { phase: 'idle' })
    h.addChat(PARENT, { phase: 'idle' })
  })
  await after.advance(10 * MINUTE)
  assert.equal(after.sent.length, 0)
})

test('a turn that started after an earlier Stop is still written down at a restart', async () => {
  const storage = memoryStorage()
  const before = await started({ storage })
  before.addChat(CHAT, { phase: 'running', turnStartedAt: T0 - MINUTE })
  before.stops.set(`s-${CHAT.agentId}`, T0 - HOUR)
  await before.resumer.recordRestart()
  await before.resumer.dispose()

  const after = await restarted(storage, T0 + MINUTE, (h) => {
    h.addChat(CHAT, { phase: 'idle' })
  })
  await after.advance(10 * MINUTE)
  assert.equal(after.sent.length, 1)
})

test('a turn that a crash left open more than two days ago is not sent on', async () => {
  const h = await started()
  h.addChat(CHAT, { phase: 'idle' })
  h.addChat(OTHER, { phase: 'idle' })
  h.resumer.noteInterruptedTurns([
    { ...CHAT, lastEventAt: T0 - 3 * 24 * HOUR },
    { ...OTHER, lastEventAt: T0 - HOUR },
  ])
  await h.advance(10 * MINUTE)
  assert.deepEqual(
    h.sent.map((sent) => sent.chat),
    [OTHER],
  )
})

test('after a crash, a chat whose provider is still limited waits for the reset instead of spending a try', async () => {
  const h = await started()
  h.addChat(CHAT, { phase: 'idle' })
  h.limits.set('claude', { limited: true, resetsAt: T0 + 2 * HOUR, windowId: 'five_hour' })
  h.resumer.noteInterruptedTurns([CHAT])
  await h.advance(10 * MINUTE)
  assert.equal(h.sent.length, 0)
  h.limits.delete('claude')
  await h.advance(2 * HOUR)
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0]!.message, RESTART_RESUME_MESSAGE)
})

test('a sub-agent whose resume is refused fails its round, and Retry resumes it again', async () => {
  const h = await started()
  h.addChat(PARENT)
  h.addChat(CHILD)
  h.records.set(`${CHILD.workspaceId}/${CHILD.agentId}`, { settled: false, subagentOf: PARENT.agentId })
  h.answerSends(() => ({ ok: false, message: 'The chat has no folder on this machine' }))
  h.hit(CHILD)
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  // The round that the resume began is told that the send was refused.
  assert.deepEqual(h.followUps, [{ chat: CHILD, ok: false }])
  const refused = h.resumer.state().notices.find((entry) => entry.agentId === CHILD.agentId)!
  assert.match(refused.failure ?? '', /no folder/)
  // The round that the resume itself began is not the parent's next task.
  h.answerSends(() => ({ ok: true }))
  h.resumer.update({ kind: 'retry', ...CHILD })
  await h.advance(MINUTE)
  assert.equal(h.sent.length, 2)
  assert.equal(h.rounds.length, 2)
  assert.deepEqual(h.followUps.at(-1), { chat: CHILD, ok: true })
})

test('a sub-agent whose next round cannot start is not sent anything', async () => {
  const h = await started()
  h.addChat(PARENT)
  h.addChat(CHILD)
  h.records.set(`${CHILD.workspaceId}/${CHILD.agentId}`, { settled: false, subagentOf: PARENT.agentId })
  h.hit(CHILD)
  // Its record no longer says that it ended: there is no round to resume.
  h.refuseRounds()
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 0)
  assert.equal(h.resumer.state().notices.length, 0)
  assert.match(h.logs.join('\n'), /next round could not start/)
})

test('a resume is sent only once the mark that it is under way is written', async () => {
  let release: () => void = () => undefined
  const writes: string[] = []
  const storage: UsageLimitResumeStorage = {
    read: async () => null,
    write: (body) => {
      writes.push(body)
      // The write that marks the resume as under way waits.
      if (!body.includes('"inFlight"')) return Promise.resolve()
      return new Promise<void>((resolve) => {
        release = resolve
      })
    },
  }
  const h = await started({ storage })
  h.addChat()
  h.hit()
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.ok(writes.some((body) => body.includes('"inFlight"')))
  assert.equal(h.sent.length, 0)
  release()
  await settle()
  await settle()
  assert.equal(h.sent.length, 1)
})

test('a sub-agent of a CLI that failed early in a long turn is not named when the limit stops the turn later', async () => {
  const h = await started()
  h.addChat(PARENT)
  h.emit(userMessage(PARENT, T0 - 2 * HOUR))
  h.emit(laneEvent(PARENT, T0 - 2 * HOUR, 'tool-a', 'running', 'Try the old approach'))
  // It failed for its own reasons an hour and a half before the limit.
  h.emit(laneEvent(PARENT, T0 - 90 * MINUTE, 'tool-a', 'failed', 'Try the old approach'))
  h.emit(laneEvent(PARENT, T0 - 10 * MINUTE, 'tool-b', 'running', 'Run the tests'))
  h.emit(laneEvent(PARENT, T0 - 20_000, 'tool-b', 'failed', 'Run the tests'))
  h.hit(PARENT)
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0]!.message, usageLimitResumeMessage({ stopped: true, subagents: ['Run the tests'] }))
})

test('a CLI sub-agent that the limit stops while a resume runs gets a resume of its own after that turn', async () => {
  const h = await started()
  h.addChat(PARENT)
  h.hit(PARENT)
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 1)
  // The resumed turn starts a sub-agent, which a weekly limit then stops.
  h.limits.set('claude', { limited: true, resetsAt: h.now() + 5 * HOUR, windowId: 'seven_day' })
  h.emit(laneEvent(PARENT, h.now(), 'tool-a', 'running', 'Index the repository'))
  h.emit(laneEvent(PARENT, h.now(), 'tool-a', 'failed', 'Index the repository'))
  h.emit(turnEnd(PARENT, h.now()))
  await h.advance(4 * HOUR)
  assert.equal(h.sent.length, 1)
  h.limits.delete('claude')
  await h.advance(2 * HOUR)
  assert.equal(h.sent.length, 2)
  assert.equal(h.sent[1]!.message, usageLimitResumeMessage({ stopped: false, subagents: ['Index the repository'] }))
})

test('a CLI sub-agent that the limit stops while a restart’s resume waits is not named as stopped by the restart', async () => {
  const h = await started()
  h.addChat(PARENT, { phase: 'idle' })
  h.resumer.noteInterruptedTurns([PARENT])
  h.limits.set('claude', { limited: true, resetsAt: h.now() + 2 * HOUR, windowId: 'five_hour' })
  h.emit(laneEvent(PARENT, h.now(), 'tool-a', 'running', 'Index the repository'))
  h.emit(laneEvent(PARENT, h.now(), 'tool-a', 'failed', 'Index the repository'))
  h.limits.delete('claude')
  await h.advance(10 * MINUTE)
  assert.equal(h.sent.length, 1)
  assert.equal(h.sent[0]!.message, RESTART_RESUME_MESSAGE)
  h.emit(turnEnd(PARENT, h.now()))
  await h.advance(10 * MINUTE)
  assert.equal(h.sent.length, 2)
  assert.equal(h.sent[1]!.message, usageLimitResumeMessage({ stopped: false, subagents: ['Index the repository'] }))
})

test('a sub-agent is not resumed once the person has written to its parent, nor once its parent is gone', async () => {
  const h = await started()
  h.addChat(PARENT)
  h.addChat(CHILD)
  h.records.set(`${CHILD.workspaceId}/${CHILD.agentId}`, { settled: false, subagentOf: PARENT.agentId })
  h.hit(CHILD)
  h.sessions.find((session) => session.agentId === PARENT.agentId)!.lastUserMessageAt = T0 + HOUR
  await h.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(h.sent.length, 0)
  assert.match(h.logs.join('\n'), /written to its parent since/)

  const gone = await started()
  gone.addChat(CHILD)
  gone.records.set(`${CHILD.workspaceId}/${CHILD.agentId}`, { settled: false, subagentOf: PARENT.agentId })
  gone.hit(CHILD)
  await gone.advance(2 * HOUR + 2 * MINUTE)
  assert.equal(gone.sent.length, 0)
  assert.match(gone.logs.join('\n'), /parent was deleted/)
})

test('turning the setting off takes back the resumes after a limit that are only scheduled', async () => {
  const h = await started()
  h.addChat(CHAT)
  h.addChat(OTHER, { phase: 'idle' })
  h.hit(CHAT)
  // A restart's resume does not follow the setting.
  h.resumer.noteInterruptedTurns([OTHER])
  assert.notEqual(notice(h)!.resumeAt, null)
  h.resumer.update({ kind: 'auto', enabled: false })
  assert.equal(notice(h)!.resumeAt, null)
  await h.advance(3 * HOUR)
  assert.deepEqual(
    h.sent.map((sent) => sent.chat),
    [OTHER],
  )
})

test('after a restart the chat says so for a minute, with Cancel, before it is sent on', async () => {
  const storage = memoryStorage()
  const before = await started({ storage })
  before.addChat(CHAT, { phase: 'running', turnStartedAt: T0 - MINUTE })
  before.addChat(OTHER, { phase: 'running', turnStartedAt: T0 - MINUTE })
  await before.resumer.recordRestart()
  await before.resumer.dispose()

  const after = await restarted(storage, T0 + HOUR, (h) => {
    h.addChat(CHAT, { phase: 'idle' })
    h.addChat(OTHER, { phase: 'idle' })
  })
  const shown = notice(after)!
  assert.equal(shown.reason, 'restart')
  assert.equal(shown.provider, null)
  assert.equal(shown.resumeAt, T0 + HOUR + RESTART_NOTICE_MS)
  await after.advance(RESTART_NOTICE_MS - 1)
  assert.equal(after.sent.length, 0)
  // The person cancels one: it goes, notice and all.
  after.resumer.update({ kind: 'cancel', ...CHAT })
  assert.equal(notice(after), null)
  await after.advance(10 * MINUTE)
  assert.deepEqual(
    after.sent.map((sent) => sent.chat),
    [OTHER],
  )
})

test('a chat says that its resume after a restart is due until the chat has taken it', async () => {
  const h = await started()
  h.addChat(CHAT, { phase: 'idle' })
  h.addChat(OTHER, { phase: 'idle' })
  assert.equal(h.resumer.restartResumeDue(CHAT), false)
  h.resumer.noteInterruptedTurns([CHAT, OTHER])
  assert.equal(h.resumer.restartResumeDue(CHAT), true)
  // Cancelled, it holds nothing back.
  h.resumer.update({ kind: 'cancel', ...OTHER })
  assert.equal(h.resumer.restartResumeDue(OTHER), false)
  const during: boolean[] = []
  h.answerSends(() => {
    during.push(h.resumer.restartResumeDue(CHAT))
    return { ok: true }
  })
  await h.advance(RESTART_NOTICE_MS)
  assert.deepEqual(during, [true], 'still due while it is handed over')
  assert.equal(h.resumer.restartResumeDue(CHAT), false, 'its turn holds the chat from here')
})

test('a refused resume after a restart stays on the chat, and its Retry is a new command', async () => {
  const h = await started()
  h.addChat(CHAT, { phase: 'idle' })
  h.answerSends(() => ({ ok: false, message: 'The chat has no folder on this machine' }))
  h.resumer.noteInterruptedTurns([CHAT])
  await h.advance(RESTART_NOTICE_MS)
  assert.equal(h.sent.length, 1)
  const refused = notice(h)!
  assert.equal(refused.reason, 'restart')
  assert.match(refused.failure ?? '', /no folder/)
  h.answerSends(() => ({ ok: true }))
  h.resumer.update({ kind: 'retry', ...CHAT })
  await h.advance(MINUTE)
  assert.equal(h.sent.length, 2)
  assert.notEqual(h.sent[1]!.commandId, h.sent[0]!.commandId)
})
