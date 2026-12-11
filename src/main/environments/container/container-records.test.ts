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

import { DEFAULT_SSH_ENVIRONMENT_SETTINGS, type SavedSshEnvironment } from '../../../shared/ssh-environments'
import { SshEnvironments } from '../ssh/ssh-environments'
import { ContainerMachines } from './container-machines'
import { localHostRunner } from './docker-host'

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
  tag: 'sprintengine-studio-agent:0123456789ab',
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
    destination: `sprintengine-${id}`,
    resolved: null,
    environmentId: null,
    settings: { ...DEFAULT_SSH_ENVIRONMENT_SETTINGS, keepRunning: true },
    addedAt: 0,
    container: host,
  }) as SavedSshEnvironment

const localContainer = (id: string) =>
  container(id, {
    host: { kind: 'local' },
    name: `sprintengine-${id}`,
    image: 'sprintengine-studio-agent:0123456789ab',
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
    /Docker is not running on this computer, so sprintengine-0123456789abcdef is still there/u,
  )
  assert.ok(machines.get('0123456789abcdef'), 'the record is kept')
  assert.match(
    forgotten.ok ? '' : forgotten.message,
    /Delete it again once Docker answers there, or forget only its record/u,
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
    name: 'sprintengine-0123456789abcdef',
    image: 'sprintengine-studio-agent:0123456789ab',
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

test('with SSH machines off, only the containers on this computer are listed and reached, and the rest are kept', async () => {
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
    name: 'sprintengine-0123456789abcdef',
    image: 'sprintengine-studio-agent:0123456789ab',
    createdAt: 0,
  })
  const here = localContainer('fedcba9876543210')
  const { machines, dir } = setup('exit 1', [ssh, onIt, here], { sshMachines: false })
  assert.deepEqual(
    machines.list().map((each) => each.id),
    ['fedcba9876543210'],
    'only the container on this computer is listed',
  )
  assert.ok(machines.get('fedcba9876543210'))
  assert.equal(machines.get('aaaaaaaaaaaaaaaa'), null)
  assert.equal(machines.get('0123456789abcdef'), null)
  assert.deepEqual(
    ['aaaaaaaaaaaaaaaa', '0123456789abcdef', 'fedcba9876543210', 'ffffffffffffffff'].map((id) => machines.hidden(id)),
    [true, true, false, false],
    'an SSH machine and the container on it are kept out of reach; an unknown id is not hidden',
  )
  // Nothing about an SSH machine runs: no ssh is spawned, and nothing is added or dropped.
  assert.throws(
    () => machines.hostRunner({ kind: 'ssh', machine: 'aaaaaaaaaaaaaaaa' })('true'),
    /SSH machines are off/u,
  )
  assert.equal((await machines.resolve('build-box')).ok, false)
  assert.equal((await machines.add({ destination: 'build-box' })).ok, false)
  assert.deepEqual(await machines.suggestions(), [])
  assert.equal((await machines.connect('aaaaaaaaaaaaaaaa')).ok, false)
  const forgotten = await machines.forget('0123456789abcdef', { recordOnly: true })
  assert.equal(forgotten.ok, false)
  // A change to a container here writes the whole list, the records out of reach with it.
  machines.updateContainer('fedcba9876543210', { stopped: true })
  const saved = JSON.parse(readFileSync(join(dir, 'ssh-environments.json'), 'utf8')) as {
    environments: Array<{ id: string }>
  }
  assert.deepEqual(
    saved.environments.map((each) => each.id),
    ['aaaaaaaaaaaaaaaa', '0123456789abcdef', 'fedcba9876543210'],
  )
  machines.shutdown()
  // With them on again, every record is there as it was.
  const { machines: again } = setup('exit 1', saved.environments as SavedSshEnvironment[])
  assert.deepEqual(
    again.list().map((each) => each.id),
    ['aaaaaaaaaaaaaaaa', '0123456789abcdef', 'fedcba9876543210'],
  )
  again.shutdown()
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
    /The container may have been started; it is listed in Settings › Machines, where it can be deleted/u,
  )
  const kept = machines.list().filter((entry) => entry.container)
  assert.equal(kept.length, 1)
  assert.equal(kept[0]!.label, 'sandbox')
  assert.equal(kept[0]!.container!.provisioning, true)
  assert.equal(kept[0]!.container!.context, 'colima', 'kept on the context it was made under')
  // Its row says its making was cut short, in words, with nothing to connect.
  assert.equal(kept[0]!.stateText, 'Its making was cut short. Delete it, and make it again.')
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
  assert.match(created.ok ? '' : created.message, /did not build on this Mac: no space left/u)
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
  const name = /--name (sprintengine-[a-f0-9]{16})/u.exec(calls)?.[1]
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
  assert.match(bad.ok ? '' : bad.message, /is not a repository address/u)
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
    /The logins could not be readied in the container: read-only file system/u,
  )
  assert.equal(machines.list().filter((entry) => entry.container).length, 0, 'no record')
  assert.match(readFileSync(join(dir, 'calls'), 'utf8'), /--context colima rm -f sprintengine-/u)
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
    'Codex could not be installed for the containers on this Mac: npm error getaddrinfo EAI_AGAIN registry.npmjs.org. It will be tried again the next time that a chat starts it.',
  )
  const calls = readFileSync(join(failing.dir, 'calls'), 'utf8')
  assert.match(
    calls,
    /run --rm .* -v sprintengine-agents:\/studio-agents sprintengine-studio-agent:0123456789ab sh -c/u,
  )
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
    'Antigravity has no Linux build BuildDog can install, so a container cannot run it.',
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
  assert.match(made, / run -d .* -v sprintengine-agents:\/studio-agents:ro /u)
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
      '  exec) cat > "$HOME/script-$(printf "%s" "$*" | sed -n "s/.* \\(sprintengine-[a-f0-9]*\\) sh -s$/\\1/p")" ;;',
      'esac',
    ].join('\n'),
    [
      container('0123456789abcdef', {
        host: { kind: 'local' },
        name: 'sprintengine-0123456789abcdef',
        image: 'sprintengine-studio-agent:0123456789ab',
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
    if (arrived('sprintengine-0123456789abcdef') && arrived('sprintengine-fedcba9876543210')) break
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  // With the image's install directory, the probe finds the server's markers there and nothing is installed.
  assert.match(readFileSync(sent('sprintengine-0123456789abcdef'), 'utf8'), /^base='\/opt\/sprintengine-studio'$/mu)
  assert.match(
    readFileSync(sent('sprintengine-fedcba9876543210'), 'utf8'),
    /^base="\$HOME\/\.local\/share\/sprintengine-studio"$/mu,
  )
  machines.shutdown()
})

test('a container made now records that its image carries the server and that it has the repository cache', async () => {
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
      const { serverInImage, repoCache } = each as { serverInImage?: boolean; repoCache?: boolean }
      return { serverInImage, repoCache }
    }),
    [{ serverInImage: true, repoCache: true }],
  )
  machines.shutdown()
}, 60_000)

test('an address that carries a credential is cloned directly, never through the cache', async () => {
  const { machines, dir } = setup(['echo "$*" >> "$HOME/calls"', 'case "$1" in exec) exit 1 ;; esac'].join('\n'), [
    container('0123456789abcdef', {
      host: { kind: 'local' },
      name: 'sprintengine-0123456789abcdef',
      image: 'sprintengine-studio-agent:0123456789ab',
      createdAt: 0,
      repoCache: true,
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
  assert.equal(machines.get(id)?.container?.stopped, true, 'marked stopped before Docker is asked')
  const saved = JSON.parse(readFileSync(join(dir, 'ssh-environments.json'), 'utf8')) as {
    environments: SavedSshEnvironment[]
  }
  assert.equal(saved.environments[0]?.container?.stopped, true, 'kept across a restart of the app')
  assert.match(readFileSync(join(scratch, 'chat-calls'), 'utf8'), /^stop -t 10 sprintengine-abcdef0123456789$/mu)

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
  assert.match(readFileSync(join(scratch, 'chat-calls'), 'utf8'), /^start sprintengine-abcdef0123456789$/mu)
  machines.shutdown()
})

test('a container made by hand is never stopped as a chat’s', async () => {
  const { machines } = setup('exit 0', [localContainer('1111222233334444')])
  assert.equal((await machines.stopChatContainer('1111222233334444')).ok, false)
  assert.equal(machines.get('1111222233334444')?.container?.stopped, undefined)
  machines.shutdown()
})
