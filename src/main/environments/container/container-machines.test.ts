// A build without the server that a container runs (a checkout that skipped
// the server build): New container says so in one line, and how to fix it goes
// to the log, never into a window.

import { spawn } from 'node:child_process'
import { afterAll, expect, test } from 'vitest'

import { copy } from '../../../shared/copy'
import { ContainerMachines, type ContainerMachinesStore } from './container-machines'
import { shellDocker } from './docker-driver'
import { removeStandIns, standInDocker } from './__fixtures__/docker-exe-stand-in'
import { parseDockerStatus } from './container-scripts'
import { setMachinePolicyForTests } from '../../../server/policy/machine-policy'
import type { HostRunner } from './docker-host'

// Docker on the host answers as Colima's does; the script asked for is not run.
const colimaAnswers = () => spawn('/bin/sh', ['-c', 'printf "@@docker ready 29.2.1\\n@@context colima\\n"'])

afterAll(removeStandIns)

function machines(hasServer: boolean) {
  const added: string[] = []
  const logged: string[] = []
  const store = {
    get: () => null,
    list: () => [],
    docker: () => shellDocker(colimaAnswers as unknown as HostRunner),
    readyToAsk: () => Promise.resolve(),
    addContainer: (entry: { id: string }) => added.push(entry.id),
    updateContainer: () => undefined,
    setPreparing: () => undefined,
    connect: () => Promise.resolve({ ok: true as const }),
    connection: () => null,
    disconnect: () => undefined,
    forget: () => Promise.resolve({ ok: true as const }),
  } as unknown as ContainerMachinesStore
  const containers = new ContainerMachines({
    machines: store,
    image: () => Promise.resolve({ tag: 'builddog-agent:test', dockerfile: '', agents: [], refused: [] }),
    hostLabel: () => 'this Mac',
    hasServer: () => hasServer,
    log: (message) => logged.push(message),
  })
  return { containers, added, logged }
}

test('a build without the server makes no container, and says so in one line', async () => {
  const { containers, added, logged } = machines(false)
  const status = await containers.status({ kind: 'local' })
  expect(status.state).toBe('ready')
  expect(status.noServer).toBe(true)
  const made = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
  expect(made).toEqual({ ok: false, message: copy.server.noServerInBuild.container })
  expect(added).toEqual([])
  // The developer's fix is in the log, once however often Docker is asked.
  expect(logged.filter((line) => line.includes('build:server:wsl'))).toHaveLength(1)
})

test('a build with the server asks nothing more of Docker', async () => {
  const { containers, logged } = machines(true)
  const status = await containers.status({ kind: 'local' })
  expect(status.noServer).toBeUndefined()
  expect(status.words).toBe('Docker 29.2.1 is running on this Mac (Colima).')
  expect(logged).toEqual([])
})

test('a quiet status on an SSH machine asks the person nothing', async () => {
  const asks: { readied: number; interactive: unknown[] } = { readied: 0, interactive: [] }
  const store = {
    docker: (_host: unknown, _engine: unknown, options: { interactive?: boolean } = {}) =>
      shellDocker((_script, given = {}) => {
        asks.interactive.push(given.interactive)
        return colimaAnswers()
      }, options),
    readyToAsk: () => ((asks.readied += 1), Promise.resolve()),
  } as unknown as ContainerMachinesStore
  const containers = new ContainerMachines({
    machines: store,
    image: () => Promise.resolve({ tag: 'builddog-agent:test', dockerfile: '', agents: [], refused: [] }),
    hostLabel: () => 'build-box',
  })
  await containers.status({ kind: 'ssh', machine: 'build-box' }, null, { quiet: true })
  expect(asks).toEqual({ readied: 0, interactive: [false] })
  // Settings' own ask may prompt for a passphrase, as before.
  await containers.status({ kind: 'ssh', machine: 'build-box' })
  expect(asks).toEqual({ readied: 1, interactive: [false, true] })
})

/** A host whose scripts are answered in turn: the status script with `status`, anything else with `other`. */
function installHost(status: () => string, other: { out: string; code: number }) {
  const scripts: string[] = []
  const runner = (script: string) => {
    scripts.push(script)
    const answer = script.includes('@@docker') ? { out: status(), code: 0 } : other
    return spawn('/bin/sh', ['-c', `printf '%s' "$1"; exit ${answer.code}`, 'sh', answer.out])
  }
  const logged: string[] = []
  const store = {
    get: () => null,
    list: () => [],
    docker: () => shellDocker(runner as unknown as HostRunner),
    readyToAsk: () => Promise.resolve(),
  } as unknown as ContainerMachinesStore
  const containers = new ContainerMachines({
    machines: store,
    image: () => Promise.resolve({ tag: 'builddog-agent:test', dockerfile: '', agents: [], refused: [] }),
    hostLabel: () => 'this Mac',
    log: (message) => logged.push(message),
  })
  return { containers, scripts, logged }
}

test('Install runs Homebrew only on this Mac, with Homebrew there and no Docker', async () => {
  let ran: string[] = []
  // Once Homebrew has run, Colima is there and stopped.
  const missingMac = () =>
    ran.includes('brew install colima docker')
      ? '@@os Darwin\n@@brew yes\n@@docker stopped colima\n'
      : '@@os Darwin\n@@brew yes\n@@docker missing\n'
  const host = installHost(missingMac, { out: '', code: 0 })
  ran = host.scripts
  const after = await host.containers.installDocker({ kind: 'local' })
  expect(host.scripts.filter((script) => script === 'brew install colima docker')).toHaveLength(1)
  expect(after.state).toBe('stopped')
  expect(after.canStart).toBe('colima')

  // Nothing is installed where any of the three is not so.
  for (const [status, where] of [
    ['@@os Darwin\n@@docker missing\n', { kind: 'local' }],
    ['@@os Linux\n@@brew yes\n@@docker missing\n', { kind: 'local' }],
    ['@@os Darwin\n@@brew yes\n@@docker ready 29.2.1\n', { kind: 'local' }],
    ['@@os Darwin\n@@brew yes\n@@docker missing\n', { kind: 'ssh', machine: 'build-box' }],
  ] as const) {
    const other = installHost(() => status, { out: '', code: 0 })
    await other.containers.installDocker(where)
    expect(other.scripts.some((script) => script.includes('brew install'))).toBe(false)
  }
})

test('where a managed policy lets BuildDog install no programs, Colima is not installed', async () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { installs: { enabled: false } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: 'test',
  })
  try {
    const mac = installHost(() => '@@os Darwin\n@@brew yes\n@@docker missing\n', { out: '', code: 0 })
    const after = await mac.containers.installDocker({ kind: 'local' })
    expect(after).toMatchObject({ state: 'missing', words: copy.server.policy.installsOff('Acme') })
    expect(mac.scripts.some((script) => script.includes('brew install'))).toBe(false)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test('where a managed policy turns containers off, Docker is neither offered, installed nor started', async () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { containers: { enabled: false } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: 'test',
  })
  try {
    const words = copy.main.environments.container.containerMachines.offByPolicy('Acme')
    const missing = installHost(() => '@@os Darwin\n@@brew yes\n@@docker missing\n', { out: '', code: 0 })
    expect(await missing.containers.installDocker({ kind: 'local' })).toMatchObject({ state: 'unusable', words })
    const stopped = installHost(() => '@@os Darwin\n@@docker stopped colima\n', { out: '', code: 0 })
    expect(await stopped.containers.startDocker({ kind: 'local' })).toMatchObject({ canStart: null, words })
    expect([...missing.scripts, ...stopped.scripts]).toEqual([])
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test("an install that did not work says Homebrew's last line", async () => {
  const host = installHost(() => '@@os Darwin\n@@brew yes\n@@docker missing\n', { out: '', code: 1 })
  const after = await host.containers.installDocker({ kind: 'local' })
  expect(after.state).toBe('missing')
  expect(after.words).toMatch(/See the log in Settings › Advanced for more\./u)
  expect(host.logged.some((line) => line.startsWith('brew install colima docker'))).toBe(true)
})

test('a Start that did not work says so, where Colima is still not running', async () => {
  const host = installHost(() => '@@os Darwin\n@@docker stopped colima\n', { out: '', code: 1 })
  const after = await host.containers.startDocker({ kind: 'local' })
  expect(after.state).toBe('stopped')
  expect(after.words).toMatch(/See the log in Settings › Advanced for more\./u)
  expect(host.logged.some((line) => line.startsWith('colima start'))).toBe(true)
})

test('the check before Delete counts every chat in the container, not only the running ones', async () => {
  const runner = () => spawn('/bin/sh', ['-c', 'printf "@@done\\n"'])
  const store = {
    get: () => ({
      id: 'c1',
      container: { host: { kind: 'local' }, name: 'builddog-0123456789abcdef', context: null },
    }),
    list: () => [],
    docker: () => shellDocker(runner as unknown as HostRunner),
    readyToAsk: () => Promise.resolve(),
    // A chat whose start was cut short sits in a phase that is not running.
    connection: () => ({
      owner: { request: () => Promise.resolve({ conversations: [{ phase: 'idle' }, { phase: 'running' }] }) },
    }),
  } as unknown as ContainerMachinesStore
  const containers = new ContainerMachines({
    machines: store,
    image: () => Promise.resolve({ tag: 'builddog-agent:test', dockerfile: '', agents: [], refused: [] }),
    hostLabel: () => 'this Mac',
  })
  const work = await containers.unpushed('c1')
  expect(work).toMatchObject({ ok: true, chats: 2 })
})

test('containers made together at a place share one build of their image', async () => {
  const host = installHost(() => '@@docker ready 29.2.1\n', { out: '', code: 0 })
  const image = { tag: 'builddog-agent:test', dockerfile: 'FROM scratch', agents: [], refused: [] }
  const docker = { state: 'ready', words: '', imageReady: false, canStart: null, context: null } as const
  const ensure = (host.containers as unknown as { ensureImage: (...args: unknown[]) => Promise<string | null> })
    .ensureImage
  const build = (where: { kind: 'local' } | { kind: 'ssh'; machine: string }) =>
    ensure.call(host.containers, where, image, docker, () => undefined)
  expect(await Promise.all([build({ kind: 'local' }), build({ kind: 'local' }), build({ kind: 'local' })])).toEqual([
    null,
    null,
    null,
  ])
  expect(host.scripts).toHaveLength(1)
  // Another place builds its own; a build that has ended is not reused.
  await Promise.all([build({ kind: 'ssh', machine: 'build-box' }), build({ kind: 'local' })])
  expect(host.scripts).toHaveLength(3)
})

test('on Windows, a container is made with the Docker in the distribution that answered, and remembers it', async () => {
  const ran: Array<string | null | undefined> = []
  const saved: Array<{ container: { wslDistro?: string | null } }> = []
  const store = {
    get: () => null,
    list: () => [],
    docker: (_host: unknown, engine?: { wslDistro?: string | null } | null) =>
      shellDocker(() => {
        ran.push(engine?.wslDistro)
        return spawn('/bin/sh', ['-c', 'exit 0'])
      }),
    readyToAsk: () => Promise.resolve(),
    addContainer: (entry: { container: { wslDistro?: string | null } }) => saved.push(entry),
    updateContainer: () => undefined,
    setPreparing: () => undefined,
    connect: () => Promise.resolve({ ok: true as const }),
    connection: () => null,
    disconnect: () => undefined,
    forget: () => Promise.resolve({ ok: true as const }),
  } as unknown as ContainerMachinesStore
  const containers = new ContainerMachines({
    machines: store,
    image: () => Promise.resolve({ tag: 'builddog-agent:test', dockerfile: '', agents: [], refused: [] }),
    hostLabel: () => 'this PC',
    platform: 'win32',
    windowsDocker: {
      dockerExe: async () => null,
      exeStatus: () => Promise.reject(new Error('there is no docker.exe')),
      dockerDesktopInstalled: async () => false,
      distros: async () => [{ name: 'Ubuntu', isDefault: true, running: false }],
      statusInDistro: async (_distro, input) => ({
        status: parseDockerStatus('@@docker ready 29.1.3\n@@context default\n@@image present\n', input.where),
        said: '',
      }),
    },
  })
  // Before this PC is asked, its own steps have no Docker to run in.
  expect(await containers.repoCache({ kind: 'local' })).toBeNull()
  expect(ran).toEqual([])

  const made = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
  expect(made).toMatchObject({ ok: true })
  expect(saved[0]?.container.wslDistro).toBe('Ubuntu')
  // Starting it and readying its logins both ran in that distribution.
  expect(ran).toEqual(['Ubuntu', 'Ubuntu'])
  await containers.repoCache({ kind: 'local' })
  expect(ran).toEqual(['Ubuntu', 'Ubuntu', 'Ubuntu'])
})

test('on Windows, Docker on Windows that answers makes the container, every later step goes to it, and it remembers that', async () => {
  const engines: unknown[] = []
  const saved: Array<{ container: { wslDistro?: string | null; dockerOnWindows?: boolean } }> = []
  const exe = standInDocker([
    { when: 'version', stdout: '29.1.3 linux\n' },
    { when: 'context show', stdout: 'desktop-linux\n' },
    { when: '--context desktop-linux image inspect', stdout: '[]' },
    { when: '--context desktop-linux' },
    { when: 'volume inspect', code: 1 },
  ])
  const store = {
    get: () => null,
    list: () => [],
    docker: (_host: unknown, engine?: { dockerOnWindows?: boolean | null } | null) => {
      engines.push(engine)
      if (!engine?.dockerOnWindows) throw new Error('only Docker on Windows answers here')
      return exe.driver
    },
    readyToAsk: () => Promise.resolve(),
    addContainer: (entry: { container: { dockerOnWindows?: boolean } }) => saved.push(entry),
    updateContainer: () => undefined,
    setPreparing: () => undefined,
    connect: () => Promise.resolve({ ok: true as const }),
    connection: () => null,
    disconnect: () => undefined,
    forget: () => Promise.resolve({ ok: true as const }),
  } as unknown as ContainerMachinesStore
  let distrosAsked = 0
  const containers = new ContainerMachines({
    machines: store,
    image: () => Promise.resolve({ tag: 'builddog-agent:test', dockerfile: '', agents: [], refused: [] }),
    hostLabel: () => 'this PC',
    platform: 'win32',
    windowsDocker: {
      dockerExe: async () => 'C:\\Program Files\\Docker\\Docker\\resources\\bin\\docker.exe',
      exeStatus: (input, timeoutMs) => exe.driver.status(input, { timeoutMs }),
      dockerDesktopInstalled: async () => true,
      distros: async () => ((distrosAsked += 1), [{ name: 'Ubuntu', isDefault: true, running: true }]),
      statusInDistro: () => Promise.reject(new Error('the distribution is not asked when Docker on Windows answers')),
    },
  })
  const made = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
  expect(made).toMatchObject({ ok: true })
  expect(distrosAsked).toBe(0)
  expect(saved[0]?.container).toMatchObject({ dockerOnWindows: true, context: 'desktop-linux' })
  expect(saved[0]?.container.wslDistro).toBeUndefined()
  // Its start and its logins went to docker.exe, under the context that it was made on.
  expect(exe.args().some((each) => each.join(' ').startsWith('--context desktop-linux run -d'))).toBe(true)
  expect(exe.args().some((each) => each.join(' ').startsWith('--context desktop-linux exec -u node'))).toBe(true)
  // The place's own steps use it too.
  expect(await containers.repoCache({ kind: 'local' })).toBeNull()
  expect(engines.every((engine) => (engine as { dockerOnWindows?: boolean }).dockerOnWindows)).toBe(true)
})

test('on Windows, Start opens Docker Desktop where nothing answers, and says so when it did not start', async () => {
  const opened: string[] = []
  const store = {
    docker: (_host: unknown, engine?: { dockerOnWindows?: boolean | null } | null) => ({
      startDocker: async () => {
        opened.push(engine?.dockerOnWindows ? 'docker.exe' : 'elsewhere')
        return { ok: false, timedOut: true, said: 'error during connect' }
      },
    }),
    readyToAsk: () => Promise.resolve(),
  } as unknown as ContainerMachinesStore
  const containers = new ContainerMachines({
    machines: store,
    image: () => Promise.resolve({ tag: 'builddog-agent:test', dockerfile: '', agents: [], refused: [] }),
    hostLabel: () => 'this PC',
    platform: 'win32',
    windowsDocker: {
      dockerExe: async () => null,
      exeStatus: () => Promise.reject(new Error('not reached')),
      dockerDesktopInstalled: async () => true,
      distros: async () => [],
      statusInDistro: () => Promise.reject(new Error('not reached')),
    },
  })
  const before = await containers.status({ kind: 'local' })
  expect(before).toMatchObject({ state: 'stopped', canStart: 'docker-desktop' })
  const after = await containers.startDocker({ kind: 'local' })
  expect(opened).toEqual(['docker.exe'])
  expect(after.state).toBe('stopped')
  expect(after.words).toBe("Docker Desktop didn't start: error during connect")
})

test('a managed policy that turns containers off makes no container, and says who turned them off', async () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { containers: { enabled: false } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    const { containers, added } = machines(true)
    const made = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
    expect(made).toEqual({ ok: false, message: copy.main.environments.container.containerMachines.offByPolicy('Acme') })
    expect(added).toEqual([])
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test('a managed policy that turns SSH machines off makes no container on one, and still makes them here', async () => {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { sshMachines: { enabled: false } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    const { containers, added } = machines(true)
    const words = copy.main.environments.ssh.sshPolicy.offByPolicy('Acme')
    const host = { kind: 'ssh' as const, machine: 'box' }
    expect(await containers.create({ host, label: 'sandbox', clone: null })).toEqual({ ok: false, message: words })
    expect(added).toEqual([])
    expect(await containers.status(host)).toMatchObject({ state: 'unreachable', words })
    expect((await containers.status({ kind: 'local' })).words).not.toBe(words)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})
