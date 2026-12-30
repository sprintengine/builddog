import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test, vi } from 'vitest'

import type { StudioArtifact } from '../../../packages/studio-protocol/src/public'
import { testDatabaseAt } from '../../../tests/studio-database'
import type { McpConnectionContext } from '../../shared/modules/mcp-tools'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import { createSecretMask } from '../agent-secrets/secret-mask'
import { withArtifactsOf } from './artifact-links'
import { createArtifactTools } from './artifact-tools'
import { createArtifacts, MAX_ARTIFACT_VERSIONS, parseMovedArtifacts } from './artifacts'

// What a chat's agent saves under a name: its versions, its edits, what is
// refused, who hears of it, and that it goes with its chat.

const CHAT = { workspaceId: 'ws-1', agentId: 'agent-1' }
const AGENT: McpConnectionContext = { metadata: { kind: 'studio-agent', ...CHAT } }
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
  'base64',
)

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'artifacts-'))
  let clock = 1000
  const mask = createSecretMask()
  const artifacts = createArtifacts({ database: testDatabaseAt(dir), now: () => (clock += 1), mask })
  const tools = new Map(
    createArtifactTools({
      artifacts,
      folderOf: () => dir,
      agentsOver: () => ['lead'],
      environmentId: () => 'env-1',
    }).map((tool) => [tool.name, tool]),
  )
  const call = async (name: string, args: Record<string, unknown>, context = AGENT) => {
    const result = await tools.get(name)!.handler(args, context)
    return result.structuredContent as Record<string, unknown>
  }
  return { dir, artifacts, mask, call }
}

const page = { artifactId: 'checkout', title: 'Checkout', format: 'page', content: '<button>Pay</button>' }

test('an agent saves an artifact, and saves it again as the next version', async () => {
  const { artifacts, call } = fixture()
  const first = await call('artifact.save', page)
  assert.equal(first.version, 1)
  assert.equal(first.link, 'builddog://artifact/env-1/ws-1/agent-1/checkout?under=lead')
  const second = await call('artifact.save', {
    artifactId: 'checkout',
    edits: [{ find: 'Pay', replace: 'Pay now' }],
    note: 'Clearer button',
  })
  assert.equal(second.version, 2)
  assert.equal(second.title, 'Checkout')
  assert.deepEqual(await artifacts.list(CHAT), [
    {
      id: 'checkout',
      title: 'Checkout',
      format: 'page',
      versions: [
        { version: 2, at: 1002, note: 'Clearer button' },
        { version: 1, at: 1001 },
      ],
    },
  ])
  assert.equal((await call('artifact.read', { artifactId: 'checkout' })).content, '<button>Pay now</button>')
  assert.equal((await call('artifact.read', { artifactId: 'checkout', version: 1 })).content, page.content)
})

test('the same content again makes no version, and two saves at once make two', async () => {
  const { artifacts, call } = fixture()
  await call('artifact.save', page)
  assert.equal((await call('artifact.save', page)).version, 1)
  const both = await Promise.all(
    ['a', 'b'].map((content) => artifacts.save(CHAT, { id: 'checkout', content: `<p>${content}</p>` })),
  )
  assert.deepEqual(
    both.map((each) => each.ok && each.version),
    [2, 3],
  )
})

test('a save that cannot be made says why and changes nothing', async () => {
  const { artifacts, call } = fixture()
  const refused = async (args: Record<string, unknown>) => {
    const answer = await call('artifact.save', args)
    assert.equal(answer.ok, false, JSON.stringify(args))
  }
  await refused({ artifactId: 'new', content: 'no title' })
  await refused({ ...page, artifactId: '../x' })
  await refused({ ...page, format: 'pdf' })
  await refused({ ...page, edits: [{ find: 'a', replace: 'b' }] })
  await refused({ ...page, content: 'x'.repeat(300 * 1024) })
  await refused({ ...page, content: '  ' })
  await call('artifact.save', page)
  await refused({ artifactId: 'checkout', edits: [{ find: 'gone', replace: 'b' }] })
  // More than one place it could mean.
  await refused({ artifactId: 'checkout', edits: [{ find: 'button', replace: 'b' }] })
  await refused({ artifactId: 'checkout', format: 'document', content: '# Plan' })
  assert.equal((await artifacts.list(CHAT))[0]!.versions.length, 1)
})

test('a picture is saved from its file, and no other file is read', async () => {
  const { dir, artifacts, call } = fixture()
  writeFileSync(join(dir, 'after.png'), PNG)
  writeFileSync(join(dir, 'secret.png'), 'a private key')
  const saved = await call('artifact.save', { artifactId: 'shot', title: 'After', path: 'after.png' })
  assert.equal(saved.version, 1)
  const read = await artifacts.read(CHAT, 'shot')
  assert.ok(read.ok)
  assert.deepEqual(read.read, { version: 1, content: PNG.toString('base64'), mediaType: 'image/png' })
  assert.equal((await call('artifact.read', { artifactId: 'shot' })).content, undefined)
  assert.equal((await call('artifact.save', { artifactId: 'x', title: 'X', path: 'secret.png' })).ok, false)
  assert.equal(
    (await call('artifact.save', { artifactId: 'x', title: 'X', format: 'document', path: 'secret.png' })).ok,
    false,
  )
})

test('an artifact is its own chat’s, and only an agent saves one', async () => {
  const { call } = fixture()
  await call('artifact.save', page)
  const other: McpConnectionContext = { metadata: { kind: 'studio-agent', workspaceId: 'ws-2', agentId: 'agent-1' } }
  assert.equal((await call('artifact.read', { artifactId: 'checkout' }, other)).ok, false)
  assert.deepEqual((await call('artifact.list', {}, other)).artifacts, [])
  assert.equal((await call('artifact.save', page, { metadata: {} } as McpConnectionContext)).ok, false)
})

test('only the newest versions are kept', async () => {
  const { artifacts } = fixture()
  for (let index = 0; index <= MAX_ARTIFACT_VERSIONS; index++)
    await artifacts.save(CHAT, { id: 'a', title: 'A', format: 'document', content: `v${index}` })
  const [listed] = await artifacts.list(CHAT)
  assert.equal(listed!.versions.length, MAX_ARTIFACT_VERSIONS)
  assert.equal(listed!.versions.at(-1)!.version, 2)
})

test('a follower hears the list at once and on each change, until it stops', async () => {
  const { artifacts, call } = fixture()
  const heard: StudioArtifact[][] = []
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20))
  const stop = artifacts.follow(CHAT, (list) => heard.push(list))
  await settle()
  await call('artifact.save', page)
  await settle()
  assert.deepEqual(
    heard.map((list) => list.length),
    [0, 1],
  )
  stop()
  await call('artifact.save', { ...page, content: '<p>2</p>' })
  await settle()
  assert.equal(heard.length, 2)
})

test('a list never holds an artifact without a version, and an answer that a later one overtook is not told', async () => {
  const database = testDatabaseAt(mkdtempSync(join(tmpdir(), 'artifacts-')))
  // The first answer comes last, as from the slower of two readers.
  const late: Array<() => void> = []
  let reads = 0
  const slow = {
    ...database,
    batch: database.batch.bind(database),
    get: database.get.bind(database),
    all: async (sql: string, params: never) => {
      const rows = await database.all(sql, params)
      if (++reads === 1) await new Promise<void>((resolve) => late.push(resolve))
      return rows
    },
  } as unknown as typeof database
  const artifacts = createArtifacts({ database: slow })
  const heard: number[][] = []
  artifacts.follow(CHAT, (list) => heard.push(list.map((artifact) => artifact.versions.length)))
  await artifacts.save(CHAT, { id: 'a', title: 'A', format: 'document', content: 'a' })
  await vi.waitFor(() => assert.deepEqual(heard, [[1]]))
  late[0]!()
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(heard, [[1]])
  assert.equal(reads, 2, 'one read for each list')
})

test('words are not saved as a picture’s next version', async () => {
  const { dir, artifacts, call } = fixture()
  writeFileSync(join(dir, 'after.png'), PNG)
  await call('artifact.save', { artifactId: 'shot', title: 'After', path: 'after.png' })
  assert.equal((await call('artifact.save', { artifactId: 'shot', content: 'a page' })).ok, false)
  assert.equal((await artifacts.list(CHAT))[0]!.versions.length, 1)
})

test('older versions go when a chat’s weigh too much, and each artifact keeps its newest', async () => {
  const artifacts = createArtifacts({
    database: testDatabaseAt(mkdtempSync(join(tmpdir(), 'artifacts-'))),
    maxOlderBytes: 25,
  })
  for (const id of ['a', 'b'])
    for (const mark of ['1', '2', '3'])
      await artifacts.save(CHAT, { id, title: id, format: 'document', content: mark.repeat(10) })
  const kept = (await artifacts.list(CHAT)).map(({ id, versions }) => [id, versions.map((each) => each.version)])
  assert.deepEqual(Object.fromEntries(kept), { b: [3, 2, 1], a: [3] })
})

test('a fork has what its chat had saved by then, and each goes on alone', async () => {
  const { artifacts, call } = fixture()
  await call('artifact.save', page)
  await call('artifact.save', { ...page, content: '<p>2</p>' })
  await call('artifact.save', { artifactId: 'later', title: 'Later', format: 'document', content: 'later' })
  const fork = { ...CHAT, agentId: 'fork' }
  await artifacts.fork(CHAT, fork, 1001)
  assert.deepEqual(
    (await artifacts.list(fork)).map(({ id, versions }) => [id, versions.map((each) => each.version)]),
    [['checkout', [1]]],
  )
  const saved = await artifacts.save(fork, { id: 'checkout', content: '<p>fork</p>' })
  assert.ok(saved.ok && saved.version === 2)
  const original = await artifacts.read(CHAT, 'checkout')
  assert.ok(original.ok && original.read.content === '<p>2</p>')
})

test('a moved chat’s artifacts are packed newest first, and only what a save could have made is kept', async () => {
  const { dir, artifacts, call } = fixture()
  writeFileSync(join(dir, 'after.png'), PNG)
  await call('artifact.save', page)
  await call('artifact.save', { ...page, content: '<p>2</p>', note: 'Two' })
  await call('artifact.save', { artifactId: 'shot', title: 'After', path: 'after.png' })
  const packed = parseMovedArtifacts(JSON.parse(JSON.stringify((await artifacts.pack(CHAT)).packed)))
  const there = { workspaceId: 'ws-9', agentId: 'agent-9' }
  await artifacts.unpack(there, packed)
  assert.deepEqual(await artifacts.list(there), await artifacts.list(CHAT))
  assert.deepEqual(await artifacts.read(there, 'shot'), await artifacts.read(CHAT, 'shot'))
  const newestOnly = await artifacts.pack(CHAT, '<p>2</p>'.length + PNG.toString('base64').length)
  assert.deepEqual(
    newestOnly.packed.map(({ id, version }) => [id, version]),
    [
      ['checkout', 2],
      ['shot', 1],
    ],
  )
  assert.deepEqual(newestOnly.missing, [])
  const oneOnly = await artifacts.pack(CHAT, PNG.toString('base64').length)
  assert.deepEqual([oneOnly.packed.map(({ id }) => id), oneOnly.missing], [['shot'], ['Checkout']])
  const [good] = packed
  for (const bad of [{ id: '../x' }, { format: 'pdf' }, { version: 0 }, { content: 1 }, { mediaType: 'image/png' }])
    assert.deepEqual(parseMovedArtifacts([{ ...good, ...bad }]), [], JSON.stringify(bad))
  assert.deepEqual(parseMovedArtifacts(undefined), [])
})

test('links to a chat’s own artifacts name the chat that has them now, and no other link changes', () => {
  const link = (environment: string, agent: string) => `builddog://artifact/${environment}/ws-1/${agent}/checkout`
  const text = [link('env-1', 'agent-1'), link('env-2', 'agent-1'), link('env-1', 'agent-10')].join(' ')
  const events = [{ id: 'e', payload: { text } }, { id: 'f' }] as unknown as ConversationEvent[]
  const from = { environmentId: 'env-1', ...CHAT }
  const [moved, bare] = withArtifactsOf(events, from, { environmentId: 'env-9', workspaceId: 'w', agentId: 'a' })
  assert.equal(
    (moved!.payload as { text: string }).text,
    `builddog://artifact/env-9/w/a/checkout ${link('env-2', 'agent-1')} ${link('env-1', 'agent-10')}`,
  )
  assert.equal(bare, events[1])
})

test('each deleted chat is swept, when the list of deleted chats stays as long too', async () => {
  const { artifacts } = fixture()
  const chats = ['ws-1', 'ws-2'].map((workspaceId) => ({ workspaceId, agentId: 'a' }))
  for (const chat of chats) await artifacts.save(chat, { id: 'b', title: 'B', format: 'document', content: 'b' })
  let deleted = [{ id: 'ws-1', revision: 4 }]
  const changed = artifacts.sweeper(() => deleted)
  changed()
  await vi.waitFor(async () => assert.deepEqual(await artifacts.list(chats[0]!), []))
  assert.equal((await artifacts.list(chats[1]!)).length, 1)
  // The oldest is forgotten as the next is added.
  deleted = [{ id: 'ws-2', revision: 7 }]
  changed()
  await vi.waitFor(async () => assert.deepEqual(await artifacts.list(chats[1]!), []))
})

test('a deleted chat’s artifacts are deleted with it', async () => {
  const { artifacts, call } = fixture()
  await call('artifact.save', page)
  await artifacts.save({ workspaceId: 'ws-2', agentId: 'a' }, { id: 'b', title: 'B', format: 'document', content: 'b' })
  await artifacts.sweep((workspaceId) => workspaceId === 'ws-1')
  assert.deepEqual(await artifacts.list(CHAT), [])
  assert.equal((await artifacts.read(CHAT, 'checkout')).ok, false)
  assert.equal((await artifacts.list({ workspaceId: 'ws-2', agentId: 'a' })).length, 1)
})

// A made-up value that is also valid base64, so that a picture's bytes can hold it.
const SECRET = 'madeUpKey1234567890abcdef'

test('a saved secret is kept in no part of an artifact, and a picture’s bytes are left alone', async () => {
  const { artifacts, mask, call } = fixture()
  mask.add(SECRET)
  // The secret straddles the place where a title and a note are cut.
  const saved = await call('artifact.save', {
    artifactId: 'setup',
    title: `${'t'.repeat(110)}${SECRET}`,
    note: `${'n'.repeat(190)}${SECRET}`,
    format: 'document',
    content: `KEY=${SECRET}`,
  })
  assert.equal(saved.title, `${'t'.repeat(110)}[redacted]`)
  const [setup] = await artifacts.list(CHAT)
  assert.equal(setup!.title, saved.title)
  assert.equal(setup!.versions[0]!.note, `${'n'.repeat(190)}[redacted]`)
  assert.equal((await call('artifact.read', { artifactId: 'setup' })).content, 'KEY=[redacted]')
  // The same again is still no new version.
  assert.equal((await call('artifact.save', { artifactId: 'setup', content: `KEY=${SECRET}` })).version, 1)

  await artifacts.save(CHAT, { id: 'shot', title: 'Shot', format: 'picture', mediaType: 'image/png', content: SECRET })
  const shot = await artifacts.read(CHAT, 'shot')
  assert.ok(shot.ok && shot.read.content === SECRET)
})

test('an edit finds its place beside a masked secret, and is told how when it does not', async () => {
  const { mask, call } = fixture()
  const contentOf = async () => (await call('artifact.read', { artifactId: 'setup' })).content
  // Saved before the person handed the value over, so this version still holds it.
  await call('artifact.save', { artifactId: 'setup', title: 'Setup', format: 'document', content: `KEY=${SECRET};` })
  mask.add(SECRET)
  const edit = (find: string, replace: string) =>
    call('artifact.save', { artifactId: 'setup', edits: [{ find, replace }] })
  assert.equal((await edit(`KEY=${SECRET}`, `TOKEN=${SECRET}`)).ok, true)
  assert.equal(await contentOf(), 'TOKEN=[redacted];')

  const part = await edit(SECRET.slice(0, 12), 'x')
  assert.equal(part.ok, false)
  assert.match(JSON.stringify(part), /write \[redacted\] in its place/)
  assert.equal((await edit('TOKEN=[redacted]', 'KEY=[redacted]')).ok, true)
  assert.equal(await contentOf(), 'KEY=[redacted];')

  // Two edits that put a secret together from its halves.
  const halves = await call('artifact.save', {
    artifactId: 'setup',
    edits: [
      { find: 'KEY=[redacted]', replace: `KEY=${SECRET.slice(0, 12)}` },
      { find: ';', replace: SECRET.slice(12) },
    ],
  })
  assert.equal(halves.ok, true)
  assert.equal(await contentOf(), 'KEY=[redacted]')
})

test('a secret that was saved after an artifact goes to no fork and no other machine', async () => {
  const { artifacts, mask, call } = fixture()
  await call('artifact.save', {
    artifactId: 'setup',
    title: `Setup ${SECRET}`,
    note: `With ${SECRET}`,
    format: 'document',
    content: `KEY=${SECRET}`,
  })
  await artifacts.save(CHAT, { id: 'shot', title: 'Shot', format: 'picture', mediaType: 'image/png', content: SECRET })
  const { packed: sentBefore } = await artifacts.pack(CHAT)
  mask.add(SECRET)

  const isClean = async (chat: typeof CHAT) => {
    const setup = (await artifacts.list(chat)).find(({ id }) => id === 'setup')!
    assert.equal(setup.title, 'Setup [redacted]')
    assert.equal(setup.versions[0]!.note, 'With [redacted]')
    const read = await artifacts.read(chat, 'setup')
    assert.ok(read.ok && read.read.content === 'KEY=[redacted]')
    const shot = await artifacts.read(chat, 'shot')
    assert.ok(shot.ok && shot.read.content === SECRET)
  }
  const fork = { ...CHAT, agentId: 'fork' }
  await artifacts.fork(CHAT, fork, 2000)
  await isClean(fork)

  const sent = (await artifacts.pack(CHAT)).packed.find(({ id }) => id === 'setup')!
  assert.deepEqual([sent.title, sent.note, sent.content], ['Setup [redacted]', 'With [redacted]', 'KEY=[redacted]'])

  // A machine that sent it as it was, to one that knows the secret.
  const arrived = { workspaceId: 'ws-9', agentId: 'agent-9' }
  await artifacts.unpack(arrived, sentBefore)
  await isClean(arrived)
})
