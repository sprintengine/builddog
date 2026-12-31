import { mkdtemp, mkdir, readFile, writeFile, rm, symlink } from 'node:fs/promises'
import { workspaceStorePath } from './workspace-store'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { ConversationIndex, conversationIndexTranscriptPath, firstMessageTitle } from './conversation-index'
import type { ConversationEvent } from '../shared/conversation-runtime'
import { writeProjectThreadTask } from '../shared/project-thread'
import { testChatDatabase } from '../../tests/studio-database'
import { seedChatLog } from '../../tests/chat-log-seed'
import { chatLogKey, createChatLogs } from '../server/db/chat-logs'
import type { StudioDatabase, StudioTransaction } from '../server/db/database'
import type { SqlParams } from '../server/db/sqlite'

/** Events appended to a log after its import, as the runtime's log appends them. */
async function appendEvents(key: { workspaceRoot: string }, path: string, events: ConversationEvent[]): Promise<void> {
  await createChatLogs({ database: testChatDatabase() }).append(
    path,
    key.workspaceRoot,
    events.map((item) => ({
      seq: item.seq!,
      firstSeq: item.seq!,
      type: item.type,
      turnId: typeof item.payload?.turnId === 'string' ? item.payload.turnId : null,
      body: JSON.stringify(item),
    })),
    [],
  )
}

/** An index over the test's database, as the runtime makes it. */
function makeIndex(hooks: ConstructorParameters<typeof ConversationIndex>[2] = {}) {
  const database = testChatDatabase()
  return new ConversationIndex(database, createChatLogs({ database }), hooks)
}

async function fixture(
  run: (key: { workspaceRoot: string; workspaceId: string; agentId: string }, path: string) => Promise<void>,
) {
  const root = await mkdtemp(join(tmpdir(), 'conversation-index-'))
  const key = { workspaceRoot: root, workspaceId: 'workspace', agentId: 'agent' }
  const path = conversationIndexTranscriptPath(key)
  await mkdir(workspaceStorePath(root, 'conversations', 'workspace'), { recursive: true })
  try {
    await run(key, path)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
}
function event(
  seq: number,
  type: ConversationEvent['type'],
  payload: Record<string, unknown>,
  agentId = 'agent',
): ConversationEvent {
  return {
    id: `event-${seq}`,
    seq,
    sessionId: 'session',
    workspaceId: 'workspace',
    agentId,
    providerId: 'provider',
    modelId: 'model',
    createdAt: seq * 1000,
    type,
    payload,
  }
}
const lines = (events: ConversationEvent[]) => `${events.map((value) => JSON.stringify(value)).join('\n')}\n`

test('conversation cost includes old turns and deduplicates completion records', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'turn_completed', { turnId: 'first', costUsd: 0.25 }),
        event(2, 'turn_completed', { turnId: 'second', costUsd: 0.5 }),
        event(3, 'turn_completed', { turnId: 'first', costUsd: 0.25 }),
        event(4, 'turn_completed', { turnId: 'third', costUsd: -1 }),
      ]),
    )
    expect((await makeIndex().list(key))[0]?.totalCostUsd).toBe(0.75)
    expect((await makeIndex().list(key))[0]?.totalCostUsd).toBe(0.75)
  }))

test('user rename survives rebuild and always wins over a generated title', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', { text: 'Initial title' }),
        event(2, 'session_updated', { conversationTitle: 'My title', titleSource: 'user' }),
        event(3, 'session_updated', { conversationTitle: 'Generated later', titleSource: 'generated' }),
      ]),
    )
    expect((await makeIndex().list(key))[0]).toMatchObject({ title: 'My title', titleSource: 'user' })
    expect(firstMessageTitle('  one\n two  ')).toBe('one two')
    expect(firstMessageTitle('x'.repeat(100))).toHaveLength(60)
  }))

test('search joins split assistant deltas and returns a jumpable user-turn sequence', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', { turnId: 'turn', text: 'Question' }),
        event(2, 'content_delta', { turnId: 'turn', text: 'The alpha ' }),
        event(3, 'content_delta', { turnId: 'turn', text: 'beta answer.' }),
      ]),
    )
    const batches: unknown[] = []
    expect(
      await makeIndex().search({ ...key, query: 'ALPHA BETA' }, { onBatch: (batch) => batches.push(batch) }),
    ).toEqual([{ agentId: 'agent', seq: 1, turnId: 'turn', snippet: 'The alpha beta answer.', from: 'agent' }])
    expect(batches).toHaveLength(1)
  }))

test('a reply going on across listings is searched whole, from the deltas the fold reads: no turn reads the log again', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', { turnId: 'turn', text: 'Question' }),
        event(2, 'content_delta', { turnId: 'turn', text: 'The alpha ' }),
      ]),
    )
    const database = testChatDatabase()
    // What the index itself asks of the database (the log's pages come through its history).
    const asked: string[] = []
    const spy = (target: Pick<StudioTransaction, 'all' | 'get' | 'run'>) => ({
      all: (sql: string, params?: SqlParams) => (asked.push(sql), target.all(sql, params)),
      get: (sql: string, params?: SqlParams) => (asked.push(sql), target.get(sql, params)),
      run: (sql: string, params?: SqlParams) => (asked.push(sql), target.run(sql, params)),
    })
    const watched = {
      ...database,
      ...spy(database),
      transaction: (work: (tx: StudioTransaction) => Promise<unknown>) =>
        database.transaction((tx) => work(spy(tx) as StudioTransaction)),
    } as StudioDatabase
    const index = new ConversationIndex(watched, createChatLogs({ database }))
    expect(await index.search({ ...key, query: 'alpha' })).toHaveLength(1)
    await appendEvents(key, path, [event(3, 'content_delta', { turnId: 'turn', text: 'beta answer.' })])
    expect(await index.search({ ...key, query: 'alpha beta' })).toEqual([
      { agentId: 'agent', seq: 1, turnId: 'turn', snippet: 'The alpha beta answer.', from: 'agent' },
    ])
    expect(asked.filter((sql) => sql.includes('chat_events'))).toEqual([])
  }))

test('a log deleted while its row is folded gets no row back', async () =>
  fixture(async (key, path) => {
    await seedChatLog(path, key.workspaceRoot, lines([event(1, 'user_message', { turnId: 'turn', text: 'Question' })]))
    const database = testChatDatabase()
    const logs = createChatLogs({ database })
    const index = new ConversationIndex(database, {
      ...logs,
      // The fork or import this log was is given up while the listing reads it.
      oldest: async (...args) => {
        const rows = await logs.oldest(...args)
        await logs.remove(path, key.workspaceRoot)
        return rows
      },
    })
    expect(await index.list(key)).toEqual([])
    for (const table of ['chat_threads', 'chat_search_docs'])
      expect(await database.all(`SELECT 1 FROM ${table} WHERE log_key = ?`, [chatLogKey(path)])).toEqual([])
  }))

test('search caps hits, emits bounded batches and honours cancellation', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines(
        Array.from({ length: 500 }, (_, index) =>
          event(index + 1, 'user_message', { turnId: `turn-${index}`, text: 'match' }),
        ),
      ),
    )
    const index = makeIndex(),
      batches: number[] = []
    expect(
      await index.search({ ...key, query: 'match' }, { onBatch: (batch) => batches.push(batch.length) }),
    ).toHaveLength(200)
    expect(batches).toEqual(Array.from({ length: 10 }, () => 20))
    const controller = new AbortController()
    controller.abort()
    await expect(index.search({ ...key, query: 'match' }, { signal: controller.signal })).rejects.toMatchObject({
      name: 'AbortError',
    })
  }))

test('a query too short for the index reads the chat a page at a time, and stops once it has its hits', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines(
        Array.from({ length: 1000 }, (_, index) =>
          event(index + 1, 'user_message', { turnId: `turn-${index}`, text: 'Mañana' }),
        ),
      ),
    )
    const database = testChatDatabase()
    let bodies = 0
    const all = async (sql: string, params?: SqlParams) => {
      const rows = await database.all(sql, params)
      if (/\bbody\b/u.test(sql) && sql.includes('chat_search_docs')) bodies += rows.length
      return rows
    }
    const watched = new Proxy(database, {
      get: (target, name) => {
        if (name === 'all') return all
        const value: unknown = Reflect.get(target, name)
        return typeof value === 'function' ? value.bind(target) : value
      },
    })
    const index = new ConversationIndex(watched, createChatLogs({ database }))
    await index.list(key)
    // Folded as people read it, not as SQLite's ASCII lower() does.
    expect(await index.search({ ...key, query: 'ÑA' })).toHaveLength(200)
    expect(bodies).toBeLessThanOrEqual(256)
  }))

test('delete closes the log and removes only its rows', async () =>
  fixture(async (key, path) => {
    await seedChatLog(path, key.workspaceRoot, lines([event(1, 'user_message', { text: 'One' })]))
    const other = conversationIndexTranscriptPath({ ...key, agentId: 'other' })
    await seedChatLog(other, key.workspaceRoot, lines([event(1, 'user_message', { text: 'Other' }, 'other')]))
    const closed: string[] = [],
      index = makeIndex({
        close: async (value) => {
          closed.push(value)
        },
      })
    await index.list(key)
    await index.delete(key)
    expect(closed).toEqual([path])
    expect(await index.list(key)).toMatchObject([{ agentId: 'other' }])
    expect(await index.search({ ...key, query: 'one' })).toEqual([])
  }))

test('cancellation during a streamed batch stops without leaking a stream error', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines(
        Array.from({ length: 1000 }, (_, index) =>
          event(index + 1, 'user_message', { turnId: `turn-${index}`, text: `match ${'padding '.repeat(200)}` }),
        ),
      ),
    )
    const controller = new AbortController()
    await expect(
      makeIndex().search(
        { ...key, query: 'match' },
        {
          signal: controller.signal,
          onBatch: () => controller.abort(),
        },
      ),
    ).rejects.toMatchObject({ name: 'AbortError' })
  }))

test('a symlink transcript is neither searched nor deleted through', async () =>
  fixture(async (key, path) => {
    const outside = join(key.workspaceRoot, 'private.jsonl')
    await writeFile(outside, lines([event(1, 'user_message', { text: 'private match' })]))
    await symlink(outside, path)
    const index = makeIndex()
    expect(await index.search({ ...key, query: 'private' })).toEqual([])
    // Deleting the chat deletes its rows; the file the link names is never touched, nor ever read again.
    await index.delete(key)
    expect(await readFile(outside, 'utf8')).toContain('private match')
    expect(await index.list(key)).toEqual([])
  }))

test('coalesced delta sequence ranges survive index rebuild', async () =>
  fixture(async (key, path) => {
    const merged = {
      ...event(2, 'content_delta', { turnId: 'turn', text: 'ab' }),
      parts: [
        ['first', 2000, 1, 2],
        ['second', 3000, 1, 3],
      ],
    }
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', { turnId: 'turn', text: 'Question' }),
        merged,
        event(4, 'turn_completed', { turnId: 'turn' }),
      ]),
    )
    expect((await makeIndex().list(key))[0]?.lastSeq).toBe(4)
  }))

test('costs and turns are counted once across an append', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', { turnId: 'first', text: 'Question' }),
        event(2, 'turn_completed', { turnId: 'first', costUsd: 0.25 }),
      ]),
    )
    const index = makeIndex()
    expect((await index.list(key))[0]).toMatchObject({ turnCount: 1, totalCostUsd: 0.25 })
    await appendEvents(key, path, [
      event(3, 'turn_completed', { turnId: 'first', costUsd: 0.25 }),
      event(4, 'user_message', { turnId: 'second', text: 'Another' }),
      event(5, 'turn_completed', { turnId: 'second', costUsd: 0.5 }),
    ])
    expect((await index.list(key))[0]).toMatchObject({ turnCount: 2, totalCostUsd: 0.75, lastSeq: 5 })
  }))

test('a row says when its agent last finished a turn, a steered end aside, and keeps it across an append', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', { turnId: 'one', text: 'Question' }),
        event(2, 'turn_completed', { turnId: 'one' }),
        event(3, 'user_message', { turnId: 'two', text: 'More' }),
        // A message steered into a running turn ends nothing: the work goes on.
        event(4, 'turn_completed', { turnId: 'two', steered: true }),
        event(5, 'session_updated', { conversationTitle: 'Renamed', titleSource: 'user' }),
      ]),
    )
    const index = makeIndex()
    const [first] = await index.list(key)
    expect(first?.lastTurnEndedAt).toBe(2000)
    // A rename moves `updatedAt`, never the turn end.
    expect(first?.updatedAt).toBe(5000)
    await appendEvents(key, path, [event(6, 'turn_failed', { turnId: 'two' })])
    expect((await index.list(key))[0]?.lastTurnEndedAt).toBe(6000)
  }))

test('a chat keeps the opening of its last reply, cleared when the person writes again', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', { turnId: 'one', text: 'Question' }),
        event(2, 'content_delta', { turnId: 'one', text: 'The answer ' }),
        event(3, 'content_delta', { turnId: 'one', text: 'is here.' }),
        event(4, 'turn_completed', { turnId: 'one' }),
      ]),
    )
    const index = makeIndex()
    expect((await index.list(key))[0]?.lastAssistantText).toBe('The answer is here.')
    await appendEvents(key, path, [event(5, 'user_message', { turnId: 'two', text: 'And then?' })])
    expect((await index.list(key))[0]?.lastAssistantText).toBe('')
    // The opening only, as the runtime's session keeps it.
    await appendEvents(key, path, [event(6, 'content_delta', { turnId: 'two', text: 'x'.repeat(300) })])
    expect((await index.list(key))[0]?.lastAssistantText).toHaveLength(240)
  }))

test('a chat whose agent never finished a turn names no turn end', async () =>
  fixture(async (key, path) => {
    await seedChatLog(path, key.workspaceRoot, lines([event(1, 'user_message', { turnId: 'one', text: 'Question' })]))
    expect('lastTurnEndedAt' in (await makeIndex().list(key))[0]!).toBe(false)
  }))

test('search says who wrote each match, and reads past tool output it never parses', async () =>
  fixture(async (key, path) => {
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', { turnId: 'one', text: 'Is the wave model wired up?' }),
        event(2, 'tool_output', { turnId: 'one', text: 'wave '.repeat(50) }),
        event(3, 'content_delta', { turnId: 'one', text: 'The wave model is wired up.' }),
        event(4, 'user_message', { turnId: 'two', text: 'Wave check', origin: { kind: 'studio' } }),
      ]),
    )
    const hits = await makeIndex().search({ ...key, query: 'wave' })
    expect(hits.map((hit) => [hit.seq, hit.from])).toEqual([
      [1, 'person'],
      [1, 'agent'],
      [4, 'studio'],
    ])
  }))

test('search finds every word in any order, short ones and accents included, and shows each', async () =>
  fixture(async (key, path) => {
    const said = async (query: string) => (await makeIndex().search({ ...key, query })).map((hit) => hit.seq)
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', {
          turnId: 'one',
          text: `Fix it on the login page. ${'More. '.repeat(100)}The Café too.`,
        }),
        event(2, 'user_message', { turnId: 'two', text: 'The login works, I don’t know why' }),
        event(3, 'user_message', { turnId: 'three', text: 'A login\nfix' }),
      ]),
    )
    expect(await said('login fix')).toEqual([1, 3])
    expect(await said('"login fix"')).toEqual([3])
    expect(await said('it login')).toEqual([1])
    expect(await said('dont')).toEqual([2])
    expect(await said("don't login")).toEqual([2])
    expect(await said('login "')).toEqual([1, 2, 3])
    const newest = await makeIndex().search({ ...key, query: 'login fix' }, { newestFirst: true })
    expect(newest.map((hit) => hit.seq)).toEqual([3, 1])
    const [hit] = await makeIndex().search({ ...key, query: 'cafe login' })
    expect(hit?.snippet).toMatch(/^Fix it on the login page\..* … .*Café too\.$/u)
    // The index keeps up with a message that changes and one that goes.
    await makeIndex().delete(key)
    expect(await said('dont')).toEqual([])
    await expect(
      testChatDatabase().run("INSERT INTO chat_search (chat_search, rank) VALUES ('integrity-check', 1)"),
    ).resolves.toBeDefined()
  }))

test('search finds words whose letters carry marks, in Russian, Ukrainian and Greek', async () =>
  fixture(async (key, path) => {
    const messages = ['Это мой чай, пойдём ещё раз', 'Їжак і ґанок, йод', 'Καλημέρα, ο κόσμος ΟΔΟΣ']
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines(messages.map((text, index) => event(index + 1, 'user_message', { turnId: `t${index}`, text }))),
    )
    const said = async (query: string) => (await makeIndex().search({ ...key, query })).map((hit) => hit.seq)
    for (const word of ['мой', 'МОЙ', 'чай', 'ещё', 'еще', 'пойдём']) expect(await said(word), word).toEqual([1])
    for (const word of ['їжак', 'Їжак', 'ґанок', 'йод']) expect(await said(word), word).toEqual([2])
    for (const word of ['καλημέρα', 'καλημερα', 'κόσμος', 'κοσμοσ', 'οδός']) expect(await said(word), word).toEqual([3])
  }))

test('a reply that grows is found by its new words and its old ones', async () =>
  fixture(async (key, path) => {
    const said = async (query: string) => (await makeIndex().search({ ...key, query })).map((hit) => hit.snippet)
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', { turnId: 'one', text: 'Go' }),
        event(2, 'content_delta', { turnId: 'one', text: 'First half' }),
      ]),
    )
    expect(await said('first')).toEqual(['First half'])
    await appendEvents(key, path, [event(3, 'content_delta', { turnId: 'one', text: ' and second' })])
    expect(await said('second first')).toEqual(['First half and second'])
  }))

test('a project thread is found by what the person said and by its task, never by what BuildDog wrote around them', async () =>
  fixture(async (key, path) => {
    const first = writeProjectThreadTask({
      project: 'Storefront',
      asked: ['Pick a payment provider'],
      repository: '/Users/dev/acme/shop',
      buildsOn: [],
      part: 'You work in a worktree of your own.',
      task: 'Compare Stripe and Adyen',
    })
    await seedChatLog(path, key.workspaceRoot, lines([event(1, 'user_message', { turnId: 't1', text: first })]))
    const index = makeIndex()
    const [found] = await index.search({ ...key, query: 'payment' })
    expect(found?.snippet.replace(/\s+/gu, ' ')).toBe('Pick a payment provider Compare Stripe and Adyen')
    expect(await index.search({ ...key, query: 'adyen' })).toHaveLength(1)
    expect(await index.search({ ...key, query: 'worktree' })).toEqual([])
    expect(await index.search({ ...key, query: 'person-said' })).toEqual([])
    const [thread] = await index.list(key)
    expect(thread?.firstUserText).toBe('Pick a payment provider\n\nCompare Stripe and Adyen')
  }))

test('an attempt at a reply that was taken back is not what the chat list shows of the chat', async () =>
  fixture(async (key, path) => {
    const lost = 'An attempt that died part way. '.repeat(20)
    await seedChatLog(
      path,
      key.workspaceRoot,
      lines([
        event(1, 'user_message', { text: 'Go on' }),
        event(2, 'content_delta', { turnId: 't', text: lost }),
        event(3, 'content_delta', { turnId: 't', text: 'The answer.', withdraws: lost }),
      ]),
    )
    expect((await makeIndex().list(key))[0]?.lastAssistantText).toBe('The answer.')
  }))
