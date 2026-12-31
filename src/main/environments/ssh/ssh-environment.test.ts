// One SSH machine's state machine, with a plain `sh -s` in a home of its own
// standing in for `ssh build-box sh -s`: the real connect script, the real
// server tree and the real relay. ssh's own failures are played by a stand-in
// that prints what ssh prints and exits 255. The same against a container's
// sshd is in ssh-environment.docker.test.ts.

import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { hostname, tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { WSL_NODE_VERSION } from '../../hosts/wsl-node-runtime'
import { DEFAULT_SSH_ENVIRONMENT_SETTINGS, type SshEnvironmentSettings } from '../../../shared/ssh-environments'
import {
  DEFAULT_TIMING,
  installFailureWords,
  serverNotAnsweringWords,
  SshEnvironment,
  type SshEnvironmentDeps,
} from './ssh-environment'
import { serverTreeDigest } from './ssh-install'
import type { SessionProcess } from './ssh-session'
import { setMachinePolicyForTests } from '../../../server/policy/machine-policy'
import { policyFingerprint } from '../../../server/policy/policy-source'
import type { ManagedPolicy } from '../../../shared/policy/policy-schema'

const ROOT = join(__dirname, '..', '..', '..', '..')
const VERSION = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version

let scratch = ''
let tree = ''
let digest = ''
const pids = new Set<number>()
beforeAll(() => {
  scratch = mkdtempSync(join(tmpdir(), 'se-sshe-'))
  tree = join(scratch, 'tree')
  execFileSync(process.execPath, [join(ROOT, 'scripts', 'build-server.mjs'), '--wsl', '--out-dir', tree], {
    cwd: ROOT,
    stdio: 'pipe',
  })
  digest = serverTreeDigest(tree)
})
afterAll(() => {
  for (const pid of pids) {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {
      // Gone.
    }
  }
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

const fakeNode = Buffer.from(
  `#!/bin/sh\nif [ "$1" = "--version" ]; then echo ${WSL_NODE_VERSION}; exit 0; fi\nexec '${process.execPath}' "$@"\n`,
)

type Harness = {
  env: SshEnvironment
  spawned: Array<{ interactive: boolean; child: SessionProcess }>
  changes: string[]
  environmentIds: string[]
  settings: SshEnvironmentSettings
}

function harness(
  home: string,
  overrides: Partial<SshEnvironmentDeps> & { spawnWith?: (interactive: boolean) => SessionProcess | undefined } = {},
): Harness {
  const spawned: Harness['spawned'] = []
  const changes: string[] = []
  const environmentIds: string[] = []
  const settings: SshEnvironmentSettings = { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS, keepRunning: true }
  const env: SshEnvironment = new SshEnvironment({
    id: 'e1',
    label: () => 'build-box',
    settings: () => settings,
    spawn: ({ interactive }) => {
      const child =
        overrides.spawnWith?.(interactive) ??
        (spawn('sh', ['-c', 'echo "Welcome to build-box"; exec sh -s'], {
          cwd: home,
          env: { PATH: process.env.PATH, HOME: home, SHELL: '/bin/sh' },
          stdio: ['pipe', 'pipe', 'pipe'],
        }) as unknown as SessionProcess)
      spawned.push({ interactive, child })
      return child
    },
    app: { version: VERSION, channel: 'latest' },
    dataName: 'data',
    startedBy: 'Studio on dev-macbook-air',
    serverTree: () => ({ dir: tree, digest }),
    nodeBinary: async () => ({ binary: fakeNode }),
    onChange: () => changes.push(`${env.summary().state}: ${env.summary().stateText}`),
    onEnvironmentId: (id) => environmentIds.push(id),
    timing: { backoff: { baseMs: 50, maxMs: 200 }, giveUpMs: 60_000, livenessMs: 500 },
    ...overrides,
  })
  return { env, spawned, changes, environmentIds, settings }
}

const until = async (check: () => boolean, ms: number) => {
  const end = Date.now() + ms
  while (Date.now() < end && !check()) await new Promise((resolve) => setTimeout(resolve, 50))
  return check()
}

test('connect: installed, started, connected; a second client attaches; a lost session comes back on its own', async () => {
  const home = join(scratch, 'one')
  mkdirSync(home)
  const first = harness(home)
  // Two triggers at once run one bootstrap.
  const [a, b] = await Promise.all([
    first.env.connect({ interactive: true }),
    first.env.connect({ interactive: false }),
  ])
  assert.equal(a, b)
  assert.equal(first.env.summary().state, 'connected')
  assert.equal(first.env.summary().stateText, 'Connected')
  assert.equal(first.env.summary().server?.version, VERSION)
  assert.ok(first.changes.some((line) => line.startsWith('installing: Installing the BuildDog server…')))
  assert.ok(first.changes.some((line) => line.startsWith('starting: Starting the BuildDog server on build-box')))
  assert.equal(first.spawned.length, 2, 'an install is one session, the start another')
  assert.ok(
    first.spawned.every((entry) => entry.interactive),
    'the person asked: ssh may ask them',
  )
  assert.equal(first.environmentIds.length, 1)
  assert.ok((await a.owner.request('conversation.list', {})).conversations)
  const record = JSON.parse(
    readFileSync(join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json'), 'utf8'),
  ) as { pid: number }
  pids.add(record.pid)

  // Another desktop of the same version attaches to the same server.
  const second = harness(home)
  await second.env.connect({ interactive: true })
  assert.ok(!second.changes.some((line) => line.startsWith('starting:')))
  assert.equal(second.spawned.length, 1)

  // The session dies (a dropped network): reconnects in the background, BatchMode, same server.
  const beforeDrop = first.spawned.length
  first.spawned.at(-1)!.child.kill()
  assert.ok(await until(() => first.env.summary().state === 'reconnecting', 5_000))
  assert.match(first.env.summary().stateText, /Reconnecting to build-box, last reached/u)
  // A chat asking meanwhile joins the reconnect rather than starting its own.
  const joined = await Promise.all([
    first.env.connect({ interactive: false }),
    first.env.connect({ interactive: false }),
  ])
  assert.equal(joined[0], joined[1])
  assert.equal(first.env.summary().state, 'connected', first.changes.join('\n'))
  assert.equal(first.spawned.length, beforeDrop + 1, 'one session for the reconnect, however many asked')
  assert.equal(first.spawned.at(-1)!.interactive, false, 'a background reconnect never prompts')
  const after = JSON.parse(
    readFileSync(join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json'), 'utf8'),
  ) as { pid: number }
  assert.equal(after.pid, record.pid, 'the server outlived the session')

  // Wake with a session that answers (a screen unlocked): it is kept, and no ssh runs.
  const sessions = first.spawned.length
  first.env.wake()
  await new Promise((resolve) => setTimeout(resolve, 1_000))
  assert.equal(first.spawned.length, sessions, 'a session that answers is not restarted')
  assert.equal(first.env.summary().state, 'connected')
  // Wake with a session that stopped answering (a socket that died asleep): it is restarted.
  first.spawned.at(-1)!.child.stdout.pause()
  first.env.wake()
  assert.ok(await until(() => first.spawned.length > sessions && first.env.summary().state === 'connected', 30_000))

  // Disconnect leaves the server running; stop drains it.
  second.env.disconnect()
  assert.ok(await until(() => second.env.summary().state === 'idle', 5_000))
  first.env.disconnect()
  await first.env.stopServer()
  assert.match(first.env.summary().stateText, /The BuildDog server on build-box is stopped/u)
  assert.ok(
    await until(() => {
      try {
        process.kill(record.pid, 0)
        return false
      } catch {
        return true
      }
    }, 20_000),
  )
})

test("an SSH machine's server runs under the desktop's managed policy: none delivered without one, and started again when the desktop has one", async () => {
  const home = join(scratch, 'policy')
  mkdirSync(home)
  const recordPath = join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json')
  const readRecord = () => JSON.parse(readFileSync(recordPath, 'utf8')) as { pid: number; policy?: string | null }

  // A desktop with no policy delivers none: the server runs under its own machine's, which here is none.
  const unmanaged = harness(home)
  const plain = await unmanaged.env.connect({ interactive: true })
  assert.equal(plain.owner.welcome.policy, undefined)
  const first = readRecord()
  pids.add(first.pid)
  assert.equal(first.policy, null)
  unmanaged.env.disconnect()

  // A desktop with a policy does not use that server: it starts it again with the policy.
  const policy: ManagedPolicy = {
    version: 1,
    organization: 'Acme',
    limits: { agents: { maxPermissionMode: 'manual' } },
  }
  const fingerprint = policyFingerprint(policy)
  setMachinePolicyForTests({
    state: 'managed',
    policy,
    source: { kind: 'development-file', location: '/Users/dev/policy.json' },
    fingerprint,
  })
  try {
    const managed = harness(home)
    const governed = await managed.env.connect({ interactive: true })
    assert.ok(
      managed.changes.some((line) => line.includes("to use your organisation's policy…")),
      managed.changes.join('\n'),
    )
    assert.equal(governed.owner.welcome.policy?.fingerprint, fingerprint)
    const second = readRecord()
    pids.add(second.pid)
    assert.notEqual(second.pid, first.pid)
    assert.equal(second.policy, fingerprint)

    // The next connect finds it under the policy, and attaches.
    managed.env.disconnect()
    const again = harness(home)
    await again.env.connect({ interactive: true })
    assert.ok(!again.changes.some((line) => line.startsWith('upgrading:') || line.startsWith('starting:')))
    assert.equal(readRecord().pid, second.pid)
    again.env.disconnect()

    // The organisation withdraws the policy, and the desktop starts again without one. Another desktop
    // that shares the machine leaves the server alone, and the desktop that started it starts it again.
    setMachinePolicyForTests({ state: 'unmanaged' })
    const other = harness(home, { startedBy: 'BuildDog on other-mac' })
    await other.env.connect({ interactive: true })
    assert.equal(readRecord().pid, second.pid)
    other.env.disconnect()
    const withdrawn = harness(home)
    const free = await withdrawn.env.connect({ interactive: true })
    assert.equal(free.owner.welcome.policy, undefined)
    assert.ok(
      withdrawn.changes.some((line) => line.includes("without your organisation's policy…")),
      withdrawn.changes.join('\n'),
    )
    const third = readRecord()
    pids.add(third.pid)
    assert.notEqual(third.pid, second.pid)
    assert.equal(third.policy, null)
    withdrawn.env.disconnect()
    await withdrawn.env.stopServer()
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test('a desktop with no policy starts a server again without one only once, and then uses the one that it finds', async () => {
  const home = join(scratch, 'withdrawn-shared')
  mkdirSync(home)
  const recordPath = join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json')
  const readRecord = () => JSON.parse(readFileSync(recordPath, 'utf8')) as { pid: number; policy?: string | null }
  const document: ManagedPolicy = { version: 1, organization: 'Acme' }
  const policy = { document, fingerprint: policyFingerprint(document) }
  // Two desktops with the same computer name, so that neither can tell the other's server from its own.
  const managed = harness(home, { policy: () => policy })
  const free = harness(home, { policy: () => null })
  await managed.env.connect({ interactive: true })
  pids.add(readRecord().pid)
  managed.env.rest()
  await free.env.connect({ interactive: false })
  pids.add(readRecord().pid)
  assert.equal(readRecord().policy, null)
  free.env.rest()
  await managed.env.connect({ interactive: false })
  const settled = readRecord()
  pids.add(settled.pid)
  assert.equal(settled.policy, policy.fingerprint)
  await free.env.connect({ interactive: false })
  assert.equal(readRecord().pid, settled.pid, 'it is not started again a second time')
  assert.equal(free.env.summary().state, 'connected')
  free.env.disconnect()
  managed.env.disconnect()
  await managed.env.stopServer()
})

test("two desktops with different policies on one machine do not keep replacing each other's server", async () => {
  const home = join(scratch, 'two-policies')
  mkdirSync(home)
  const recordPath = join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json')
  const readRecord = () => JSON.parse(readFileSync(recordPath, 'utf8')) as { pid: number; policy?: string | null }
  const policyOf = (organization: string) => {
    const document: ManagedPolicy = { version: 1, organization, limits: { agents: { maxPermissionMode: 'manual' } } }
    return { document, fingerprint: policyFingerprint(document) }
  }
  const [first, second] = [policyOf('Acme'), policyOf('Acme, rolled out')]
  const a = harness(home, { policy: () => first })
  const b = harness(home, { policy: () => second })
  const restarts = () =>
    [...a.changes, ...b.changes].filter((line) => line.includes("to use your organisation's policy…")).length

  // Each desktop's reconnect is played in turn (`rest` lets a session go with
  // no reconnect of its own), so that one desktop's restart never races the
  // other's probe.
  // A starts the server under its policy. B finds it under another and, the
  // first time, starts it again under its own. So does A, the first time.
  await a.env.connect({ interactive: true })
  pids.add(readRecord().pid)
  a.env.rest()
  await b.env.connect({ interactive: false })
  pids.add(readRecord().pid)
  assert.equal(readRecord().policy, second.fingerprint)
  b.env.rest()
  await a.env.connect({ interactive: false })
  const settled = readRecord()
  pids.add(settled.pid)
  assert.equal(settled.policy, first.fingerprint)
  assert.equal(restarts(), 2)

  // B, which has replaced it once already, does not replace it again on its
  // own: it stops, says why, and waits for the person.
  await assert.rejects(
    b.env.connect({ interactive: false }),
    /doesn't use the policy that your organisation set for this desktop/u,
  )
  assert.equal(b.env.summary().state, 'failed')
  assert.equal(b.env.summary().action, 'connect')
  assert.equal(readRecord().pid, settled.pid, 'the server that A uses is left alone')
  assert.equal(a.env.summary().state, 'connected')

  // The person's own Connect still starts it again under this desktop's
  // policy, and A, which has replaced it once too, then waits as B did.
  a.env.rest()
  await b.env.connect({ interactive: true })
  pids.add(readRecord().pid)
  assert.equal(readRecord().policy, second.fingerprint)
  await assert.rejects(
    a.env.connect({ interactive: false }),
    /doesn't use the policy that your organisation set for this desktop/u,
  )
  assert.equal(restarts(), 3)
  a.env.disconnect()
  b.env.disconnect()
  await b.env.stopServer()
})

test('a server that stays hung is not replaced, and the machine says so in words until it answers', async () => {
  const home = join(scratch, 'hung')
  mkdirSync(home)
  const said: string[] = []
  const machine = harness(home, {
    timing: { backoff: { baseMs: 50, maxMs: 200 }, giveUpMs: 60_000, livenessMs: 500, pingMs: 500, handshakeMs: 1_500 },
    log: (line) => said.push(line),
  })
  const serverPid = () =>
    (
      JSON.parse(readFileSync(join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json'), 'utf8')) as {
        pid: number
      }
    ).pid
  await machine.env.connect({ interactive: true })
  const hung = serverPid()
  pids.add(hung)
  const words = serverNotAnsweringWords('build-box')
  assert.equal(
    words,
    'The BuildDog server on build-box is running but not answering. Stop it there, or restart build-box.',
  )

  // Stopped, and left stopped: alive to the probe, so each try attaches to it
  // again and hears nothing. The machine says what will help, not only that it
  // is reconnecting.
  process.kill(hung, 'SIGSTOP')
  try {
    assert.ok(
      await until(() => machine.env.summary().stateText === `${words} BuildDog keeps trying.`, 20_000),
      machine.changes.join('\n'),
    )
    assert.equal(machine.env.summary().state, 'reconnecting')
    assert.equal(machine.env.current(), null)
    assert.ok(
      said.some((line) => line.startsWith(`${words} (attached;`)),
      said.join('\n'),
    )
    // A chat asking meanwhile is told the same words.
    await assert.rejects(machine.env.connect({ interactive: false }), { message: words })
    // It keeps saying so on the next tries, and the server is never replaced under it.
    const tries = machine.spawned.length
    assert.ok(await until(() => machine.spawned.length > tries + 1, 20_000), 'it keeps trying')
    assert.equal(machine.env.summary().stateText, `${words} BuildDog keeps trying.`)
    assert.equal(serverPid(), hung)
  } finally {
    process.kill(hung, 'SIGCONT')
  }
  // Answering again, the same server is reached and the words go.
  assert.ok(
    await until(() => machine.env.summary().state === 'connected' && machine.env.current() !== null, 30_000),
    machine.changes.join('\n'),
  )
  assert.equal(machine.env.summary().stateText, 'Connected')
  assert.equal(serverPid(), hung)
  machine.env.disconnect()
  await machine.env.stopServer().catch(() => undefined)
})

test('the server dying or hanging under a live SSH session is noticed by its own connection, and the server started again', async () => {
  const home = join(scratch, 'liveness')
  mkdirSync(home)
  const lost: string[] = []
  const machine = harness(home, {
    timing: { backoff: { baseMs: 50, maxMs: 200 }, giveUpMs: 60_000, livenessMs: 500, pingMs: 500 },
    log: (line) => lost.push(line),
  })
  const serverPid = () =>
    (
      JSON.parse(readFileSync(join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json'), 'utf8')) as {
        pid: number
      }
    ).pid
  const first = await machine.env.connect({ interactive: true })
  const killed = serverPid()
  pids.add(killed)
  const sessions = machine.spawned.length

  // Killed: its connections end while the session (and the relay in it) live on.
  process.kill(killed, 'SIGKILL')
  assert.ok(
    await until(() => machine.env.summary().state !== 'connected' || machine.env.current() !== first, 5_000),
    'the machine still reads Connected over a dead server',
  )
  assert.ok(
    lost.some((line) => /The connection to build-box was lost \(The BuildDog server on build-box/u.test(line)),
    lost.join('\n'),
  )
  assert.ok(
    await until(() => machine.env.summary().state === 'connected' && machine.env.current() !== null, 30_000),
    machine.changes.join('\n'),
  )
  const restarted = serverPid()
  pids.add(restarted)
  assert.notEqual(restarted, killed, 'the reconnect started the server again')
  assert.ok(machine.spawned.length > sessions, 'a new session brought it back')
  assert.equal(machine.spawned.at(-1)!.interactive, false, 'a background reconnect never prompts')

  // Hung (stopped, its socket still open): the pings go unanswered and it is lost all the same.
  const second = machine.env.current()!
  process.kill(restarted, 'SIGSTOP')
  try {
    assert.ok(
      await until(() => machine.env.current() !== second, 5_000),
      `a server that does not answer was kept: ${machine.env.summary().stateText}`,
    )
  } finally {
    process.kill(restarted, 'SIGCONT')
  }
  assert.ok(
    await until(() => machine.env.summary().state === 'connected' && machine.env.current() !== null, 30_000),
    machine.changes.join('\n'),
  )
  machine.env.disconnect()
  await machine.env.stopServer().catch(() => undefined)
})

test('a newer server on the machine is left alone: version-blocked, in words', async () => {
  const home = join(scratch, 'newer')
  const run = join(home, '.local', 'share', 'builddog', 'data', 'run')
  mkdirSync(run, { recursive: true, mode: 0o700 })
  // A live holder of the run lock (this test process) with a newer record.
  writeFileSync(
    join(run, 'studio.lock'),
    JSON.stringify({ role: 'server', pid: process.pid, hostname: hostname(), startedAt: '', token: 't' }),
  )
  writeFileSync(
    join(run, 'server.json'),
    JSON.stringify({
      v: 1,
      pid: process.pid,
      version: '99.0.0',
      origin: 'bootstrap',
      hostId: 'x',
      socketPath: '/nowhere.sock',
    }),
  )
  const machine = harness(home)
  await assert.rejects(machine.env.connect({ interactive: true }))
  assert.equal(machine.env.summary().state, 'version-blocked')
  assert.match(
    machine.env.summary().stateText,
    /build-box runs BuildDog server 99\.0\.0; this app is .* Update this app/u,
  )
  assert.equal(machine.env.summary().action, null)
  assert.equal(readFileSync(join(run, 'server.json'), 'utf8').includes('99.0.0'), true, 'never replaced')
})

test('an update that failed before is not tried again on its own: the row says what failed and offers Retry', async () => {
  const home = join(scratch, 'failed-update')
  const run = join(home, '.local', 'share', 'builddog', 'data', 'run')
  mkdirSync(run, { recursive: true, mode: 0o700 })
  // The previous server runs again (this test process holds its lock, so
  // nothing here may replace it), and its update to this version failed.
  writeFileSync(
    join(run, 'studio.lock'),
    JSON.stringify({ role: 'server', pid: process.pid, hostname: hostname(), startedAt: '', token: 't' }),
  )
  writeFileSync(
    join(run, 'server.json'),
    JSON.stringify({
      v: 1,
      pid: process.pid,
      version: '0.0.1',
      origin: 'bootstrap',
      protocolVersion: 1,
      minProtocolVersion: 1,
      hostId: 'x',
      socketPath: '/nowhere.sock',
    }),
  )
  writeFileSync(
    join(run, 'update-failed.json'),
    JSON.stringify({ from: '0.0.1', to: VERSION, at: 1, reason: 'The Studio server did not become ready. EADDRINUSE' }),
  )
  const machine = harness(home)
  await assert.rejects(machine.env.connect({ interactive: true }))
  const summary = machine.env.summary()
  assert.equal(summary.state, 'version-blocked')
  assert.equal(
    summary.stateText,
    `Updating the BuildDog server on build-box to ${VERSION} failed, so 0.0.1 runs again: The Studio server did not become ready. EADDRINUSE`,
  )
  assert.equal(summary.action, 'retry-update')
  // The window its record said is kept for the machine list's compatibility.
  assert.deepEqual(summary.protocol, { protocolVersion: 1, minProtocolVersion: 1 })
})

test('Disconnect and Stop server hold until the person connects again; nothing in the background undoes them', async () => {
  const home = join(scratch, 'held')
  mkdirSync(home)
  const machine = harness(home)
  await machine.env.connect({ interactive: true })
  const serverJson = join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json')
  const record = JSON.parse(readFileSync(serverJson, 'utf8')) as { pid: number }
  pids.add(record.pid)
  machine.env.disconnect()
  assert.ok(await until(() => machine.env.summary().state === 'idle', 5_000))
  const sessions = machine.spawned.length
  // A chat asking in the background is told, and no ssh runs.
  await assert.rejects(machine.env.connect({ interactive: false }), /was disconnected in Settings/u)
  assert.equal(machine.spawned.length, sessions)
  // The person connects: background callers may use it again.
  await machine.env.connect({ interactive: true })
  await machine.env.connect({ interactive: false })

  // Stop server, with a chat asking while it runs: the stop is not undone.
  const stopping = machine.env.stopServer()
  const meanwhile = assert.rejects(machine.env.connect({ interactive: false }), /was disconnected in Settings/u)
  await stopping
  await meanwhile
  await assert.rejects(machine.env.connect({ interactive: false }), /was disconnected in Settings/u)
  assert.ok(
    await until(() => {
      try {
        process.kill(record.pid, 0)
        return false
      } catch {
        return true
      }
    }, 20_000),
    'the server stayed stopped',
  )
  assert.match(machine.env.summary().stateText, /is stopped/u)
}, 120_000)

test('Stop server never signals the pid in a lock another machine holds', async () => {
  const home = join(scratch, 'shared-home')
  const run = join(home, '.local', 'share', 'builddog', 'data', 'run')
  mkdirSync(run, { recursive: true, mode: 0o700 })
  // A home shared over NFS: the lock is another machine's, and its pid here is someone else's process.
  const bystander = spawn('sleep', ['30'], { stdio: 'ignore' })
  pids.add(bystander.pid!)
  writeFileSync(
    join(run, 'studio.lock'),
    JSON.stringify({ role: 'server', pid: bystander.pid, hostname: 'other-box', startedAt: '', token: 't' }),
  )
  writeFileSync(
    join(run, 'server.json'),
    JSON.stringify({ v: 1, pid: bystander.pid, version: VERSION, origin: 'bootstrap', hostId: 'x' }),
  )
  const machine = harness(home)
  await assert.rejects(machine.env.stopServer(), /runs on other-box, not build-box/u)
  assert.equal(machine.env.summary().state, 'failed')
  await new Promise((resolve) => setTimeout(resolve, 200))
  assert.equal(bystander.exitCode, null, 'still running')
  assert.equal(bystander.signalCode, null)
  bystander.kill('SIGKILL')
})

/** A stand-in for ssh that fails as ssh does: its words on stderr, exit 255. */
function failingSsh(stderr: string): (interactive: boolean) => SessionProcess {
  return () =>
    spawn('sh', ['-c', `cat >/dev/null & printf '%s\\n' '${stderr}' >&2; exit 255`], {
      stdio: ['pipe', 'pipe', 'pipe'],
    }) as unknown as SessionProcess
}

test("ssh's failures become the machine's state in words; a reconnect that needs a prompt stops and says so", async () => {
  const refused = harness(scratch, {
    spawnWith: failingSsh('ssh: connect to host 127.0.0.1 port 2222: Connection refused'),
  })
  await assert.rejects(refused.env.connect({ interactive: true }))
  assert.equal(refused.env.summary().state, 'failed')
  assert.match(refused.env.summary().stateText, /build-box didn't accept the connection/u)
  assert.equal(refused.env.summary().action, 'connect')

  const changed = harness(scratch, {
    spawnWith: failingSsh(
      '@@@ WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED! @@@\nOffending ED25519 key in /Users/dev/.ssh/known_hosts:3\nHost key for build-box has changed and you have requested strict checking.\nHost key verification failed.',
    ),
  })
  await assert.rejects(changed.env.connect({ interactive: true }))
  assert.match(changed.env.summary().stateText, /host key has changed .* ssh-keygen -R build-box/u)

  const batch = harness(scratch, { spawnWith: failingSsh('dev@build-box: Permission denied (publickey,password).') })
  await assert.rejects(batch.env.connect({ interactive: false }))
  assert.equal(batch.env.summary().state, 'needs-sign-in')
  assert.equal(batch.env.summary().stateText, 'build-box needs you to sign in.')
  // Nothing in the background tries again until the person connects.
  const spawnedBefore = batch.spawned.length
  await assert.rejects(batch.env.connect({ interactive: false }), /needs you to sign in/u)
  assert.equal(batch.spawned.length, spawnedBefore)

  // A failure the person saw is not retried by every background caller (a view polling git).
  const refusedBefore = refused.spawned.length
  for (let poll = 0; poll < 3; poll++)
    await assert.rejects(refused.env.connect({ interactive: false }), /build-box didn't accept the connection/u)
  assert.equal(refused.spawned.length, refusedBefore, 'no ssh ran for them')
  await assert.rejects(refused.env.connect({ interactive: true }))
  assert.equal(refused.spawned.length, refusedBefore + 1, 'Connect in Settings still tries')
})

test('a machine Studio cannot run on is named, and nothing is installed there', async () => {
  const probe = [
    '@@BUILDDOG_PROBE proto=1',
    '@@BUILDDOG_PROBE os=Linux',
    '@@BUILDDOG_PROBE machine=x86_64',
    '@@BUILDDOG_PROBE libc=musl',
    '@@BUILDDOG_PROBE writable=1',
    '@@BUILDDOG_PROBE exec=1',
    '@@BUILDDOG_PROBE end=1',
    '@@BUILDDOG_SEND',
  ].join('\\n')
  const alpine = harness(scratch, {
    spawnWith: () =>
      spawn('sh', ['-c', `cat >/dev/null & printf '${probe}\\n'; sleep 5`], {
        stdio: ['pipe', 'pipe', 'pipe'],
      }) as unknown as SessionProcess,
  })
  await assert.rejects(alpine.env.connect({ interactive: true }))
  assert.equal(alpine.env.summary().state, 'unsupported')
  assert.match(alpine.env.summary().stateText, /uses musl \(as Alpine does\)/u)
})

test('a wake tries again: time asleep is not counted, a machine shown Disconnected reconnects, what the person holds stays held', async () => {
  const home = join(scratch, 'woke')
  mkdirSync(home)
  let skew = 0
  let refuse = false
  const refusing = failingSsh('ssh: connect to host 127.0.0.1 port 2222: Connection refused')
  const machine = harness(home, {
    now: () => Date.now() + skew,
    spawnWith: (interactive) => (refuse ? refusing(interactive) : undefined),
    timing: { backoff: { baseMs: 50, maxMs: 200 }, giveUpMs: 2_000, disconnectedRetryMs: 1_000, livenessMs: 500 },
  })
  await machine.env.connect({ interactive: true })
  const record = JSON.parse(
    readFileSync(join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json'), 'utf8'),
  ) as { pid: number }
  pids.add(record.pid)

  // The network drops, then the lid closes for longer than the give-up window.
  refuse = true
  machine.spawned.at(-1)!.child.kill()
  assert.ok(await until(() => machine.env.summary().state === 'reconnecting', 5_000))
  skew += 10 * 60_000
  machine.env.wake()
  // The wake's first try fails (the Wi-Fi is not back yet): the machine keeps trying.
  const tried = machine.spawned.length
  assert.ok(await until(() => machine.spawned.length > tried + 1, 5_000))
  assert.equal(machine.env.summary().state, 'reconnecting', machine.changes.join('\n'))

  // Ten minutes awake and failing: it is shown Disconnected, and background callers are told.
  assert.ok(await until(() => machine.env.summary().state === 'disconnected', 10_000))
  await assert.rejects(machine.env.connect({ interactive: false }), /Disconnected from build-box/u)
  // The network comes back: the online check wakes it, and it reconnects on its own.
  refuse = false
  const beforeWake = machine.changes.length
  machine.env.wake()
  assert.ok(await until(() => machine.env.summary().state === 'connected', 30_000), machine.changes.join('\n'))
  assert.equal(machine.spawned.at(-1)!.interactive, false, 'a reconnect after a wake never prompts')
  assert.ok(
    machine.changes.slice(beforeWake).some((line) => line.startsWith('reconnecting')),
    'the try a wake makes says so',
  )

  // Disconnected is not a give-up: with no wake at all, it keeps trying, more
  // slowly and without its row flickering back to Reconnecting, and comes back.
  refuse = true
  machine.spawned.at(-1)!.child.kill()
  assert.ok(await until(() => machine.env.summary().state === 'disconnected', 10_000), machine.changes.join('\n'))
  const shownDisconnected = machine.changes.length
  const triedBefore = machine.spawned.length
  assert.ok(await until(() => machine.spawned.length > triedBefore, 5_000), 'still tried while Disconnected')
  refuse = false
  assert.ok(await until(() => machine.env.summary().state === 'connected', 30_000), machine.changes.join('\n'))
  assert.ok(
    machine.changes.slice(shownDisconnected).every((line) => !line.startsWith('reconnecting')),
    machine.changes.slice(shownDisconnected).join('\n'),
  )

  // The person's Disconnect is not undone by a wake.
  machine.env.disconnect()
  assert.ok(await until(() => machine.env.summary().state === 'idle', 5_000))
  const afterDisconnect = machine.spawned.length
  machine.env.wake()
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(machine.spawned.length, afterDisconnect)
  assert.equal(machine.env.summary().state, 'idle')

  // A reconnect that needs a sign-in waits for the person, wake or no wake.
  const batch = harness(scratch, { spawnWith: failingSsh('dev@build-box: Permission denied (publickey,password).') })
  await assert.rejects(batch.env.connect({ interactive: false }))
  assert.equal(batch.env.summary().state, 'needs-sign-in')
  const signInBefore = batch.spawned.length
  batch.env.wake()
  await new Promise((resolve) => setTimeout(resolve, 300))
  assert.equal(batch.spawned.length, signInBefore)
  assert.equal(batch.env.summary().state, 'needs-sign-in')
}, 120_000)

/** An ssh that never answers (a host that drops packets): the bootstrap waits on it until it is killed. */
const hangingSsh = (): SessionProcess =>
  spawn('sh', ['-c', 'exec sleep 60'], { stdio: ['pipe', 'pipe', 'pipe'] }) as unknown as SessionProcess

const killed = (child: SessionProcess): boolean => {
  const process = child as unknown as { exitCode: number | null; signalCode: string | null }
  return process.exitCode !== null || process.signalCode !== null
}

test('Disconnect during a bootstrap, then Connect: the dropped bootstrap kills only its own ssh', async () => {
  const home = join(scratch, 'redo')
  mkdirSync(home)
  const machine = harness(home, { spawnWith: (interactive) => (interactive ? undefined : hangingSsh()) })
  const background = machine.env.connect({ interactive: false })
  assert.ok(await until(() => machine.spawned.length === 1, 5_000))
  machine.env.disconnect()
  // At once, before the dropped bootstrap has heard its ssh die.
  const connected = machine.env.connect({ interactive: true })
  await assert.rejects(background, /Disconnected/u)
  const connection = await connected
  pids.add(
    (
      JSON.parse(readFileSync(join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json'), 'utf8')) as {
        pid: number
      }
    ).pid,
  )
  assert.equal(machine.env.summary().state, 'connected', machine.changes.join('\n'))
  assert.equal(machine.env.current(), connection)
  assert.ok(killed(machine.spawned[0]!.child), 'the dropped bootstrap killed its own ssh')
  assert.ok(
    machine.spawned.slice(1).every((entry) => entry.interactive),
    'the bootstrap that connected was the one the person started',
  )
  assert.doesNotMatch(machine.env.summary().diagnostics.stderr, /./u, 'nothing of the dropped one in the diagnostics')
}, 120_000)

test('Connect on a machine shown Disconnected replaces the quiet background try with one that can ask', async () => {
  const home = join(scratch, 'quiet')
  mkdirSync(home)
  let mode: 'ok' | 'refuse' | 'hang' = 'ok'
  const refusing = failingSsh('ssh: connect to host 127.0.0.1 port 2222: Connection refused')
  const machine = harness(home, {
    spawnWith: (interactive) =>
      interactive || mode === 'ok' ? undefined : mode === 'refuse' ? refusing(interactive) : hangingSsh(),
    timing: { backoff: { baseMs: 50, maxMs: 200 }, giveUpMs: 1_000, disconnectedRetryMs: 300, livenessMs: 500 },
  })
  await machine.env.connect({ interactive: true })
  pids.add(
    (
      JSON.parse(readFileSync(join(home, '.local', 'share', 'builddog', 'data', 'run', 'server.json'), 'utf8')) as {
        pid: number
      }
    ).pid,
  )
  mode = 'refuse'
  machine.spawned.at(-1)!.child.kill()
  assert.ok(await until(() => machine.env.summary().state === 'disconnected', 10_000), machine.changes.join('\n'))
  // The next quiet try hangs, and the row still says Disconnected.
  mode = 'hang'
  const before = machine.spawned.length
  assert.ok(await until(() => machine.spawned.length > before, 5_000))
  const quiet = machine.spawned.at(-1)!
  assert.equal(quiet.interactive, false)
  assert.equal(machine.env.summary().state, 'disconnected')
  // The person clicks Connect: an interactive bootstrap, with its steps shown.
  const shown = machine.changes.length
  await machine.env.connect({ interactive: true })
  assert.equal(machine.env.summary().state, 'connected')
  assert.ok(killed(quiet.child), 'the quiet try was dropped, its ssh with it')
  assert.ok(machine.spawned.at(-1)!.interactive, 'the try that connected could ask')
  assert.ok(
    machine.changes.slice(shown).some((line) => line.startsWith('reconnecting') || line.startsWith('connecting')),
    machine.changes.slice(shown).join('\n'),
  )
}, 120_000)

test('a bootstrap that outlives its backstop is given up on in words, and its ssh killed', async () => {
  const machine = harness(scratch, { spawnWith: () => hangingSsh(), timing: { bootstrapMs: 2_000 } })
  await assert.rejects(machine.env.connect({ interactive: true }))
  assert.equal(machine.env.summary().state, 'failed')
  assert.equal(
    machine.env.summary().stateText,
    "build-box didn't finish connecting in 2 seconds. Check its diagnostics.",
  )
  assert.ok(await until(() => killed(machine.spawned[0]!.child), 5_000), 'its ssh was killed')
  // The real one is the 45 minutes the words name.
  assert.equal(DEFAULT_TIMING.bootstrapMs, 45 * 60_000)
})

test('install failures read as sentences', () => {
  assert.match(installFailureWords('unpack tar: Disk quota exceeded', 'build-box'), /your disk quota is full/u)
  assert.match(
    installFailureWords('node-run sh: Permission denied', 'build-box'),
    /\)\. Its home folder may not allow programs to run \(noexec\), or its/u,
  )
  assert.match(
    installFailureWords(`digest ${'a'.repeat(64)} ${'b'.repeat(64)}`, 'build-box'),
    /downloaded isn't the file we expected \(its checksum doesn't match:/u,
  )
  assert.match(
    installFailureWords('fetch-tool', 'build-box'),
    /needs curl or wget to download Node\.js, and has neither\. Turn off/u,
  )
})
