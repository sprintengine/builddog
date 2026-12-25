import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { duplexPair } from 'node:stream'
import { afterEach, test } from 'vitest'

import { connectLineClient, createFakeBackend, hello } from '../../server/rpc/studio-rpc.test-helper'
import { createResyncBackoff, createStudioRpcService } from './studio-rpc-service'
import { createClientToolRegistry } from '../../server/tools/client-tool-registry'
import { createClientToolsetStore } from '../../server/tools/client-toolset-store'

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function harness(nested = '') {
  const root = await mkdtemp(join(tmpdir(), 'studio-rpc-service-'))
  const dir = join(root, nested)
  await mkdir(dir, { recursive: true })
  let clock = Date.parse('2026-10-01T10:00:00Z')
  const records: Array<{ tool: string; args: Record<string, unknown>; ok: boolean }> = []
  const service = createStudioRpcService({
    paths: { dataDir: () => dir },
    identity: { version: () => '0.0.0-test' },
    backend: () => createFakeBackend(),
    audit: () =>
      ({
        record: (input: { tool: string; args: Record<string, unknown>; result?: { isError?: boolean } }) =>
          void records.push({ tool: input.tool, args: input.args, ok: !input.result?.isError }),
      }) as never,
    now: () => clock,
  })
  await service.start()
  assert.equal(service.getStatus().lastError, null)
  cleanups.push(async () => {
    await service.stop()
    await rm(root, { recursive: true, force: true })
  })
  return {
    dir,
    service,
    records,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

async function refuse(path: string): Promise<void> {
  const client = await connectLineClient(path)
  client.send(hello({ token: 'sest_not_a_real_token_000' }))
  await client.next((frame) => frame.t === 'bye')
  await client.closed
}

test('a loop of bad credentials is audited a few a minute, with a count of what was left out', async () => {
  const { service, records, advance } = await harness()
  const path = service.getStatus().socketPath!
  for (let index = 0; index < 8; index++) await refuse(path)
  const refused = () => records.filter((record) => record.tool === 'studio.auth_refused')
  assert.equal(refused().length, 5)
  advance(60_000)
  await refuse(path)
  assert.equal(refused().length, 6)
  assert.equal(refused().at(-1)?.args.suppressed, 3)
})

test('minting a pairing code and revoking an app from Settings are audited', async () => {
  const { service, records } = await harness()
  const { code } = service.offer({ name: 'release-bot', scopes: ['conversation:read'], ceiling: 'manual' })
  const client = await connectLineClient(service.getStatus().socketPath!)
  cleanups.push(() => client.close())
  client.send(hello({ pairingCode: code }))
  const welcome = await client.next((frame) => frame.t === 'welcome')
  const id = welcome.t === 'welcome' ? welcome.grant.clientId : ''
  service.revoke(id)
  assert.deepEqual(
    records.map((record) => [record.tool, record.ok]),
    [
      ['studio.settings.pairing_code', true],
      ['studio.paired', true],
      ['studio.settings.revoke', true],
    ],
  )
})

test('a Studio whose socket is not the live one neither pairs nor revokes', async () => {
  // A data directory long enough that the socket falls back to a temp
  // directory with a random name: the second Studio finds the first through
  // the discovery file, not the path.
  const { dir } = await harness(`${'long-profile-name-'.repeat(4)}x`)
  const second = createStudioRpcService({
    paths: { dataDir: () => dir },
    identity: { version: () => '0.0.0-second' },
    backend: () => createFakeBackend(),
    audit: () => ({ record: () => undefined }) as never,
  })
  await second.start()
  cleanups.push(() => second.stop())
  assert.equal(second.getStatus().running, false)
  assert.match(second.getStatus().lastError ?? '', /Another BuildDog is already serving/)
  assert.throws(
    () => second.offer({ name: 'x', scopes: ['conversation:read'], ceiling: 'manual' }),
    /This copy of BuildDog can’t connect to local apps, so it can’t pair/,
  )
  assert.throws(() => second.revoke('sla_1'), /This copy of BuildDog can’t connect to local apps, so it can’t pair/)
})

test('revoking an app that gave agents tools releases its names and forgets the approvals for them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-rpc-service-tools-'))
  const forgotten: string[][] = []
  const registry = createClientToolRegistry({ store: createClientToolsetStore({}), servedFamilies: () => [] })
  const service = createStudioRpcService({
    paths: { dataDir: () => root },
    identity: { version: () => '0.0.0-test' },
    backend: () => createFakeBackend(),
    audit: () => ({ record: () => undefined }) as never,
    tools: registry,
    forgetToolApprovals: async (toolsets) => void forgotten.push(toolsets),
  })
  await service.start()
  cleanups.push(async () => {
    await service.stop()
    registry.close()
    await rm(root, { recursive: true, force: true })
  })
  const { code } = service.offer({ name: 'Acme Game', scopes: ['tools:offer'], ceiling: 'manual', toolReach: 'all' })
  const client = await connectLineClient(service.getStatus().socketPath!)
  cleanups.push(() => client.close())
  client.send(hello({ pairingCode: code }, { client: { name: 'Acme Game', instanceId: 'acme-process-0123456789' } }))
  const welcome = await client.next((frame) => frame.t === 'welcome')
  const id = welcome.t === 'welcome' ? welcome.grant.clientId : ''
  client.send({
    t: 'req',
    id: 'o1',
    method: 'tools.offer',
    params: {
      toolset: { name: 'game', tools: [{ name: 'spawn', description: 'Spawn.', inputSchema: { type: 'object' } }] },
    },
  })
  await client.next((frame) => frame.t === 'res' && frame.id === 'o1')
  const app = () => service.getStatus().apps.find((entry) => entry.id === id)
  assert.equal(app()?.toolReach, 'all')
  assert.deepEqual(app()?.toolsets, [{ name: 'game', title: 'Acme Game', tools: 1, state: 'offered' }])
  service.setToolReach(id, 'own')
  assert.equal(app()?.toolReach, 'own')
  await service.revoke(id)
  assert.deepEqual(forgotten, [['game']])
  assert.equal(registry.isKnownToolset('game'), false)
})

test("a chat container's server offers to take its desktop's agent setups", async () => {
  const root = await mkdtemp(join(tmpdir(), 'studio-rpc-service-setups-'))
  const service = createStudioRpcService({
    paths: { dataDir: () => root },
    identity: { version: () => '0.0.0-test' },
    backend: () => createFakeBackend(),
    audit: () => ({ record: () => undefined }) as never,
    containerSetups: { receive: async () => ({ applied: [], failed: [] }) },
  })
  service.provideChat({} as never)
  await service.start()
  cleanups.push(async () => {
    await service.stop()
    await rm(root, { recursive: true, force: true })
  })
  const client = await connectLineClient(service.getStatus().socketPath!)
  cleanups.push(() => client.close())
  client.send(hello({ token: service.ownerToken() }))
  const welcome = await client.next((frame) => frame.t === 'welcome')
  assert.ok(welcome.t === 'welcome' && welcome.capabilities.includes('container-agent-setups'))
})

test('resync delays double for a client that keeps falling behind and reset after a quiet spell', () => {
  let clock = 0
  const backoff = createResyncBackoff(() => clock)
  assert.deepEqual(
    Array.from({ length: 8 }, () => backoff('phone')),
    [1_000, 2_000, 4_000, 8_000, 16_000, 32_000, 60_000, 60_000],
  )
  assert.equal(backoff('tablet'), 1_000, 'per client')
  clock += 10 * 60_000
  assert.equal(backoff('phone'), 1_000)
})

test("a WSL distribution's Studio, as an SSH machine's, mints a carried device's ticket on its shell connection and serves it on /device", async () => {
  for (const hostKind of ['wsl', 'ssh'] as const) {
    const root = await mkdtemp(join(tmpdir(), `studio-rpc-service-${hostKind}-`))
    const service = createStudioRpcService({
      paths: { dataDir: () => root },
      identity: { version: () => '0.0.0-test' },
      backend: () => createFakeBackend(),
      audit: () => ({ record: () => undefined }) as never,
      hostKind,
    })
    await service.start()
    cleanups.push(async () => {
      await service.stop()
      await rm(root, { recursive: true, force: true })
    })
    // The desktop's shell connection, over the front door's `studio` stream.
    const [shellSide, serverSide] = duplexPair()
    const { ticket } = service.connectShellStream(serverSide)
    const frames: Array<Record<string, any>> = []
    let buffer = ''
    shellSide.setEncoding('utf8')
    shellSide.on('data', (chunk: string) => {
      buffer += chunk
      for (let newline = buffer.indexOf('\n'); newline !== -1; newline = buffer.indexOf('\n')) {
        frames.push(JSON.parse(buffer.slice(0, newline)) as Record<string, any>)
        buffer = buffer.slice(newline + 1)
      }
    })
    const next = async (match: (frame: Record<string, any>) => boolean) => {
      for (let tries = 0; tries < 400; tries++) {
        const found = frames.find(match)
        if (found) return found
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
      throw new Error(`No matching frame in ${JSON.stringify(frames)}`)
    }
    cleanups.push(() => void shellSide.destroy())
    shellSide.write(`${JSON.stringify(hello({ token: ticket }))}\n`)
    const welcome = await next((frame) => frame.t === 'welcome')
    assert.ok((welcome.capabilities as string[]).includes('device-tickets'), hostKind)
    shellSide.write(
      `${JSON.stringify({
        t: 'req',
        id: 'd1',
        method: 'environment.deviceTicket',
        params: {
          deviceId: 'tnd_phone',
          name: 'android-phone',
          scopes: ['conversation:read'],
          owner: true,
          environmentId: welcome.environment.id,
        },
      })}\n`,
    )
    const minted = await next((frame) => frame.t === 'res' && frame.id === 'd1')
    assert.equal(minted.ok, true, JSON.stringify(minted))
    assert.match(minted.result.path as string, /^\/device\?ticket=/u)
    // The desktop writes the device's upgrade onto the front door's `ws` stream, and the listener answers it.
    const [gatewaySide, listenerSide] = duplexPair()
    service.acceptWindowStream(listenerSide)
    cleanups.push(() => void gatewaySide.destroy())
    const answered = new Promise<string>((resolve) =>
      gatewaySide.once('data', (chunk: Buffer) => resolve(chunk.toString('latin1').split('\r\n')[0]!)),
    )
    gatewaySide.write(
      [
        `GET ${minted.result.path as string} HTTP/1.1`,
        'Host: 127.0.0.1',
        'Upgrade: websocket',
        'Connection: Upgrade',
        'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
        'Sec-WebSocket-Version: 13',
        '',
        '',
      ].join('\r\n'),
    )
    assert.match(await answered, / 101 /u, hostKind)
  }
})
