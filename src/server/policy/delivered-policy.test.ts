import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { withPolicyAgentEnv, withPolicyPermissionCap } from '../../main/agent-policy'
import { DELIVERED_POLICY_ENV } from '../bootstrap/server-record'
import { DetachedStartError, readDeliveredPolicy, startDetached } from '../bootstrap/detached-start'
import { headlessServerOptions } from '../bootstrap/headless'
import type { ServerBootstrapEnvelope } from '../bootstrap/envelope'
import { startStudioServer, StudioServerStartError } from '../studio-server'
import {
  loadMachinePolicy,
  LOADED_POLICY_FILE,
  machinePolicy,
  policyInForce,
  recordLoadedPolicy,
  setMachinePolicyForTests,
} from './machine-policy'
import { ManagedPolicyError, policyFingerprint, type PolicySourceDeps } from './policy-source'

// The policy that the desktop delivers to a server that it starts, in a chat
// container, a WSL distribution or on an SSH machine: the server uses it in
// place of its own machine's, and one that cannot be applied stops it.

const DESKTOP_POLICY = {
  version: 1,
  organization: 'Acme',
  limits: {
    agents: { maxPermissionMode: 'manual', env: { codex: { CODEX_REGION: 'eu' } } },
    agentTelemetry: { enabled: false },
  },
}

/** A Linux machine that has a policy of its own, which a delivered one replaces. */
const machineWithItsOwnPolicy: PolicySourceDeps = {
  platform: 'linux',
  inspect: async () => ({ isFile: true, isSymbolicLink: false, uid: 0, mode: 0o100644 }),
  readText: async () => JSON.stringify({ version: 1, organization: 'Other', limits: {} }),
  run: async () => ({ code: 1, stdout: '' }),
  userName: () => 'dev',
}

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

test("a delivered policy replaces the machine's own, and its agent rules hold on that server", async () => {
  const loaded = await loadMachinePolicy({ packaged: true, delivered: DESKTOP_POLICY }, machineWithItsOwnPolicy)
  assert.equal(loaded.state === 'managed' && loaded.source.kind, 'delivered')
  assert.equal(machinePolicy()?.organization, 'Acme')
  assert.deepEqual(withPolicyPermissionCap({ permissionPreset: 'bypass' as const }), { permissionPreset: 'manual' })
  const env = withPolicyAgentEnv('codex', {} as Record<string, string>)
  assert.equal(env['CODEX_REGION'], 'eu')
  assert.equal(env['DISABLE_TELEMETRY'], '1')

  // Without one, the machine's own policy is read, as before.
  await loadMachinePolicy({ packaged: true }, machineWithItsOwnPolicy)
  assert.equal(machinePolicy()?.organization, 'Other')
})

test('the fingerprint of a delivered policy is the one that the desktop computed', async () => {
  const desktop = await loadMachinePolicy({ packaged: true, delivered: DESKTOP_POLICY }, machineWithItsOwnPolicy)
  assert.ok(desktop.state === 'managed')
  const fingerprint = desktop.fingerprint
  // What the desktop sends is the policy that it checked; checked again on the server, it reads the same.
  const sent = JSON.parse(JSON.stringify(policyInForce()!.document)) as unknown
  setMachinePolicyForTests({ state: 'unmanaged' })
  const server = await loadMachinePolicy({ packaged: true, delivered: sent }, machineWithItsOwnPolicy)
  assert.ok(server.state === 'managed')
  assert.equal(server.fingerprint, fingerprint)
  assert.equal(policyFingerprint(server.policy), fingerprint)
})

test('a delivered policy that is not valid stops the server, as a broken machine policy does', async () => {
  const broken = { version: 1, limits: { agents: { maxPermissionMode: 'everything' } } }
  await assert.rejects(
    loadMachinePolicy({ packaged: true, delivered: broken }, machineWithItsOwnPolicy),
    ManagedPolicyError,
  )
  const scratch = mkdtempSync(join(tmpdir(), 'se-delivered-'))
  try {
    await assert.rejects(
      startStudioServer({
        dataDir: join(scratch, 'data'),
        logsDir: join(scratch, 'logs'),
        version: '0.0.0',
        packaged: true,
        deliveredPolicy: broken,
      }),
      (error: unknown) =>
        error instanceof StudioServerStartError && /the desktop that started this server/u.test(error.message),
    )
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})

test("a headless server's envelope hands its policy to the server, and an envelope without one hands none", () => {
  const envelope = {
    v: 1,
    role: 'headless',
    dataDir: '/home/dev/data',
    logsDir: '/home/dev/logs',
    runDir: '/home/dev/data/run',
    tempDir: '/home/dev/data/tmp',
    paths: { resourcesDir: null, appPath: null, isPackaged: false, appExecPath: '/usr/bin/node' },
    app: { version: '1.0.0', buildStamp: '', channel: 'latest' },
    owner: {},
    listeners: { gateway: false, tailnet: 'off' },
    secrets: { kind: 'key-file' },
    flags: {},
  } satisfies ServerBootstrapEnvelope
  const log = () => undefined
  assert.deepEqual(headlessServerOptions({ ...envelope, policy: DESKTOP_POLICY }, log).deliveredPolicy, DESKTOP_POLICY)
  assert.ok(!('deliveredPolicy' in headlessServerOptions(envelope, log)))
})

test('start --detach reads the delivered policy from its environment, hands it to the server, and leaves it out of the rest', async () => {
  const encoded = Buffer.from(JSON.stringify(DESKTOP_POLICY), 'utf8').toString('base64url')
  const env: NodeJS.ProcessEnv = { [DELIVERED_POLICY_ENV]: encoded }
  assert.deepEqual(readDeliveredPolicy(env), DESKTOP_POLICY)
  assert.equal(env[DELIVERED_POLICY_ENV], undefined, 'the server and its agents do not inherit it')
  assert.equal(readDeliveredPolicy({ [DELIVERED_POLICY_ENV]: '' }), undefined, 'an empty line delivers nothing')
  assert.equal(readDeliveredPolicy({}), undefined)
  assert.throws(() => readDeliveredPolicy({ [DELIVERED_POLICY_ENV]: 'bm90IGpzb24' }), DetachedStartError)

  const scratch = mkdtempSync(join(tmpdir(), 'se-delivered-'))
  try {
    const launched: unknown[] = []
    const printed: string[] = []
    const start = (policyEnv: NodeJS.ProcessEnv) =>
      startDetached({
        dataDir: join(scratch, 'data'),
        logsDir: join(scratch, 'logs'),
        idleMs: null,
        startedBy: 'Studio on dev-macbook-air',
        replace: false,
        channel: 'latest',
        entry: join(scratch, 'server.cjs'),
        execPath: process.execPath,
        appDir: scratch,
        version: '1.0.0',
        env: policyEnv,
        print: (line) => printed.push(line),
        launch: async (_tree, policy) => {
          launched.push(policy)
          return { ok: true }
        },
      })
    assert.equal(await start({ [DELIVERED_POLICY_ENV]: encoded }), 0)
    assert.equal(await start({}), 0)
    assert.deepEqual(launched, [DESKTOP_POLICY, undefined])
    // One that does not read starts nothing.
    assert.equal(await start({ [DELIVERED_POLICY_ENV]: 'bm90IGpzb24' }), 1)
    assert.equal(launched.length, 2)
    assert.match(printed.at(-1) ?? '', /^@@BUILDDOG_FAIL policy /u)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})

test('a server records that its policy was delivered, so that policy show can say so', async () => {
  const scratch = mkdtempSync(join(tmpdir(), 'se-delivered-'))
  try {
    await loadMachinePolicy({ packaged: true, delivered: DESKTOP_POLICY }, machineWithItsOwnPolicy)
    await recordLoadedPolicy(scratch)
    const record = JSON.parse(readFileSync(join(scratch, LOADED_POLICY_FILE), 'utf8')) as Record<string, unknown>
    assert.equal(record['fingerprint'], policyInForce()?.fingerprint)
    assert.equal(record['delivered'], true)
  } finally {
    rmSync(scratch, { recursive: true, force: true })
  }
})
