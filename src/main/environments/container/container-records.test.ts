import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, test } from 'vitest'

import { setMachinePolicyForTests } from '../../../server/policy/machine-policy'
import { DEFAULT_SSH_ENVIRONMENT_SETTINGS, type SavedSshEnvironment } from '../../../shared/ssh-environments'
import { SshEnvironments } from '../ssh/ssh-environments'
import { ContainerMachines } from './container-machines'
import { localHostRunner } from './docker-host'
import { ResidentsComputer } from './residents-computer'

// Containers as saved machines, with a stand-in `docker` on this computer:
// what is kept when Docker cannot answer, what a forgotten SSH machine does
// to the containers on it, and what a making cut short leaves.

const scratch = mkdtempSync(join(tmpdir(), 'se-container-machines-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))
const BASE = join(scratch, 'base')
mkdirSync(BASE, { recursive: true })
for (const tool of ['sed', 'cat', 'sleep']) {
  const found = ['/usr/bin', '/bin']
    .map((dir) => join(dir, tool))
    .find((path) => {
      try {
        execFileSync('test', ['-x', path])
        return true
      } catch {
        return false
      }
    })
  if (found) symlinkSync(found, join(BASE, tool))
}

let made = 0
const STAND_IN_IMAGE = {
  tag: 'builddog-agent:0123456789ab',
  dockerfile: 'FROM scratch\n',
  agents: [],
  refused: [],
}
function setup(docker: string, saved: SavedSshEnvironment[] = [], extra: Record<string, unknown> = {}) {
  const dir = join(scratch, `case-${made++}`)
  const bin = join(dir, 'bin')
  mkdirSync(bin, { recursive: true })
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\n${docker}\n`)
  chmodSync(join(bin, 'docker'), 0o755)
  if (saved.length) writeFileSync(join(dir, 'ssh-environments.json'), JSON.stringify({ v: 1, environments: saved }))
  const machines = new SshEnvironments({
    userDataDir: dir,
    app: { version: '0.0.0', channel: 'latest' },
    packaged: false,
    resourcesDir: null,
    appRoot: null,
    isDefaultProfile: true,
    startedBy: 'Studio on dev-macbook-air',
    broadcast: () => undefined,
    localRunner: localHostRunner({ env: { PATH: `${bin}:${BASE}`, HOME: dir }, searchPath: false }),
    ...extra,
  })
  return { machines, dir }
}

const container = (id: string, host: SavedSshEnvironment['container'] extends infer C ? C : never) =>
  ({
    id,
    label: `${id} (container)`,
    destination: `builddog-${id}`,
    resolved: null,
    environmentId: null,
    settings: { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS, keepRunning: true },
    addedAt: 0,
    container: host,
  }) as SavedSshEnvironment

const localContainer = (id: string) =>
  container(id, {
    host: { kind: 'local' },
    name: `builddog-${id}`,
    image: 'builddog-agent:0123456789ab',
    createdAt: 0,
  })

test('a container is not forgotten while Docker cannot say it is gone: its record stays, and the words say why', async () => {
  const removed: SavedSshEnvironment[] = []
  const { machines } = setup('exit 1', [{ ...localContainer('0123456789abcdef'), environmentId: 'env-box-1' }], {
    onRemoved: (saved: SavedSshEnvironment) => removed.push(saved),
  })
  const forgotten = await machines.forget('0123456789abcdef')
  assert.equal(forgotten.ok, false)
  assert.match(
    forgotten.ok ? '' : forgotten.message,
    /Docker isn't running on this computer, so builddog-0123456789abcdef is still there/u,
  )
  assert.ok(machines.get('0123456789abcdef'), 'the record is kept')
  assert.match(
    forgotten.ok ? '' : forgotten.message,
    /Delete it again once Docker is running there, or forget only its record/u,
  )
  assert.equal(removed.length, 0, 'a container still there is not a machine removed')
  // Docker gone for good: the person forgets only the record, and nothing is asked of Docker.
  const dropped = await machines.forget('0123456789abcdef', { recordOnly: true })
  assert.equal(dropped.ok, true)
  assert.equal(machines.get('0123456789abcdef'), null)
  assert.deepEqual(
    removed.map((each) => [each.id, each.environmentId]),
    [['0123456789abcdef', 'env-box-1']],
    'its removal is said once, with the Studio its record named',
  )
  machines.shutdown()
})

test('an SSH machine with containers on it is not forgotten silently; its records only, when it is gone', async () => {
  const ssh: SavedSshEnvironment = {
    id: 'aaaaaaaaaaaaaaaa',
    label: 'build-box',
    destination: 'build-box',
    resolved: null,
    environmentId: null,
    settings: { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS },
    addedAt: 0,
  }
  const onIt = container('0123456789abcdef', {
    host: { kind: 'ssh', machine: 'aaaaaaaaaaaaaaaa' },
    name: 'builddog-0123456789abcdef',
    image: 'builddog-agent:0123456789ab',
    createdAt: 0,
  })
  const removed: string[] = []
  const { machines } = setup('exit 1', [ssh, onIt], {
    onRemoved: (saved: SavedSshEnvironment) => removed.push(saved.id),
  })
  const refused = await machines.forget('aaaaaaaaaaaaaaaa')
  assert.equal(refused.ok, false)
  assert.deepEqual(refused.containers, ['0123456789abcdef'])
  assert.match(
    refused.ok ? '' : refused.message,
    /build-box has a container BuildDog made \(0123456789abcdef \(container\)\)\. Delete it first/u,
  )
  assert.ok(machines.get('aaaaaaaaaaaaaaaa') && machines.get('0123456789abcdef'), 'both still saved')
  const dropped = await machines.forget('aaaaaaaaaaaaaaaa', { containers: 'forget-records' })
  assert.equal(dropped.ok, true)
  assert.equal(machines.get('aaaaaaaaaaaaaaaa'), null)
  assert.equal(machines.get('0123456789abcdef'), null)
  // Each machine whose record went is said, the containers dropped with it too.
  assert.deepEqual(removed, ['0123456789abcdef', 'aaaaaaaaaaaaaaaa'])
  machines.shutdown()
})

test('every saved record is listed and reached: an SSH machine, a container on it and a container here', () => {
  const ssh: SavedSshEnvironment = {
    id: 'aaaaaaaaaaaaaaaa',
    label: 'build-box',
    destination: 'build-box',
    resolved: null,
    environmentId: null,
    settings: { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS },
    addedAt: 0,
  }
  const onIt = container('0123456789abcdef', {
    host: { kind: 'ssh', machine: 'aaaaaaaaaaaaaaaa' },
    name: 'builddog-0123456789abcdef',
    image: 'builddog-agent:0123456789ab',
    createdAt: 0,
  })
  const here = localContainer('fedcba9876543210')
  const { machines } = setup('exit 1', [ssh, onIt, here])
  assert.deepEqual(
    machines.list().map((each) => each.id),
    ['aaaaaaaaaaaaaaaa', '0123456789abcdef', 'fedcba9876543210'],
  )
  for (const id of ['aaaaaaaaaaaaaaaa', '0123456789abcdef', 'fedcba9876543210']) assert.ok(machines.get(id))
  machines.shutdown()
})

test('a container is saved before Docker is asked to start it; one whose start did not answer stays listed', async () => {
  const { machines } = setup(
    [
      'case "$1" in',
      '  version) echo 29.2.1 ;;',
      '  context) echo colima ;;',
      '  image) exit 0 ;;',
      // Docker is asked to start it and does not answer. Asked about it, it has no
      // such container yet: the record is kept anyway, since its own command may still make it.
      '  --context) case "$3" in volume) exit 0 ;; run) sleep 5 ;; version) echo 29 ;; inspect) echo "Error: No such object: x" >&2; exit 1 ;; esac ;;',
      'esac',
    ].join('\n'),
  )
  const containers = new ContainerMachines({
    machines,
    image: async () => STAND_IN_IMAGE,
    hostLabel: () => 'this Mac',
    timing: { runMs: 300 },
  })
  const created = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
  assert.equal(created.ok, false)
  assert.match(
    created.ok ? '' : created.message,
    /The container may have started anyway\. You can delete it in Settings › Machines/u,
  )
  const kept = machines.list().filter((entry) => entry.container)
  assert.equal(kept.length, 1)
  assert.equal(kept[0]!.label, 'sandbox')
  assert.equal(kept[0]!.container!.provisioning, true)
  assert.equal(kept[0]!.container!.context, 'colima', 'kept on the context it was made under')
  // Its row says its making was cut short, in words, with nothing to connect.
  assert.equal(kept[0]!.stateText, 'This container wasn’t finished. Delete it and make it again.')
  assert.equal(kept[0]!.action, null)
  machines.shutdown()
})

/** A stand-in `docker` under the Colima context that logs every call, its answers set per case. */
function loggingDocker(answers: {
  image: string
  build: string
  exec: string
  /** The image asked for under the Colima context (a container's own); present unless said. */
  contextImage?: string
  run?: string
  /** The logins readied, as the agent's user (`exec -u`); `exec` answers it unless said. */
  prepare?: string
}): string {
  return [
    'echo "$*" >> "$HOME/calls"',
    'case "$1" in',
    '  version) echo 29.2.1 ;;',
    '  context) echo colima ;;',
    `  image) ${answers.image} ;;`,
    '  --context) case "$3" in',
    `    build) cat >/dev/null; ${answers.build} ;;`,
    '    version) echo 29 ;;',
    `    image) ${answers.contextImage ?? 'exit 0'} ;;`,
    '    volume) case "$4" in inspect) echo 1 ;; esac ;;',
    `    run) ${answers.run ?? 'exit 0'} ;;`,
    '    start|rm) exit 0 ;;',
    `    exec) case "$4" in -u) ${answers.prepare ?? answers.exec} ;; *) ${answers.exec} ;; esac ;;`,
    '    inspect) echo 1 ;;',
    '  esac ;;',
    'esac',
  ].join('\n')
}

test('an image that does not build leaves no container and no record', async () => {
  const { machines, dir } = setup(
    loggingDocker({ image: 'exit 1', build: 'echo "no space left" >&2; exit 1', exec: 'exit 1' }),
  )
  const containers = new ContainerMachines({
    machines,
    image: async () => STAND_IN_IMAGE,
    hostLabel: () => 'this Mac',
  })
  const created = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
  assert.match(
    created.ok ? '' : created.message,
    /Couldn't build BuildDog's container image on this Mac: no space left/u,
  )
  assert.equal(machines.list().filter((entry) => entry.container).length, 0, 'no record')
  const calls = readFileSync(join(dir, 'calls'), 'utf8')
  assert.doesNotMatch(calls, / run /u, 'nothing was started')
  machines.shutdown()
})

test('a container whose server cannot be reached is removed again, its home volume with it', async () => {
  const { machines, dir } = setup(
    loggingDocker({ image: 'exit 0', build: 'exit 0', exec: 'echo "exec failed" >&2; exit 1' }),
  )
  const containers = new ContainerMachines({
    machines,
    image: async () => STAND_IN_IMAGE,
    hostLabel: () => 'this Mac',
  })
  const created = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
  assert.equal(created.ok, false)
  assert.equal(machines.list().filter((entry) => entry.container).length, 0, 'no record')
  const calls = readFileSync(join(dir, 'calls'), 'utf8')
  const name = /--name (builddog-[a-f0-9]{16})/u.exec(calls)?.[1]
  assert.ok(name, 'it was started')
  assert.match(calls, new RegExp(`--context colima rm -f ${name}`, 'u'))
  assert.match(calls, new RegExp(`--context colima volume rm ${name}-home`, 'u'))
  machines.shutdown()
}, 60_000)

test('New container refuses a name already taken and an address that is not a repository, before Docker is asked', async () => {
  const { machines, dir } = setup('echo asked >> "$HOME/asked"', [localContainer('0123456789abcdef')])
  const containers = new ContainerMachines({
    machines,
    image: async () => STAND_IN_IMAGE,
    hostLabel: () => 'this Mac',
  })
  const taken = await containers.create({ host: { kind: 'local' }, label: '0123456789abcdef (container)', clone: null })
  assert.match(taken.ok ? '' : taken.message, /is already one of your machines/u)
  const bad = await containers.create({ host: { kind: 'local' }, label: 'other', clone: '--upload-pack=id' })
  assert.match(bad.ok ? '' : bad.message, /isn't a repository address\. Use https:\/\/…, git@host:owner\/repo, or/u)
  const unnamed = await containers.create({ host: { kind: 'local' }, label: '  ', clone: null })
  assert.match(unnamed.ok ? '' : unnamed.message, /Give the container a name/u)
  assert.throws(() => readFileSync(join(dir, 'asked')), 'Docker was never asked')
  machines.shutdown()
})

test('a container whose logins cannot be readied is removed again, and says why', async () => {
  const { machines, dir } = setup(
    loggingDocker({
      image: 'exit 0',
      build: 'exit 0',
      exec: 'exit 1',
      prepare: 'echo "read-only file system" >&2; exit 1',
    }),
  )
  const containers = new ContainerMachines({ machines, image: async () => STAND_IN_IMAGE, hostLabel: () => 'this Mac' })
  const created = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
  assert.match(
    created.ok ? '' : created.message,
    /Couldn't set up your sign-ins in the container: read-only file system/u,
  )
  assert.equal(machines.list().filter((entry) => entry.container).length, 0, 'no record')
  assert.match(readFileSync(join(dir, 'calls'), 'utf8'), /--context colima rm -f builddog-/u)
  machines.shutdown()
})

test("a chat's agent is installed in the place's cache before its container starts, and an install that fails says so and makes nothing", async () => {
  const helperSays = (said: string) =>
    loggingDocker({
      image: 'exit 0',
      build: 'exit 0',
      exec: 'exit 1',
      run: `case "$*" in *--rm*) ${said} ;; *) exit 0 ;; esac`,
    })
  const failing = setup(helperSays('echo "npm error getaddrinfo EAI_AGAIN registry.npmjs.org" >&2; exit 3'))
  const offline = new ContainerMachines({
    machines: failing.machines,
    image: async () => STAND_IN_IMAGE,
    hostLabel: () => 'this Mac',
  })
  const refused = await offline.create({
    host: { kind: 'local' },
    label: 'chat',
    clone: null,
    forChat: true,
    agent: 'codex',
  })
  assert.equal(
    refused.ok ? '' : refused.message,
    "Couldn't install Codex for the containers on this Mac: npm error getaddrinfo EAI_AGAIN registry.npmjs.org. BuildDog will try again the next time a chat starts it.",
  )
  const calls = readFileSync(join(failing.dir, 'calls'), 'utf8')
  assert.match(calls, /run --rm .* -v builddog-agents:\/studio-agents builddog-agent:0123456789ab sh -c/u)
  assert.doesNotMatch(calls, / run -d /u, 'no container was started')
  assert.equal(failing.machines.list().filter((entry) => entry.container).length, 0, 'no record')
  failing.machines.shutdown()

  // An agent with no Linux install is refused before anything is made.
  const none = new ContainerMachines({
    machines: failing.machines,
    image: async () => STAND_IN_IMAGE,
    hostLabel: () => 'this Mac',
    agentEntries: () => [{ id: 'antigravity', displayName: 'Antigravity', binary: 'agy' }],
  })
  const noLinux = await none.create({
    host: { kind: 'local' },
    label: 'chat',
    clone: null,
    forChat: true,
    agent: 'antigravity',
  })
  assert.equal(
    noLinux.ok ? '' : noLinux.message,
    "Antigravity has no Linux version that BuildDog can install, so it can't run in a container.",
  )

  // Installed: then the container starts, with the cache mounted read-only, and its record says what it has.
  const working = setup(helperSays('echo "@@agent installing"; echo "@@agent installed"'))
  const online = new ContainerMachines({
    machines: working.machines,
    image: async () => STAND_IN_IMAGE,
    hostLabel: () => 'this Mac',
  })
  const steps: string[] = []
  await online.create(
    { host: { kind: 'local' }, label: 'chat', clone: null, forChat: true, agent: 'codex' },
    { onStep: (words) => steps.push(words) },
  )
  const made = readFileSync(join(working.dir, 'calls'), 'utf8')
  assert.ok(made.indexOf(' run --rm ') < made.indexOf(' run -d '), 'installed before the container starts')
  assert.match(made, / run -d .* -v builddog-agents:\/studio-agents:ro /u)
  // Each step is said as it starts; the image is there already, so it is not one.
  assert.deepEqual(steps.slice(0, 3), [
    'Checking Docker on this Mac…',
    'Installing Codex for the containers on this Mac…',
    'Starting the container on this Mac…',
  ])
  working.machines.shutdown()

  // An agent that the cache has already is found at once, and installing it is no step.
  const cached = setup(helperSays('echo "@@agent present"'))
  const quick = new ContainerMachines({
    machines: cached.machines,
    image: async () => STAND_IN_IMAGE,
    hostLabel: () => 'this Mac',
  })
  const quickSteps: string[] = []
  await quick.create(
    { host: { kind: 'local' }, label: 'chat', clone: null, forChat: true, agent: 'codex' },
    { onStep: (words) => quickSteps.push(words) },
  )
  assert.deepEqual(quickSteps.slice(0, 2), ['Checking Docker on this Mac…', 'Starting the container on this Mac…'])
  cached.machines.shutdown()
})

test('which agents are set up cannot be told: no container is made, and New container says why', async () => {
  const { machines, dir } = setup(loggingDocker({ image: 'exit 0', build: 'exit 0', exec: 'exit 0' }))
  const containers = new ContainerMachines({
    machines,
    image: async () => {
      throw new Error('Studio could not tell whether Codex is set up on this computer.')
    },
    hostLabel: () => 'this Mac',
  })
  const status = await containers.status({ kind: 'local' })
  assert.equal(status.imageProblem, 'Studio could not tell whether Codex is set up on this computer.')
  assert.equal(status.image, undefined)
  const created = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
  assert.match(created.ok ? '' : created.message, /could not tell whether Codex is set up/u)
  assert.doesNotMatch(readFileSync(join(dir, 'calls'), 'utf8'), / run /u)
  machines.shutdown()
})

test("a container whose image carries the server is connected from the image's folder; an older one from its home", async () => {
  const { machines, dir } = setup(
    [
      'case "$1" in',
      '  start) exit 0 ;;',
      // The session's script arrives on stdin: kept, by the container's name, and the session ends.
      '  exec) cat > "$HOME/script-$(printf "%s" "$*" | sed -n "s/.* \\(builddog-[a-f0-9]*\\) sh -s$/\\1/p")" ;;',
      'esac',
    ].join('\n'),
    [
      container('0123456789abcdef', {
        host: { kind: 'local' },
        name: 'builddog-0123456789abcdef',
        image: 'builddog-agent:0123456789ab',
        createdAt: 0,
        serverInImage: true,
      }),
      localContainer('fedcba9876543210'),
    ],
  )
  // Each connect is left to fail on its own: only the script its session was sent is read.
  void machines.connect('0123456789abcdef')
  void machines.connect('fedcba9876543210')
  const sent = (name: string) => join(dir, `script-${name}`)
  const arrived = (name: string) => existsSync(sent(name)) && readFileSync(sent(name), 'utf8').includes('probe end 1')
  for (let waited = 0; waited < 100; waited++) {
    if (arrived('builddog-0123456789abcdef') && arrived('builddog-fedcba9876543210')) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  // With the image's install directory, the probe finds the server's markers there and nothing is installed.
  assert.match(readFileSync(sent('builddog-0123456789abcdef'), 'utf8'), /^base='\/opt\/builddog'$/mu)
  assert.match(readFileSync(sent('builddog-fedcba9876543210'), 'utf8'), /^base="\$HOME\/\.local\/share\/builddog"$/mu)
  machines.shutdown()
})

test('a container made now records that its image carries the server', async () => {
  const { machines } = setup(loggingDocker({ image: 'exit 0', build: 'exit 0', exec: 'exit 0' }))
  const containers = new ContainerMachines({
    machines,
    image: async () => ({ ...STAND_IN_IMAGE, server: { version: '0.0.0', digest: 'ab'.repeat(32) } }),
    hostLabel: () => 'this Mac',
  })
  // The connect fails here (no server answers); the record is read before it is forgotten.
  const added: unknown[] = []
  const addContainer = machines.addContainer.bind(machines)
  machines.addContainer = (entry) => {
    added.push(entry.container)
    addContainer(entry)
  }
  await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
  assert.deepEqual(
    added.map((each) => {
      const { serverInImage } = each as { serverInImage?: boolean }
      return { serverInImage }
    }),
    [{ serverInImage: true }],
  )
  machines.shutdown()
}, 60_000)

test('an address that carries a credential is cloned directly, never through the cache', async () => {
  const { machines, dir } = setup(['echo "$*" >> "$HOME/calls"', 'case "$1" in exec) exit 1 ;; esac'].join('\n'), [
    container('0123456789abcdef', {
      host: { kind: 'local' },
      name: 'builddog-0123456789abcdef',
      image: 'builddog-agent:0123456789ab',
      createdAt: 0,
    }),
  ])
  const containers = new ContainerMachines({ machines, image: async () => STAND_IN_IMAGE, hostLabel: () => 'this Mac' })
  const helperRuns = () =>
    readFileSync(join(dir, 'calls'), 'utf8')
      .split('\n')
      .filter((line) => line.startsWith('run --rm')).length
  await containers.clone('0123456789abcdef', 'https://x-access-token:ghp_secret@github.com/acme/app.git')
  await containers.clone('0123456789abcdef', 'https://ghp_secret@github.com/acme/app.git')
  assert.equal(helperRuns(), 0, 'no helper saw the credential')
  await containers.clone('0123456789abcdef', 'https://github.com/acme/app.git')
  assert.equal(helperRuns(), 1, 'a plain address goes through the cache')
  machines.shutdown()
})

const chatContainer = (id: string) => {
  const saved = localContainer(id)
  return { ...saved, container: { ...saved.container!, chat: { workspaceId: 'chat-1' } } }
}

test('a chat’s container is stopped while its chat rests, and nothing in the background starts it until it is used', async () => {
  const id = 'abcdef0123456789'
  const { machines, dir } = setup(
    `echo "$@" >> "${join(scratch, 'chat-calls')}"\ncase "$1" in inspect) echo 1 ;; start) exit 1 ;; esac`,
    [chatContainer(id)],
  )
  const stopped = await machines.stopChatContainer(id)
  assert.equal(stopped.ok, true)
  assert.equal(machines.get(id)?.container?.stopped, true)
  const saved = JSON.parse(readFileSync(join(dir, 'ssh-environments.json'), 'utf8')) as {
    environments: SavedSshEnvironment[]
  }
  assert.equal(saved.environments[0]?.container?.stopped, true, 'kept across a restart of the app')
  assert.match(readFileSync(join(scratch, 'chat-calls'), 'utf8'), /^stop -t 10 builddog-abcdef0123456789$/mu)

  // A window's reconnect, the pane and the server's streams are all background asks: refused, never a start.
  assert.equal(await machines.connectQuietly(id, 1_000), false)
  await assert.rejects(machines.openStream(`ssh:${id}`, 'studio'), /container is stopped/u)
  const ticket = await machines.windowTicket(id, { windowKey: 'w1', origin: 'app://studio' })
  assert.equal(ticket.ok, false)
  assert.equal(ticket.ok ? '' : ticket.code, 'unavailable')
  assert.doesNotMatch(readFileSync(join(scratch, 'chat-calls'), 'utf8'), /^start /mu, 'nothing started it')

  // Used again: no longer stopped, and the exec channel's `docker start` is run.
  const started = await machines.startChatContainer(id, 5_000)
  assert.equal(machines.get(id)?.container?.stopped, false)
  assert.equal(started.ok, false, 'the stand-in Docker does not start it')
  assert.match(readFileSync(join(scratch, 'chat-calls'), 'utf8'), /^start builddog-abcdef0123456789$/mu)
  machines.shutdown()
})

test('a container is marked stopped only once Docker says that it is, and a start meanwhile waits for the answer', async () => {
  const id = 'abcdef0123456781'
  const answers = join(scratch, 'docker-answers')
  const calls = join(scratch, 'mark-calls')
  const { machines } = setup(
    [
      `echo "$@" >> "${calls}"`,
      'case "$1" in',
      '  inspect) echo 1 ;;',
      `  stop) sleep 0.3; test -e "${answers}" ;;`,
      '  start) exit 1 ;;',
      'esac',
    ].join('\n'),
    [chatContainer(id)],
  )
  // Docker does not stop it, so it still runs, and the record does not say otherwise.
  const failing = machines.stopChatContainer(id)
  assert.equal(machines.get(id)?.container?.stopped, undefined, 'not marked before Docker has answered')
  assert.equal(await machines.connectQuietly(id, 1_000), false, 'nothing in the background starts it meanwhile')
  assert.equal((await failing).ok, false)
  assert.notEqual(machines.get(id)?.container?.stopped, true)

  writeFileSync(answers, '')
  const stopping = machines.stopChatContainer(id)
  const starting = machines.startChatContainer(id, 5_000)
  assert.equal((await stopping).ok, true)
  await starting
  assert.equal(machines.get(id)?.container?.stopped, false, 'it was stopped, and then started again')
  const asked = readFileSync(calls, 'utf8').split('\n')
  assert.ok(
    asked.findIndex((line) => line.startsWith('start ')) > asked.findLastIndex((line) => line.startsWith('stop ')),
  )
  machines.shutdown()
})

test('a policy that turns containers off stops a container without marking it, so that it works again afterwards', async () => {
  const id = 'abcdef0123456780'
  const marked = 'abcdef0123456782'
  const calls = join(scratch, 'policy-calls')
  const { machines } = setup(`echo "$@" >> "${calls}"\ncase "$1" in inspect) echo 1 ;; start) exit 1 ;; esac`, [
    chatContainer(id),
    // Its record says that it is stopped, and Docker is asked all the same.
    { ...chatContainer(marked), container: { ...chatContainer(marked).container, stopped: true } },
  ])
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { containers: { enabled: false } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    assert.deepEqual(await machines.stopForPolicy(id), { ok: true })
    assert.match(readFileSync(calls, 'utf8'), /^stop -t 10 builddog-abcdef0123456780$/mu)
    assert.deepEqual(await machines.stopForPolicy(marked), { ok: true })
    assert.match(readFileSync(calls, 'utf8'), /^stop -t 10 builddog-abcdef0123456782$/mu)
    assert.doesNotMatch(readFileSync(calls, 'utf8'), /^rm /mu, 'nothing is removed')
    assert.equal(machines.get(id)?.container?.stopped, undefined)
    assert.equal(await machines.connectQuietly(id, 1_000), false, 'the policy keeps it from starting')
    assert.doesNotMatch(readFileSync(calls, 'utf8'), /^start /mu)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
  // Allowed again, the next connection in the background starts it.
  await machines.connectQuietly(id, 5_000)
  assert.match(readFileSync(calls, 'utf8'), /^start builddog-abcdef0123456780$/mu)
  machines.shutdown()
})

test('a container made by hand is never stopped as a chat’s', async () => {
  const { machines } = setup('exit 0', [localContainer('1111222233334444')])
  assert.equal((await machines.stopChatContainer('1111222233334444')).ok, false)
  assert.equal(machines.get('1111222233334444')?.container?.stopped, undefined)
  machines.shutdown()
})

test('the long-lived agents’ container is stopped and started by their computer alone, and forgotten by nothing else', async () => {
  const id = 'fedcba0123456789'
  const calls = join(scratch, 'residents-calls')
  const saved = localContainer(id)
  const { machines } = setup(`echo "$@" >> "${calls}"\ncase "$1" in inspect) echo 1 ;; start) exit 1 ;; esac`, [
    { ...saved, container: { ...saved.container!, residents: true as const } },
  ])
  assert.equal((await machines.stopChatContainer(id)).ok, false)
  assert.equal((await machines.startChatContainer(id)).ok, false)
  assert.equal((await machines.stopResidentsContainer(id)).ok, true)
  // A window's own Connect does not wake it, and neither way to forget a machine takes it.
  assert.equal((await machines.connect(id)).ok, false)
  assert.equal((await machines.forget(id)).ok, false)
  assert.equal((await machines.forget(id, { recordOnly: true })).ok, false)
  assert.doesNotMatch(readFileSync(calls, 'utf8'), /^(start|rm) /mu)
  assert.equal(machines.get(id)?.container?.stopped, true)
  await machines.startResidentsContainer(id, 5_000)
  assert.match(readFileSync(calls, 'utf8'), /^start builddog-fedcba0123456789$/mu)
  assert.equal((await machines.forget(id, { recordOnly: true, residents: true })).ok, true)
  assert.equal(machines.get(id), null)
  machines.shutdown()
})

/**
 * The long-lived agents' computer over real saved machines, with a stand-in
 * Docker that knows whether the container is there (the file `there`) and
 * says what Docker says when it is not. Its server's shell answers nothing,
 * so a start that reaches Docker ends with "the shell is gone".
 */
function agents() {
  const dir = mkdtempSync(join(scratch, 'agents-'))
  const [calls, there, off, context] = ['calls', 'there', 'off', 'context'].map((name) => join(dir, name)) as [
    string,
    string,
    string,
    string,
  ]
  writeFileSync(context, 'default')
  const { machines } = setup(`echo "$@" >> "${calls}"
if [ -e "${off}" ]; then echo "Cannot connect to the Docker daemon." >&2; exit 1; fi
if [ "$1" = "--context" ]; then shift 2; fi
case "$1" in
  version) echo 29.1.3 ;;
  context) cat "${context}" ;;
  image) exit 1 ;;
  run) sleep 0.3; : > "${there}" ;;
  inspect) if [ -e "${there}" ]; then echo 1; else echo "Error: No such object: $4" >&2; exit 1; fi ;;
  start) if [ ! -e "${there}" ]; then echo "Error response from daemon: No such container: $2" >&2; echo "failed to start containers: $2" >&2; exit 1; fi ;;
  exec) case "$*" in *" -w "*) echo "the shell is gone" >&2; exit 1 ;; esac ;;
esac`)
  const containers = new ContainerMachines({
    machines,
    image: async () => STAND_IN_IMAGE,
    hostLabel: () => 'this Mac',
  })
  const computer = new ResidentsComputer({
    machines,
    containers: {
      status: async () => ({ state: 'ready', words: '', imageReady: true, canStart: null }),
      ensureBuilt: async () => ({ ok: true, context: null, engine: null }),
      installAgent: async () => ({ ok: true }),
    },
    image: () => STAND_IN_IMAGE,
    volumes: { loginsVolume: 'builddog-logins-residents', agentsVolume: 'builddog-agents' },
    availability: () => 'on',
    browserAllowed: () => true,
    agent: () => 'claude-code',
    hostLabel: 'this Mac',
  })
  const said = async () => {
    const woken = await computer.ensure()
    return woken.ok ? '' : woken.message
  }
  return { machines, containers, computer, said, off, context, calls: () => readFileSync(calls, 'utf8') }
}

test('a window that asks for the agents’ container before Docker has made it does not keep it from being started', async () => {
  const { machines, computer, said } = agents()
  // A window follows every machine as soon as it is listed, and asks for a ticket to it.
  let ticket: Promise<{ ok: boolean }> | null = null
  let follows = false
  machines.onChanged(() => {
    const id = computer.saved()?.id
    if (!id || follows) return
    follows = true
    ticket = machines.windowTicket(id, { windowKey: 'w1', origin: 'app://studio' })
  })
  assert.match(await said(), /^The dog bots' computer didn't start: .*the shell is gone/u)
  assert.equal((await ticket!).ok, false)
  machines.shutdown()
})

test('the agents’ container is asked of Docker again after Docker was off, and after a delete that failed', async () => {
  const { machines, computer, said, off } = agents()
  assert.match(await said(), /the shell is gone/u)
  writeFileSync(off, '')
  assert.match(await said(), /Cannot connect to the Docker daemon/u)
  rmSync(off)
  assert.match(await said(), /the shell is gone/u)
  writeFileSync(off, '')
  assert.equal((await computer.remove()).ok, false)
  rmSync(off)
  assert.match(await said(), /the shell is gone/u)
  machines.shutdown()
})

test('an image for a container made before is built in the Docker that has its volumes', async () => {
  const { machines, containers, calls, context } = agents()
  writeFileSync(context, 'desktop-linux')
  const host = { kind: 'local' } as const
  await containers.ensureBuilt(host, STAND_IN_IMAGE, () => {}, { context: 'colima' })
  assert.match(calls(), /^--context colima (?:build|buildx) /mu)
  assert.doesNotMatch(calls(), /^(?:build|buildx) |--context desktop-linux/mu)

  // The default context is another Docker now, so a new and empty one is not made there.
  const refused = await containers.ensureBuilt(host, STAND_IN_IMAGE, () => {}, { context: 'default' })
  assert.match(refused.ok ? '' : refused.message, /Docker now uses desktop-linux/u)
  machines.shutdown()
})

test("a chat container made before the logins were shared alone keeps its layout, and a new one's record says that it has the other", async () => {
  const older = localContainer('0123456789abcdef')
  const newer = localContainer('fedcba9876543210')
  newer.container!.loginFiles = true
  const { machines } = setup('exit 1', [older, newer])
  assert.equal(machines.get(older.id)!.container!.loginFiles, undefined)
  assert.equal(machines.get(newer.id)!.container!.loginFiles, true, 'read back from the saved records')
  const containers = new ContainerMachines({ machines, image: async () => STAND_IN_IMAGE, hostLabel: () => 'this Mac' })
  const asked: Array<boolean | undefined> = []
  const docker = machines.docker.bind(machines)
  machines.docker = (...args) => {
    const driver = docker(...args)
    const clone = driver.clone.bind(driver)
    driver.clone = (input, options) => (asked.push(input.cache?.loginFiles), clone(input, options))
    return driver
  }
  for (const each of [older, newer]) await containers.clone(each.id, 'https://example.com/acme/app.git')
  assert.deepEqual(asked, [undefined, true], 'the clone helper reads the logins where that container keeps them')
  machines.shutdown()
})
