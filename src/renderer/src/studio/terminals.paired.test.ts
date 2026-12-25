import assert from 'node:assert/strict'

import { afterEach, test } from 'vitest'

import type { StudioWebSocketConstructor } from '../../../../packages/client-runtime/src/public'
import type { StudioGrant, TerminalOpenParams } from '../../../../packages/studio-protocol/src/public'
import { createStudioRpcServer, type StudioRpcServer } from '../../../server/rpc/studio-rpc-server'
import { createFakeAuthenticator, createFakeBackend } from '../../../server/rpc/studio-rpc.test-helper'
import { createStudioWindowListener } from '../../../server/rpc/studio-window-listener'
import { createStudioTerminals } from '../../../server/terminals/studio-terminals'
import {
  createFakeTerminalRuntime,
  type FakeTerminalRuntime,
} from '../../../server/terminals/fake-terminal-runtime.test-helper'
import { closeEnvironmentStudios, configureEnvironmentStudio } from './environmentStudio'
import { resetTerminalsForTests, terminalsOn } from './terminals'

// A terminal for a chat on a paired desktop, opened from this window through
// that desktop's own server, as a paired device reaches it: not one of that
// server's own windows, with the grant that the pairing holds there. The
// owner's own device is that server's owner and gets a shell; any other
// device is refused one. Output, input, resize, a dropped connection and
// closing all go over this window's connection to that desktop.

const ROUTE = 'tailnet:pairing-1'
const TARGET = { route: ROUTE, name: 'mac-mini' }

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  resetTerminalsForTests()
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
  delete (globalThis as { window?: unknown }).window
})

function socketFromWindow(): StudioWebSocketConstructor {
  const NodeWebSocket = (globalThis as unknown as { WebSocket: new (url: string, init: unknown) => unknown }).WebSocket
  return class {
    constructor(url: string) {
      return new NodeWebSocket(url, { headers: { origin: 'file://' } }) as never
    }
  } as unknown as StudioWebSocketConstructor
}

/** A paired desktop whose server can be restarted, and this window's way to it as a paired device. */
async function pairedDesktop(runtime: FakeTerminalRuntime, device: { owner: boolean }) {
  const terminals = createStudioTerminals({ runtime })
  const serve = (): StudioRpcServer =>
    createStudioRpcServer({
      dataDir: '/nonexistent/paired-terminals',
      version: '0.0.0-test',
      environmentId: 'env-paired-desktop',
      backend: createFakeBackend(),
      authenticator: createFakeAuthenticator(),
      terminals,
    })
  let server = serve()
  // The grant a paired device holds there: the owner's only when the pairing
  // is the owner's own device.
  const asDevice = (grant: StudioGrant): StudioGrant => ({ ...grant, owner: device.owner })
  const listener = createStudioWindowListener({
    // Served as the desktop serves a paired device (`connectDevice`).
    attach: (stream, authenticator) =>
      server.attach(stream, {
        authenticator: {
          ...authenticator,
          authenticate: (auth, client) => {
            const outcome = authenticator.authenticate(auth, client)
            return outcome.ok ? { ...outcome, grant: asDevice(outcome.grant) } : outcome
          },
          grantFor: (clientId) => {
            const grant = authenticator.grantFor(clientId)
            return grant ? asDevice(grant) : null
          },
        },
        ownWindow: false,
        ownViewFor: (grant) => grant.owner,
        pairedDevice: true,
        audited: true,
      }),
  })
  const api = {
    environmentsTicket: async (route: string) => {
      assert.equal(route, ROUTE)
      const ticket = await listener.ticket({ windowKey: 'window-1-1', origin: 'file://' })
      return { ok: true as const, url: ticket.url, token: ticket.token }
    },
  }
  configureEnvironmentStudio(api, { WebSocket: socketFromWindow() })
  ;(globalThis as { window?: unknown }).window = { api }
  cleanups.push(async () => {
    closeEnvironmentStudios(api as never)
    await server.stop(1)
    await listener.stop()
  })
  return {
    async restart() {
      await server.stop(1)
      server = serve()
    },
  }
}

const until = async (check: () => boolean, what: string) => {
  const deadline = Date.now() + 10_000
  while (!check() && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.ok(check(), what)
}

test("the owner's own device opens a shell on the paired desktop, in the chat's folder there, and drives it", async () => {
  const runtime = createFakeTerminalRuntime()
  const opened: TerminalOpenParams[] = []
  const spawn = runtime.spawnTerminal
  runtime.spawnTerminal = (viewer, params) => {
    opened.push(params)
    return spawn(viewer, params)
  }
  const desktop = await pairedDesktop(runtime, { owner: true })
  const terminals = terminalsOn(TARGET)
  let data = ''
  let replays = 0
  cleanups.push(
    terminals.onTerminalData('terminal-t1', (chunk) => (data += chunk)),
    terminals.onTerminalReplay('terminal-t1', () => (replays += 1)),
  )

  const result = await terminals.openTerminal(
    'terminal-t1',
    80,
    24,
    '/Users/dev/app',
    false,
    undefined,
    undefined,
    undefined,
    true,
    {
      kind: 'terminal',
      workspaceId: 'chat-on-desktop',
      terminalId: 't1',
      visible: true,
    },
  )
  assert.equal(result.ok, true)
  // Started in the chat's folder as that desktop spells it, under the chat's id there.
  assert.equal(opened[0]?.cwd, '/Users/dev/app')
  assert.equal(opened[0]?.workspaceId, 'chat-on-desktop')

  runtime.emit('terminal-t1', 'one ')
  await until(() => data === 'one ', 'output reaches the pane')
  assert.equal(await terminals.writeTerminal('terminal-t1', 'ls\r'), true)
  assert.deepEqual(runtime.terminals.get('terminal-t1')?.written, ['ls\r'])

  // The desktop's server restarts: the connection drops and is made again,
  // and the pane is shown again there, saying how far it got: it is sent what
  // it missed, not the whole screen over the tailnet.
  await desktop.restart()
  runtime.emit('terminal-t1', 'two ')
  await until(
    () => runtime.shown.some((shown) => shown.sessionId === 'terminal-t1' && shown.after?.offset === 4),
    'shown again on the new connection',
  )
  runtime.emit('terminal-t1', 'three')
  await until(() => data === 'one two three', 'what it missed, and the output after')
  assert.equal(replays, 0, 'not repainted')

  await terminals.closeTerminal('terminal-t1')
  assert.equal(runtime.terminals.has('terminal-t1'), false, 'closed on the desktop')
})

test('a device that is not the owner’s own is refused a shell there, in words, and nothing starts', async () => {
  const runtime = createFakeTerminalRuntime()
  await pairedDesktop(runtime, { owner: false })
  const result = await terminalsOn(TARGET).openTerminal('terminal-t2', 80, 24, '/Users/dev/app')
  assert.equal(result.ok, false)
  assert.ok(!result.ok && result.message.length > 0, 'refused in words')
  assert.equal(runtime.terminals.size, 0)
})
