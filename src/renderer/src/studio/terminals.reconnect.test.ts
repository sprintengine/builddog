import assert from 'node:assert/strict'
import { tmpdir } from 'node:os'

import { afterEach, beforeEach, test } from 'vitest'

import type { StudioWebSocketConstructor } from '../../../../packages/client-runtime/src/public'
import { createStudioRpcServer } from '../../../server/rpc/studio-rpc-server'
import { createFakeAuthenticator, createFakeBackend } from '../../../server/rpc/studio-rpc.test-helper'
import { createStudioWindowListener } from '../../../server/rpc/studio-window-listener'
import { createStudioTerminals } from '../../../server/terminals/studio-terminals'
import { standIn } from '../../../../tests/stand-in'
import { closeEnvironmentStudios, configureEnvironmentStudio } from './environmentStudio'
import { resetTerminalsForTests, terminalsOn } from './terminals'

// A pane on another machine whose connection drops, over the real terminal
// runtime there (only its pty is a stand-in): what the pane has painted must
// be the terminal's output, all of it once and in order, however often and
// whenever the connection goes, and a reconnect must not send it all again.

const ROUTE = 'tailnet:pairing-1'
const SESSION = 'terminal-t1'

type Pty = { emit(data: string): void }
let pty: Pty | null = null
const spawnPty = () => {
  const listeners = new Set<(data: string) => void>()
  pty = { emit: (data) => listeners.forEach((listener) => listener(data)) }
  return {
    pid: 1 << 30,
    onData: (listener: (data: string) => void) => {
      listeners.add(listener)
      return { dispose: () => listeners.delete(listener) }
    },
    onExit: () => ({ dispose: () => undefined }),
    write: () => undefined,
    resize: () => undefined,
    pause: () => undefined,
    resume: () => undefined,
    kill: () => undefined,
  }
}

const cleanups: Array<() => unknown> = []
beforeEach(() => {
  cleanups.push(
    standIn({
      electron: { app: { getAppPath: () => process.cwd(), getPath: () => tmpdir() } },
      'node-pty': { spawn: spawnPty },
    }),
  )
})
afterEach(async () => {
  resetTerminalsForTests()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  delete (globalThis as { window?: unknown }).window
})

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const until = async (check: () => boolean, what: string) => {
  const deadline = Date.now() + 20_000
  while (!check() && Date.now() < deadline) await pause(5)
  assert.ok(check(), what)
}

/** The other machine, a pane here on a shell there, and a way to cut the line between them. */
async function paneElsewhere() {
  const { createTerminalRuntime } = await import('../../../main/terminal-runtime')
  const runtime = createTerminalRuntime({ diagnosticsEnabled: false, logMainPerfEvent: () => undefined })
  const server = createStudioRpcServer({
    dataDir: '/nonexistent/reconnect-terminals',
    version: '0.0.0-test',
    environmentId: 'env-reconnect',
    backend: createFakeBackend(),
    authenticator: createFakeAuthenticator(),
    terminals: createStudioTerminals({
      runtime: {
        ...runtime.sessions,
        onSessionsDelta: runtime.onSessionsDelta,
        onPromptUndelivered: runtime.onPromptUndelivered,
      } as never,
    }),
  })
  const listener = createStudioWindowListener({
    attach: (stream, authenticator, windowKey) => server.attach(stream, { authenticator, ownWindow: true, windowKey }),
  })
  const sockets: WebSocket[] = []
  const stalled = new Set<WebSocket>()
  const NodeWebSocket = globalThis.WebSocket as unknown as new (url: string, init: unknown) => WebSocket
  const api = {
    environmentsTicket: async () => {
      const ticket = await listener.ticket({ windowKey: 'window-1-1', origin: 'file://' })
      return { ok: true as const, url: ticket.url, token: ticket.token }
    },
  }
  configureEnvironmentStudio(api, {
    WebSocket: class {
      constructor(url: string) {
        const socket = new NodeWebSocket(url, { headers: { origin: 'file://' } })
        socket.addEventListener('message', (event) => {
          if (stalled.has(socket)) event.stopImmediatePropagation()
        })
        sockets.push(socket)
        return socket as never
      }
    } as unknown as StudioWebSocketConstructor,
  })
  ;(globalThis as { window?: unknown }).window = { api }
  cleanups.push(async () => {
    closeEnvironmentStudios(api as never)
    await runtime.shutdown()
    await server.stop(1)
    await listener.stop()
  })

  const terminals = terminalsOn({ route: ROUTE, name: 'mac-mini' })
  const pane = { screen: '', received: 0, replays: 0 }
  cleanups.push(
    terminals.onTerminalData(SESSION, (data) => {
      pane.screen += data
      pane.received += data.length
    }),
    terminals.onTerminalReplay(SESSION, (data) => {
      pane.screen = data
      pane.received += data.length
      pane.replays += 1
    }),
  )
  const opened = await terminals.openTerminal(
    SESSION,
    80,
    24,
    process.cwd(),
    false,
    undefined,
    undefined,
    undefined,
    true,
    { kind: 'terminal', visible: true },
  )
  assert.equal(opened.ok, true, JSON.stringify(opened))
  return {
    terminals,
    pane,
    print: (data: string) => pty!.emit(data),
    connections: () => sockets.length,
    cut: () => sockets.at(-1)!.close(),
    /** The line dies in silence: this end gives it up, and the other still holds it open. */
    stall: () => {
      const socket = sockets.at(-1)!
      stalled.add(socket)
      socket.close = () => undefined
      socket.dispatchEvent(Object.assign(new Event('close'), { code: 1006, reason: '' }))
    },
  }
}

test('a pane that comes back is sent what it missed, not its whole history', async () => {
  const { pane, print, cut, connections } = await paneElsewhere()
  const history = `${'history of the shell '.repeat(50)}\r\n`.repeat(1_000)
  let printed = ''
  for (let at = 0; at < history.length; at += 50_000) {
    print(history.slice(at, at + 50_000))
    printed += history.slice(at, at + 50_000)
    await pause(20)
  }
  await until(() => pane.screen === printed, 'the history')

  pane.received = 0
  const before = connections()
  cut()
  print('while away\r\n')
  await until(() => connections() > before, 'the reconnect')
  await until(() => pane.screen === `${printed}while away\r\n`, 'what it missed')
  assert.equal(pane.received, 'while away\r\n'.length)
  assert.equal(pane.replays, 0)
})

test('output is painted once and in order however the connection drops', async () => {
  const { terminals, pane, print, cut } = await paneElsewhere()
  // A fixed sequence, so a failure is the same failure again.
  let seed = Number(process.env.RECONNECT_SEED ?? 7)
  const random = (below: number) => {
    seed = (seed * 1_103_515_245 + 12_345) % 2_147_483_648
    return Math.floor((seed / 2_147_483_648) * below)
  }
  let printed = ''
  let line = 0
  for (let step = 0; step < Number(process.env.RECONNECT_STEPS ?? 150); step += 1) {
    const roll = random(10)
    if (roll === 0) cut()
    else if (roll === 1) void terminals.setTerminalVisible(SESSION, random(3) > 0).catch(() => undefined)
    else {
      const text = `${(line += 1)} é世😀 ${'x'.repeat(random(3_000))}\n`
      printed += text
      print(text)
    }
    if (random(3) === 0) await pause(random(40))
  }
  await terminals.setTerminalVisible(SESSION, true)
  await until(() => pane.screen.length >= printed.length, 'the end of the output')
  await pause(100)
  assert.ok(pane.screen === printed, `painted ${pane.screen.length} of ${printed.length}`)
})

test('a pane whose line died in silence goes on, though the other machine still holds the old line open', async () => {
  const { pane, print, stall, connections } = await paneElsewhere()
  print('before\r\n')
  await until(() => pane.screen === 'before\r\n', 'the first output')
  const before = connections()
  stall()
  print('while away\r\n')
  await until(() => connections() > before, 'the reconnect')
  await until(() => pane.screen === 'before\r\nwhile away\r\n', 'what it missed')
  print('after\r\n')
  await until(() => pane.screen === 'before\r\nwhile away\r\nafter\r\n', 'what came next')
})
