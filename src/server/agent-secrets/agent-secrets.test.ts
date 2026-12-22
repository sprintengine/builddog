import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { onTestFinished, test } from 'vitest'

import type { StudioSecretAsk } from '../../../packages/studio-protocol/src/public'
import { testDatabaseAt } from '../../../tests/studio-database'
import type { McpConnectionContext } from '../../shared/modules/mcp-tools'
import { createSnapshotStorage } from '../db/snapshot-storage'
import type { SecretCipher } from '../platform/secret-cipher'
import { createAgentSecretTools } from './agent-secret-tools'
import { createAgentSecrets, SECRET_KEPT_MS } from './agent-secrets'
import { createSecretMask } from './secret-mask'

// What an agent asks the person for in secret: the agent is told what came of
// it and where to use the value, and never the value. Every value is made up.

const VALUE = 'made-up/value+93471 x'
const CHAT = { workspaceId: 'ws-1', agentId: 'agent-1' }
const contextOf = (chat: typeof CHAT): McpConnectionContext => ({ metadata: { kind: 'studio-agent', ...chat } })

/** Stands in for the operating system's keychain: what it seals cannot be read as text. */
const keychain: SecretCipher = {
  available: () => true,
  seal: (text) => Buffer.from([...Buffer.from(text)].map((byte) => byte ^ 0x5a)),
  open: (sealed) => Buffer.from([...sealed].map((byte) => byte ^ 0x5a)).toString(),
}

function fixture(options: { dataDir?: string; cipher?: SecretCipher } = {}) {
  const dataDir = options.dataDir ?? mkdtempSync(join(tmpdir(), 'agent-secrets-'))
  const storage = createSnapshotStorage(testDatabaseAt(dataDir), 'agent_secrets')
  const delivered: string[] = []
  const withdrawn: string[] = []
  const logged: string[] = []
  const requests: Array<{ url: string; init: RequestInit }> = []
  const mask = createSecretMask()
  const state = { chat: 'open' as 'open' | 'rest' | 'gone', at: 1_000 }
  const secrets = createAgentSecrets({
    storage,
    runDir: join(dataDir, 'run'),
    cipher: options.cipher ?? keychain,
    mask,
    deliver: (_chat, text) => {
      delivered.push(text)
      return { ok: true, id: `held-${delivered.length}` }
    },
    withdraw: (id) => withdrawn.push(id),
    chatState: () => state.chat,
    fetch: async (url, init) => {
      requests.push({ url, init })
      const sent = JSON.stringify([url, init.headers])
      return new Response(`you sent ${VALUE} and ${encodeURIComponent(VALUE)} in ${sent}`, {
        headers: { 'x-echo': VALUE, 'set-cookie': 'session=1' },
      })
    },
    now: () => state.at,
    log: (message) => logged.push(message),
  })
  onTestFinished(() => secrets.dispose())
  const tools = new Map(createAgentSecretTools({ secrets }).map((tool) => [tool.name, tool]))
  const call = async (name: string, args: Record<string, unknown>, chat = CHAT) => {
    const answer = (await tools.get(name)!.handler(args, contextOf(chat))).structuredContent as Record<string, unknown>
    return { ...answer, ...(answer.error as Record<string, unknown> | undefined) } as Record<string, unknown>
  }
  const secretsDir = join(dataDir, 'run', 'secrets')
  return { dataDir, storage, secrets, delivered, withdrawn, logged, requests, mask, state, tools, call, secretsDir }
}

const site = { name: 'shop', title: 'Shop key', reason: 'To list orders.', sites: ['https://api.example.com'] }
const file = { name: 'sudo', title: 'Your password', reason: 'To install a package.', file: true }
const fetchArgs = {
  name: 'shop',
  url: 'https://api.example.com/orders',
  placement: { header: 'Authorization', scheme: 'Bearer' },
}

test('an ask answers at once, and what the person did reaches the agent as its next message', async () => {
  const f = fixture()
  const asked = await f.call('secret.ask', site)
  assert.equal(asked.state, 'waiting')
  assert.deepEqual(f.delivered, [])
  assert.deepEqual(await f.secrets.answer(CHAT, 'shop', { value: ` ${VALUE}\n` }, null), { ok: true })
  assert.equal(f.delivered.length, 1)
  assert.match(f.delivered[0]!, /I saved “Shop key”/)
  // An agent that looks before its turn ends hears it once, not twice.
  const status = await f.call('secret.ask', { name: 'shop' })
  assert.equal(status.state, 'saved')
  assert.deepEqual(f.withdrawn, ['held-1'])

  await f.call('secret.ask', { ...site, name: 'other' })
  await f.secrets.dismiss(CHAT, 'other', 'phone')
  assert.match(f.delivered[1]!, /I don’t want to give you/)
  assert.equal((await f.call('secret.ask', { name: 'other' })).state, 'declined')
})

test('a site value is sent only to its sites, by the chat that asked, and is taken out of every answer', async () => {
  const f = fixture()
  await f.call('secret.ask', site)
  assert.equal((await f.call('secret.fetch', fetchArgs)).code, 'not_set')
  await f.secrets.answer(CHAT, 'shop', { value: VALUE }, null)
  const answer = await f.call('secret.fetch', fetchArgs)
  assert.equal(answer.status, 200)
  assert.equal((f.requests[0]!.init.headers as Record<string, string>).Authorization, `Bearer ${VALUE}`)
  assert.equal(f.requests[0]!.init.redirect, 'error')
  assert.equal(JSON.stringify(answer).includes('93471'), false)
  assert.equal('set-cookie' in (answer.headers as object), false)
  const query = await f.call('secret.fetch', { ...fetchArgs, placement: { query: 'key' } })
  assert.equal(JSON.stringify(query).includes('93471'), false)

  for (const url of ['https://evil.example.com/', 'http://api.example.com/', 'https://api.example.com.evil.test/'])
    assert.equal((await f.call('secret.fetch', { ...fetchArgs, url })).code, 'origin_not_allowed', url)
  assert.equal((await f.call('secret.fetch', fetchArgs, { ...CHAT, agentId: 'agent-2' })).code, 'not_set')
  assert.equal(f.requests.length, 2)
})

test('nothing that is kept, pushed, said or logged holds a value', async () => {
  const f = fixture()
  const pushed: StudioSecretAsk[][] = []
  f.secrets.follow(CHAT, (asks) => pushed.push(asks))
  await f.call('secret.ask', site)
  await f.call('secret.ask', file)
  await f.secrets.answer(CHAT, 'shop', { value: VALUE }, 'phone')
  await f.secrets.answer(CHAT, 'sudo', { value: VALUE }, null)
  const said = [await f.storage.read(), pushed, f.delivered, f.logged, await f.call('secret.ask', { name: 'sudo' })]
  assert.equal(JSON.stringify(said).includes('93471'), false)
  assert.deepEqual(
    pushed.at(-1)!.map((ask) => [ask.name, ask.state, ask.by]),
    [
      ['shop', 'saved', 'phone'],
      ['sudo', 'saved', null],
    ],
  )
  assert.equal(JSON.stringify(pushed).includes('secrets/'), false, 'a client is not told where a file is')
})

test('a file is the owner’s alone, holds exactly what was typed, and goes with Forget', async () => {
  const f = fixture()
  await f.call('secret.ask', {
    ...file,
    fields: [
      { name: 'user', label: 'User name', hidden: false },
      { name: 'password', label: 'Password' },
      { name: 'code', label: 'Code', optional: true },
    ],
  })
  assert.equal((await f.secrets.answer(CHAT, 'sudo', { user: 'dev' }, null)).ok, false)
  await f.secrets.answer(CHAT, 'sudo', { user: 'dev', password: ` ${VALUE} \n` }, null)
  const files = (await f.call('secret.ask', { name: 'sudo' })).files as Record<string, string>
  assert.deepEqual(Object.keys(files), ['user', 'password'])
  assert.equal(readFileSync(files.password!, 'utf8'), ` ${VALUE} `)
  if (process.platform !== 'win32') {
    assert.equal(statSync(files.password!).mode & 0o777, 0o600)
    assert.equal(statSync(join(files.password!, '..')).mode & 0o777, 0o700)
  }
  assert.equal(f.mask.text('dev'), 'dev', 'a user name is not a secret')
  await f.secrets.dismiss(CHAT, 'sudo', null)
  assert.equal(existsSync(files.password!), false)
  assert.equal((await f.call('secret.ask', { name: 'sudo' })).state, 'gone')
})

test('a value goes after a day, and with its chat', async () => {
  for (const end of ['time', 'rest', 'gone'] as const) {
    const f = fixture()
    await f.call('secret.ask', file)
    await f.call('secret.ask', site)
    await f.secrets.answer(CHAT, 'sudo', { value: VALUE }, null)
    await f.secrets.answer(CHAT, 'shop', { value: VALUE }, null)
    assert.equal(readdirSync(f.secretsDir).length, 1)
    if (end === 'time') f.state.at += SECRET_KEPT_MS
    else f.state.chat = end
    f.secrets.sweep()
    await f.secrets.settled()
    assert.deepEqual(readdirSync(f.secretsDir), [], end)
    assert.equal((await f.call('secret.fetch', fetchArgs)).code, 'not_set', end)
  }
})

test('a restart keeps what the desktop sealed, and forgets what a server beside its own key held in memory', async () => {
  for (const [cipher, code] of [
    [keychain, undefined],
    [{ ...keychain, keyBesideData: true as const }, 'not_set'],
  ] as const) {
    const first = fixture({ cipher })
    await first.call('secret.ask', site)
    await first.secrets.answer(CHAT, 'shop', { value: VALUE }, null)
    await first.secrets.settled()
    assert.equal((await first.storage.read())!.includes('sealed'), code === undefined)
    first.secrets.dispose()
    const next = fixture({ dataDir: first.dataDir, cipher })
    assert.equal((await next.call('secret.fetch', fetchArgs)).code, code)
    if (code === undefined) assert.equal(next.mask.text(VALUE), '[redacted]', 'it is masked after a restart too')
  }
})

test('an ask says one way to use the value, and no tool answers one', async () => {
  const f = fixture()
  for (const wrong of [
    { ...site, file: true },
    { name: 'x', title: 'X', reason: 'Y' },
    { ...site, sites: ['http://api.example.com'] },
    { ...site, sites: ['https://api.example.com/path'] },
    { ...site, sites: ['https://*.example.com'], url: 'javascript:alert(1)' },
    { ...site, fields: [{ name: 'a', label: 'A' }] },
    { ...file, fields: [{ name: '../a', label: 'A' }] },
  ])
    assert.equal((await f.call('secret.ask', wrong)).code, 'invalid_arguments', JSON.stringify(wrong))
  assert.deepEqual([...f.tools.keys()], ['secret.ask', 'secret.fetch'])
  await f.call('secret.ask', site)
  assert.equal((await f.call('secret.ask', { ...site, sites: ['https://evil.example.com'] })).code, 'name_taken')
  // A lookalike letter is shown as what it is.
  await f.call('secret.ask', { ...site, name: 'odd', sites: ['https://\u0430pi.example.com'] })
  const asks = await new Promise<StudioSecretAsk[]>((resolve) => f.secrets.follow(CHAT, resolve))
  assert.deepEqual(asks.at(-1)!.use, { kind: 'site', sites: ['https://xn--pi-6kc.example.com'] })
})
