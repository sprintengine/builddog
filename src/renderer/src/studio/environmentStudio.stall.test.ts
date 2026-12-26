import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import type { MemoryChannelEnd } from '../../../../tests/memory-channel'
import { createMemoryChannel } from '../../../../tests/memory-channel'
import { memoryWebSocketClass } from '../../../../tests/memory-websocket'
import { createTicketAuthenticator, framePortStream, mintStudioTicket } from '../../../server/rpc/studio-frame-port'
import { createStudioRpcServer } from '../../../server/rpc/studio-rpc-server'
import { createFakeAuthenticator, createFakeBackend } from '../../../server/rpc/studio-rpc.test-helper'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { closeEnvironmentStudios, configureEnvironmentStudio, holdEnvironmentStudio } from './environmentStudio'
import { configureWindowStudio, windowStudioClient } from './windowStudioClient'

// The window's connection to another machine when the line fails: how soon a
// line that died in silence is replaced, and what makes one that is waiting
// between tries go at once. The clock is faked, so a slow machine cannot make
// a healthy line look dead; the frames cross in the event loop's own turns.

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

/** Another machine's server, and the line to it, which a test can cut, silence or keep down. */
function machine() {
  const server = createStudioRpcServer({
    dataDir: '/nonexistent/environment-stall',
    version: '0.0.0-test',
    environmentId: 'env-elsewhere',
    backend: createFakeBackend(),
    authenticator: createFakeAuthenticator(),
  })
  const line = {
    away: false,
    dials: 0,
    silenced: null as MemoryChannelEnd | null,
    end: null as MemoryChannelEnd | null,
  }
  const WebSocket = memoryWebSocketClass((url) => {
    line.dials += 1
    if (line.away) return null
    const ticket = new URL(url).searchParams.get('ticket')!
    const [far, near] = createMemoryChannel()
    server.attach(framePortStream(far), { authenticator: createTicketAuthenticator(ticket), ownWindow: true })
    line.end = near
    return {
      post: (frame) => near.post(frame),
      onFrame: (listener) => near.onFrame((frame) => (line.silenced === near ? undefined : listener(frame))),
      onClose: (listener) => near.onClose(listener),
      close: () => near.close(),
      get closed() {
        return near.closed
      },
    }
  })
  const ticket = async () => {
    const token = mintStudioTicket()
    return { ok: true as const, url: `ws://127.0.0.1:1/ws?ticket=${encodeURIComponent(token)}`, token }
  }
  const api = { environmentsTicket: ticket, studioWindowTicket: ticket }
  configureEnvironmentStudio(api, { WebSocket })
  configureWindowStudio(api, { WebSocket })
  cleanups.push(
    () => server.stop(1),
    () => closeEnvironmentStudios(api as never),
  )
  return {
    api: api as never,
    line,
    silence: () => void (line.silenced = line.end),
    drop: () => line.end!.close(),
  }
}

const turns = async (done: () => boolean, what: string) => {
  for (let tries = 0; !done() && tries < 2_000; tries++) await new Promise((resolve) => setImmediate(resolve))
  assert.ok(done(), `waited for ${what}`)
}
/** The connection's promise, settled while the clock stands still. */
async function opened(opening: Promise<StudioClient>): Promise<StudioClient> {
  let client: StudioClient | null = null
  void opening.then((value) => (client = value))
  await turns(() => client !== null, 'the connection')
  cleanups.push(() => client!.close())
  return client!
}
const fakeClock = () => vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })

test('a line to another machine that dies while something waits on it is replaced in 13 s, not 40', async () => {
  fakeClock()
  const { api, line, silence } = machine()
  const hold = holdEnvironmentStudio({ route: 'tailnet:c1', name: 'mac-mini' }, { api })
  const held = await opened(hold.client)
  silence()
  const answered = held.request('server.info', {})
  vi.advanceTimersByTime(3_000)
  vi.advanceTimersByTime(10_000)
  assert.equal(held.state, 'reconnecting')
  vi.advanceTimersByTime(1_000)
  await turns(() => held.state === 'open', 'the new connection')
  await answered
  assert.equal(line.dials, 2)
})

test('a web tab watches its line as closely, and a desktop window’s own Studio does not', async () => {
  for (const anotherMachine of [true, false]) {
    fakeClock()
    const { api, silence } = machine()
    configureWindowStudio(api, { anotherMachine })
    const own = await opened(windowStudioClient(api))
    silence()
    void own.request('server.info', {}).catch(() => undefined)
    vi.advanceTimersByTime(3_000)
    vi.advanceTimersByTime(10_000)
    assert.equal(own.state, anotherMachine ? 'reconnecting' : 'open')
  }
})

test('offline, a machine across the network waits for it, and one on this computer is reached all the same', async () => {
  vi.stubGlobal('navigator', { onLine: false })
  const relay = 'relay:c1.0b9f6d0e-3c1a-4a52-9d55-0c2f7a1b9e10'
  for (const [route, waits] of [
    ['tailnet:c1', true],
    [relay, true],
    ['wsl:Ubuntu', false],
    ['ssh:build-box', false],
  ] as const) {
    fakeClock()
    const { api, drop, line } = machine()
    const held = await opened(holdEnvironmentStudio({ route, name: 'build-box' }, { api }).client)
    drop()
    await turns(() => held.state !== 'open', 'the drop')
    vi.advanceTimersByTime(1_000)
    if (waits) {
      assert.equal(held.state, 'parked', route)
      assert.equal(line.dials, 1)
    } else await turns(() => held.state === 'open' && line.dials === 2, `the way back to ${route}`)
    vi.useRealTimers()
  }
})
