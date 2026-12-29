import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import type { StudioArtifact } from '../../../packages/studio-protocol/src/public'
import { testDatabaseAt } from '../../../tests/studio-database'
import type { McpConnectionContext } from '../../shared/modules/mcp-tools'
import { createArtifactTools } from './artifact-tools'
import { createArtifacts, MAX_ARTIFACT_VERSIONS } from './artifacts'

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
  const artifacts = createArtifacts({ database: testDatabaseAt(dir), now: () => (clock += 1) })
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
  return { dir, artifacts, call }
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

test('a deleted chat’s artifacts are deleted with it', async () => {
  const { artifacts, call } = fixture()
  await call('artifact.save', page)
  await artifacts.save({ workspaceId: 'ws-2', agentId: 'a' }, { id: 'b', title: 'B', format: 'document', content: 'b' })
  await artifacts.sweep((workspaceId) => workspaceId === 'ws-1')
  assert.deepEqual(await artifacts.list(CHAT), [])
  assert.equal((await artifacts.read(CHAT, 'checkout')).ok, false)
  assert.equal((await artifacts.list({ workspaceId: 'ws-2', agentId: 'a' })).length, 1)
})
