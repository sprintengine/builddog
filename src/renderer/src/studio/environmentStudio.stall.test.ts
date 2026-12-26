import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import type { MemoryChannelEnd } from '../../../../tests/memory-channel'
import { createMemoryChannel } from '../../../../tests/memory-channel'
import { memoryWebSocketClass } from '../../../../tests/memory-websocket'
import { createTicketAuthenticator, framePortStream, mintStudioTicket } from '../../../server/rpc/studio-frame-port'
import { createStudioRpcServer } from '../../../server/rpc/studio-rpc-server'
import { createFakeAuthenticator, createFakeBackend } from '../../../server/rpc/studio-rpc.test-helper'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { retryEnvironmentRoute } from '../hooks/useEnvironments'
import { closeEnvironmentStudios, configureEnvironmentStudio, holdEnvironmentStudio } from './environmentStudio'
import { configureWindowStudio, windowStudioClient } from './windowStudioClient'

// The window's connection to another machine when the line fails: how soon a
// line that died in silence is replaced, and what makes one that is waiting
// between tries go at once. The clock is faked, so a slow machine cannot make
// a healthy line look dead; the frames cross in the event loop's own turns.

const visibility = vi.hoisted(() => new Set<(visible: boolean) => void>())
vi.mock('../utils/windowActivity', async (original) => ({
  ...(await original<typeof import('../utils/windowActivity')>()),
  onWindowVisibilityChange: (listener: (visible: boolean) => void) => {
    visibility.add(listener)
    return () => visibility.delete(listener)
  },
}))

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

/** A window whose connection to mac-mini dropped and now waits out a long backoff, with the machine back. */
async function waitingOutABackoff() {
  fakeClock()
  const far = machine()
  const heard = { woke: () => {}, changed: () => {} }
  let connection = 'offline'
  Object.assign(far.api, {
    onComputerWoke: (listener: () => void) => ((heard.woke = listener), () => undefined),
    onEnvironmentsChanged: (listener: () => void) => ((heard.changed = listener), () => undefined),
    environmentsList: async () => [
      { routes: [{ kind: 'tailnet', connection: 'c1' }], connection: { state: connection } },
      { routes: [{ kind: 'tailnet', connection: 'c2' }], connection: { state: 'up' } },
    ],
    environmentsRetry: async () => undefined,
  })
  const held = await opened(holdEnvironmentStudio({ route: 'tailnet:c1', name: 'mac-mini' }, { api: far.api }).client)
  far.line.away = true
  far.drop()
  await turns(() => held.state === 'reconnecting', 'the drop')
  vi.spyOn(Math, 'random').mockReturnValue(1)
  cleanups.push(() => vi.restoreAllMocks())
  // Long enough away that the wait between tries has grown to its longest.
  for (let second = 0; second < 90; second++) {
    vi.advanceTimersByTime(1_000)
    for (let turn = 0; turn < 5; turn++) await new Promise((resolve) => setImmediate(resolve))
  }
  far.line.away = false
  const dials = far.line.dials
  return {
    ...far,
    held,
    heard,
    listed: (state: string) => {
      connection = state
      heard.changed()
    },
    back: async (what: string) => {
      await turns(() => held.state === 'open', what)
      assert.equal(far.line.dials, dials + 1)
    },
    still: async () => {
      for (let turn = 0; turn < 50; turn++) await new Promise((resolve) => setImmediate(resolve))
      assert.equal(far.line.dials, dials)
    },
  }
}

test('a connection waiting out a backoff goes at once when the computer wakes', async () => {
  const { heard, back } = await waitingOutABackoff()
  heard.woke()
  await back('the wake')
})

test('a connection waiting out a backoff goes at once when the window is seen again', async () => {
  const { back } = await waitingOutABackoff()
  for (const seen of [...visibility]) seen(false)
  for (const seen of [...visibility]) seen(true)
  await back('the window being seen')
})

test('a connection waiting out a backoff goes at once when its machine is found answering, and for no other', async () => {
  const { listed, back, still } = await waitingOutABackoff()
  listed('offline')
  await still()
  listed('up')
  await back('the machine answering')
})

test('Reconnect has the window’s own connection try too, not only this computer', async () => {
  const { api, back, still } = await waitingOutABackoff()
  vi.stubGlobal('window', { api })
  await retryEnvironmentRoute('tailnet:c2')
  await still()
  await retryEnvironmentRoute('tailnet:c1')
  await back('Reconnect')
})
