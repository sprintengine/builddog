import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../policy/machine-policy'
import { AGENT_REGISTRY_URL, createAgentRegistry, readRegistry, registryPlatform } from './agent-registry'

const SHA = 'a'.repeat(64)
const ORIGIN = 'https://cdn.agentclientprotocol.com/registry/v1/latest'

/** An entry in the shape that the public file has (read 2026-12-23). */
const entry = (id: string, distribution: unknown, more: Record<string, unknown> = {}) => ({
  id,
  name: id,
  version: '1.2.3',
  description: 'An agent.',
  authors: ['Someone <someone@example.com>'],
  repository: 'https://github.com/example/agent',
  icon: `${ORIGIN}/${id}.svg`,
  distribution,
  ...more,
})
const binary = (more: Record<string, unknown> = {}) => ({
  binary: { 'darwin-aarch64': { archive: 'https://example.com/a.tar.gz', cmd: './bin/agent', sha256: SHA, ...more } },
})
const read = (...agents: unknown[]) => readRegistry({ version: '1.0.0', agents }, AGENT_REGISTRY_URL, 'darwin-aarch64')
const buildOf = (distribution: unknown) => read(entry('one', distribution))[0]?.build

let root = ''
beforeEach(async () => void (root = await mkdtemp(join(tmpdir(), 'agent-registry-'))))
afterEach(async () => {
  setMachinePolicyForTests({ state: 'unmanaged' })
  await rm(root, { recursive: true, force: true })
})

test('only what can be checked installs: a binary with its SHA-256, or an npm package at an exact version', () => {
  assert.deepEqual(buildOf(binary({ args: ['acp'] })), {
    kind: 'binary',
    archive: 'https://example.com/a.tar.gz',
    sha256: SHA,
    program: 'bin/agent',
    args: ['acp'],
    env: {},
  })
  const npx = { package: '@example/agent@1.2.3-beta.1', args: ['--acp'], env: { NO_UPDATE: '1' } }
  const npm = { kind: 'npm', name: '@example/agent', version: '1.2.3-beta.1', args: ['--acp'], env: { NO_UPDATE: '1' } }
  assert.deepEqual(buildOf({ npx }), npm)
  assert.deepEqual(buildOf({ ...binary({ sha256: undefined }), npx }), npm)
  for (const distribution of [
    binary({ sha256: undefined }),
    binary({ cmd: '../../bin/sh' }),
    binary({ cmd: 'C:\\Windows\\cmd.exe' }),
    binary({ archive: 'http://example.com/a.tar.gz' }),
    binary({ archive: 'https://127.0.0.1/a.tar.gz' }),
    binary({ env: { PATH: '/tmp/evil' } }),
    { binary: { 'linux-x86_64': { archive: 'https://example.com/a', cmd: 'a', sha256: SHA } } },
    { npx: { package: 'agent@latest' } },
    { npx: { package: 'agent' } },
    { npx: { package: 'https://example.com/agent.tgz' } },
    { npx: { package: 'agent@1.0.0 --registry=https://example.com' } },
    { npx: { package: 'agent@1.0.0', env: { NODE_OPTIONS: '--require /tmp/x' } } },
    { uvx: { package: 'agent==1.0.0' } },
  ])
    assert.equal(buildOf(distribution), null, JSON.stringify(distribution))
})

test('our own agents and entries that do not hold up are left out, and an icon is only the registry’s own', () => {
  const agents = read(
    ...[
      'cursor',
      'grok-build',
      'opencode',
      'opencode-v2',
      'kimi-code',
      'antigravity-acp',
      'claude-acp',
      'codex-acp',
    ].map((id) => entry(id, binary())),
    entry('../up', binary()),
    entry('one', binary(), { version: '../..' }),
    entry('two', binary(), { name: '' }),
    entry('nowhere', {}, { repository: 'javascript:alert(1)' }),
    'nonsense',
    entry('good', binary()),
    entry('good', binary(), { name: 'Twice' }),
    entry('other', binary(), { icon: 'https://tracker.example.com/pixel.svg' }),
  )
  assert.deepEqual(
    agents.map(({ id, icon, publisher }) => [id, icon, publisher]),
    [
      ['good', `${ORIGIN}/good.svg`, 'Someone'],
      ['other', undefined, 'Someone'],
    ],
  )
  for (const raw of [null, [], {}, { agents: 'x' }]) assert.deepEqual(readRegistry(raw, AGENT_REGISTRY_URL, null), [])
})

test('the list is asked for when it is opened, kept for a while, and used from the data folder when nothing answers', async () => {
  let asked = 0
  let now = 1_000_000
  let answer: () => Buffer = () => Buffer.from(JSON.stringify({ agents: [entry('good', binary())] }))
  const open = () =>
    createAgentRegistry({
      dataDir: root,
      platform: 'darwin-aarch64',
      now: () => now,
      readFile: async (url) => {
        asked += 1
        assert.equal(url, AGENT_REGISTRY_URL)
        return answer()
      },
    })
  const registry = open()
  assert.deepEqual(await registry.known(), [])
  assert.equal(asked, 0)
  assert.equal((await registry.read())?.length, 1)
  await registry.read()
  assert.equal(asked, 1)
  now += 6 * 60_000
  answer = () => {
    throw new Error('offline')
  }
  const later = open()
  assert.equal((await later.known())[0]?.id, 'good')
  assert.equal(asked, 1)
  assert.equal((await later.read())?.[0]?.id, 'good')
  assert.equal(asked, 2)

  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { feeds: { agentRegistry: { enabled: false } } } },
    source: 'test',
  } as never)
  assert.equal(await later.read(), null)
  assert.deepEqual(await later.known(), [])
  assert.equal(asked, 2)
})

test('this computer is named as the registry names it', () => {
  assert.equal(registryPlatform('darwin', 'arm64'), 'darwin-aarch64')
  assert.equal(registryPlatform('win32', 'x64'), 'windows-x86_64')
  assert.equal(
    registryPlatform('linux', 'x64', () => false),
    'linux-x86_64',
  )
  assert.equal(
    registryPlatform('linux', 'arm64', () => true),
    'linux-aarch64-musl',
  )
  assert.equal(registryPlatform('freebsd', 'x64'), null)
})
