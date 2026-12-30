import { removeTestFolder, testDatabaseAt } from '../../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { setMachinePolicyForTests } from '../../../server/policy/machine-policy'
import { createIntegrationLedger, INTEGRATION_LEDGER_FILE } from '../../integrations/ledger'
import { createTailnetRemoteService } from './tailnet-service'
import { tailnetShareRecord, withdrawRecordedShares } from './tailnet-share-record'
import { createTailnetShareService, tailnetShareLedgerWrite } from './tailnet-share-service'
import type { TailscaleServeDeps } from './tailscale-serve'
import { writeTailnetSettings } from './tailnet-settings'

// Remote control under a managed policy that switches it off: the listener
// does not start, nothing pairs or is shared, and the devices paired before
// are forgotten when the service starts.

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

const managed = (enabled: boolean) =>
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { remoteControl: { enabled } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })

function freePort(): Promise<number> {
  return new Promise((resolve) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => resolve(typeof address === 'object' && address ? address.port : 0))
    })
  })
}

function service(dir: string, extra: Partial<Parameters<typeof createTailnetRemoteService>[0]> = {}) {
  return createTailnetRemoteService({
    resolveUserDataDir: () => dir,
    database: testDatabaseAt(dir),
    serverName: 'builddog',
    serverVersion: '9.9.9',
    resolveTools: () => [],
    isMutation: () => false,
    resolveBindAddress: () => '127.0.0.1',
    withdrawStaleHttps: async () => undefined,
    ...extra,
  })
}

test('with remote control switched off, the listener stays down and the paired devices are forgotten', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tailnet-policy-'))
  writeTailnetSettings(dir, { enabled: true, port: await freePort(), notifications: true })
  const before = service(dir)
  try {
    assert.equal((await before.initialize()).running, true)
    assert.ok(before.grantReverseDevice({ machineName: 'mac-mini', scopes: ['machine:operate'] }))
    assert.equal(before.getStatus().devices.length, 1)
  } finally {
    await before.shutdown()
  }

  managed(false)
  const after = service(dir)
  try {
    const status = await after.initialize()
    assert.equal(status.running, false)
    assert.equal(status.enabled, false)
    assert.equal(status.devices.length, 0)
    await assert.rejects(after.setEnabled(true), /Acme has turned off remote control/u)
    await assert.rejects(after.setHttps(true), /Acme/u)
    assert.throws(() => after.offerPairing(), /Acme/u)
    // Turning things off is always allowed.
    assert.equal((await after.setEnabled(false)).enabled, false)
  } finally {
    await after.shutdown()
    await removeTestFolder(dir)
  }
})

test('with remote control switched off, no port is shared on the tailnet', async () => {
  managed(false)
  let asked = false
  const shares = createTailnetShareService({
    read: async () => {
      asked = true
      return null
    },
  })
  const answer = await shares.share(5173)
  assert.equal(answer.ok, false)
  assert.match(!answer.ok ? answer.message : '', /Acme has turned off remote control/u)
  assert.equal(asked, true, 'the status is still read, so that the caller sees what is shared')
})

test('a policy that leaves remote control on changes nothing', async () => {
  managed(true)
  const dir = mkdtempSync(join(tmpdir(), 'tailnet-policy-on-'))
  writeTailnetSettings(dir, { enabled: true, port: await freePort(), notifications: true })
  const remote = service(dir)
  try {
    assert.equal((await remote.initialize()).running, true)
    assert.ok(remote.offerPairing().token)
  } finally {
    await remote.shutdown()
    await removeTestFolder(dir)
  }
})

/** Tailscale's own state, held here: which HTTPS port points at which local port. Never runs the real command. */
function standInTailscale(served: Map<number, number>) {
  const state = { served, answers: true, refuses: false, turnedOff: [] as number[] }
  const deps: TailscaleServeDeps = {
    read: async (args) => {
      if (!state.answers) return null
      if (args[0] !== 'serve')
        return JSON.stringify({
          BackendState: 'Running',
          Self: {
            ID: 'self',
            DNSName: 'mac-mini.tail1234.ts.net.',
            HostName: 'mac-mini',
            TailscaleIPs: ['100.64.0.1'],
          },
          Peer: {},
        })
      return JSON.stringify({
        Web: Object.fromEntries(
          [...state.served].map(([servePort, localPort]) => [
            `mac-mini.tail1234.ts.net:${servePort}`,
            { Handlers: { '/': { Proxy: `http://localhost:${localPort}` } } },
          ]),
        ),
      })
    },
    run: async (args) => {
      if (state.refuses) return { ok: false, stdout: '', stderr: 'permission denied', timedOut: false }
      const port = Number(args.find((arg) => arg.startsWith('--https='))!.slice('--https='.length))
      if (args.includes('off')) {
        state.turnedOff.push(port)
        state.served.delete(port)
      } else state.served.set(port, Number(args.at(-1)!.split(':').pop()))
      return { ok: true, stdout: '' }
    },
  }
  return { state, deps }
}

test('a start with remote control switched off withdraws the dev servers shared before, and nobody else’s', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tailnet-policy-shares-'))
  const tailscale = standInTailscale(new Map([[443, 8471]]))
  const shares = createTailnetShareService(tailscale.deps, tailnetShareRecord(dir))
  const ours = await shares.share(5173)
  const movedByHand = await shares.share(3000)
  assert.ok(ours.ok && ours.share && movedByHand.ok && movedByHand.share)
  tailscale.state.served.set(movedByHand.share.servePort, 4000)

  managed(false)
  const said: string[] = []
  const start = () => withdrawRecordedShares({ dataDir: dir, deps: tailscale.deps, log: (line) => said.push(line) })

  // Tailscale does not answer, then refuses: the share stays listed each time.
  tailscale.state.answers = false
  await start()
  tailscale.state.answers = true
  tailscale.state.refuses = true
  await start()
  assert.equal(tailscale.state.served.get(ours.share.servePort), 5173)
  assert.ok(said.length >= 2 && said.every((line) => line.includes('the next start tries again')), said.join('\n'))

  tailscale.state.refuses = false
  await start()
  assert.deepEqual(tailscale.state.turnedOff, [ours.share.servePort])
  assert.deepEqual(
    [...tailscale.state.served],
    [
      [443, 8471],
      [movedByHand.share.servePort, 4000],
    ],
  )
  assert.deepEqual(await tailnetShareRecord(dir).list(), [])
  await removeTestFolder(dir)
})

test('a share that an earlier build listed in the shell’s ledger is withdrawn, and that file is left alone', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tailnet-policy-ledger-'))
  const shell = createIntegrationLedger({ path: join(dir, INTEGRATION_LEDGER_FILE) })
  await shell.record([tailnetShareLedgerWrite(8443, 5173)])
  const before = readFileSync(join(dir, INTEGRATION_LEDGER_FILE), 'utf8')
  const tailscale = standInTailscale(new Map([[8443, 5173]]))
  await withdrawRecordedShares({ dataDir: dir, deps: tailscale.deps })
  assert.deepEqual(tailscale.state.turnedOff, [8443])
  assert.equal(readFileSync(join(dir, INTEGRATION_LEDGER_FILE), 'utf8'), before)
  await removeTestFolder(dir)
})

test('shares are withdrawn only under a policy that refuses remote control, and a failure does not stop the start', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tailnet-policy-start-'))
  let withdrawn = 0
  const said: string[] = []
  const start = async () => {
    const remote = service(dir, {
      withdrawShares: async () => {
        withdrawn += 1
        throw new Error('no tailscale here')
      },
      log: (line) => said.push(line),
    })
    try {
      return await remote.initialize()
    } finally {
      await remote.shutdown()
    }
  }
  managed(true)
  await start()
  assert.equal(withdrawn, 0)
  managed(false)
  assert.equal((await start()).running, false)
  assert.equal(withdrawn, 1)
  assert.ok(said.some((line) => line.includes('no tailscale here')))
  await removeTestFolder(dir)
})
