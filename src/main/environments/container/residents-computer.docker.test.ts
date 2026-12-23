// The long-lived agents' container for real (docs/design/long-lived-agents.md,
// "The container"): its image built here with Chrome in it, the container made
// under its real settings with BuildDog's server answering in it, stopped,
// started, made again from another image with its home and its browser's logins
// kept, and deleted with its volumes.
//
// Runs with STUDIO_TEST_DOCKER=1 and a Docker that answers. The first run
// downloads about 400 MB and builds an image of about 2 GB, which it removes
// again unless it was there before. Every volume carries a suffix of its own.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { SshEnvironments } from '../ssh/ssh-environments'
import { serverTreeDigest } from '../ssh/ssh-install'
import { imageTag, type ContainerImage } from './container-image'
import { ContainerMachines } from './container-machines'
import { ResidentsComputer } from './residents-computer'
import { residentsVolumes } from './residents-container'
import { RESIDENTS_CHROME, residentsImage } from './residents-image'

const DOCKER_TESTS = process.env.STUDIO_TEST_DOCKER === '1' && spawnSync('docker', ['info']).status === 0
const ROOT = join(__dirname, '..', '..', '..', '..')
const VERSION = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version
const CACHE = process.env.STUDIO_TEST_CACHE || join(tmpdir(), 'se-ssh-node-cache')
const VOLUMES = residentsVolumes(`-suite-${randomBytes(4).toString('hex')}`)

let scratch = ''
let container = ''
const images: string[] = []

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 120_000 }).trim()
const there = (...args: string[]) => spawnSync('docker', args, { stdio: 'ignore' }).status === 0
const inside = (command: string) => docker('exec', '-u', 'node', '-w', '/home/node', container, 'sh', '-c', command)

beforeAll(() => {
  if (!DOCKER_TESTS) return
  scratch = mkdtempSync(join(tmpdir(), 'se-residents-'))
  execFileSync(
    process.execPath,
    [join(ROOT, 'scripts', 'build-server.mjs'), '--wsl', '--out-dir', join(scratch, 'app', 'out', 'wsl-server')],
    { cwd: ROOT, stdio: 'pipe' },
  )
}, 10 * 60_000)

afterAll(() => {
  if (!DOCKER_TESTS) return
  if (container) spawnSync('docker', ['rm', '-f', container], { stdio: 'ignore' })
  const volumes = [VOLUMES.loginsVolume, VOLUMES.agentsVolume, ...(container ? [`${container}-home`] : [])]
  for (const volume of volumes) spawnSync('docker', ['volume', 'rm', volume], { stdio: 'ignore' })
  for (const tag of images) spawnSync('docker', ['image', 'rm', tag], { stdio: 'ignore' })
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

/**
 * Runs in the container with its Node: starts Chrome as the server there does,
 * does one thing to its cookies over the DevTools protocol, and closes it
 * cleanly. Prints the cookies' values.
 */
const CHROME_SCRIPT = `
const { spawn } = require('node:child_process')
const { rmSync } = require('node:fs')
const profile = '/home/node/browser'
for (const name of ['SingletonLock', 'SingletonSocket', 'SingletonCookie']) rmSync(profile + '/' + name, { force: true })
const chrome = spawn(process.env.BUILDDOG_RESIDENTS_CHROME, ['--headless=new', '--no-sandbox', '--disable-dev-shm-usage',
  '--remote-debugging-port=0', '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] })
let said = ''
chrome.stderr.on('data', (chunk) => {
  said += chunk
  const url = /DevTools listening on (ws:\\S+)/.exec(said)?.[1]
  if (url) { said = ''; act(new WebSocket(url)) }
})
async function act(socket) {
  await new Promise((resolve) => socket.addEventListener('open', resolve))
  let id = 0
  const ask = (method, params = {}) => new Promise((resolve) => {
    const own = ++id
    socket.addEventListener('message', (event) => {
      const answer = JSON.parse(event.data)
      if (answer.id === own) resolve(answer.result)
    })
    socket.send(JSON.stringify({ id: own, method, params }))
  })
  if (process.argv[2]) await ask('Storage.setCookies', { cookies: [{ name: 'login', value: process.argv[2],
    domain: 'example.com', path: '/', expires: Date.now() / 1000 + 86400 }] })
  const { cookies } = await ask('Storage.getCookies')
  console.log(cookies.map((cookie) => cookie.value).join(','))
  chrome.once('exit', () => process.exit(0))
  await ask('Browser.close')
}
setTimeout(() => process.exit(3), 45000)
`

const cookies = (set = '') => {
  const ran = spawnSync(
    'docker',
    ['exec', '-i', '-u', 'node', '-e', 'HOME=/home/node', container, 'node', '-', ...(set ? [set] : [])],
    { input: CHROME_SCRIPT, encoding: 'utf8', timeout: 60_000 },
  )
  assert.equal(ran.status, 0, ran.stderr)
  return ran.stdout.trim()
}

test.skipIf(!DOCKER_TESTS)(
  'made with Chrome and the server in it, stopped, started, made again from another image with its home and logins, and deleted',
  async () => {
    const userData = join(scratch, 'user')
    mkdirSync(userData, { recursive: true })
    mkdirSync(CACHE, { recursive: true })
    symlinkSync(CACHE, join(userData, 'ssh-runtime'))
    const logged: string[] = []
    const log = (message: string) => void logged.push(message)
    const machines = new SshEnvironments({
      userDataDir: userData,
      app: { version: VERSION, channel: 'latest' },
      packaged: false,
      resourcesDir: null,
      appRoot: join(scratch, 'app'),
      isDefaultProfile: true,
      startedBy: 'Studio on dev-macbook-air',
      broadcast: () => undefined,
      log,
    })
    let image: ContainerImage = residentsImage({
      version: VERSION,
      digest: serverTreeDigest(join(scratch, 'app', 'out', 'wsl-server')),
    })
    if (!there('image', 'inspect', image.tag)) images.push(image.tag)
    const containers = new ContainerMachines({
      machines,
      image: async () => image,
      hostLabel: () => 'this Mac',
      ...VOLUMES,
      log,
    })
    const computer = new ResidentsComputer({
      machines,
      containers,
      image: () => image,
      volumes: VOLUMES,
      availability: () => 'on',
      browserAllowed: () => true,
      agent: () => 'claude-code',
      hostLabel: 'this Mac',
      log,
    })
    const steps = new Set<string>()
    computer.onChanged((state) => state.steps.forEach((step) => steps.add(step)))
    const wake = async () => {
      const woken = await computer.ensure()
      assert.ok(woken.ok, `${woken.ok ? '' : woken.message}\n${logged.join('\n')}`)
      container = computer.saved()!.container.name
      return woken.environmentId
    }
    try {
      // Made: two asks at once, one container, under a chat container's own limits.
      const [environmentId, same] = await Promise.all([wake(), wake()])
      assert.equal(same, environmentId)
      assert.equal(computer.state().state, 'running')
      console.log(`steps: ${[...steps].join(' | ')}`)
      const settings = JSON.parse(docker('inspect', container)) as Array<{
        HostConfig: { CapDrop: string[]; SecurityOpt: string[]; Init: boolean }
        Mounts: Array<{ Type: string; Name: string; Destination: string; RW: boolean }>
      }>
      const { HostConfig, Mounts } = settings[0]!
      assert.deepEqual(
        [HostConfig.CapDrop, HostConfig.SecurityOpt, HostConfig.Init],
        [['ALL'], ['no-new-privileges'], true],
      )
      assert.deepEqual(
        Mounts.map((mount) => [mount.Type, mount.Name, mount.Destination, mount.RW]).sort(),
        [
          ['volume', VOLUMES.agentsVolume, '/studio-agents', false],
          ['volume', `${container}-home`, '/home/node', true],
          ['volume', VOLUMES.loginsVolume, '/studio-logins', true],
        ].sort(),
      )
      // Its server knows that it is the agents' computer, and the programs are where it looks for them.
      const owner = machines.connection(computer.saved()!.id)!.owner
      assert.ok(owner.supports('resident-computer'))
      assert.match(inside(`${RESIDENTS_CHROME} --version`), /159\./u)
      assert.match(inside('/usr/local/bin/agent-browser --version'), /0\.45\.1/u)
      assert.match(inside('claude --version'), /Claude Code/u)

      // A login and a file, and something outside the home.
      inside('mkdir -p agents/one && echo remember > agents/one/notes.md && echo gone > /tmp/outside')
      inside('echo signed-in > /studio-logins/suite')
      assert.equal(cookies('signed-in'), 'signed-in')

      // Stopped twice at once, and started: the same server, with the same home.
      await Promise.all([computer.stop(), computer.stop()])
      assert.equal(computer.state().state, 'stopped')
      assert.equal(docker('inspect', '-f', '{{.State.Running}}', container), 'false')
      assert.equal(await wake(), environmentId)
      assert.equal(inside('cat agents/one/notes.md'), 'remember')

      // Another image: made again under the same name, on the same home and logins.
      const dockerfile = `${image.dockerfile}# Another build.\n`
      const first = docker('inspect', '-f', '{{.Id}}', container)
      image = { ...image, dockerfile, tag: imageTag(dockerfile) }
      images.unshift(image.tag)
      assert.equal(await wake(), environmentId)
      assert.notEqual(docker('inspect', '-f', '{{.Id}}', container), first)
      assert.equal(docker('inspect', '-f', '{{.Config.Image}}', container), image.tag)
      assert.equal(inside('cat agents/one/notes.md; cat /studio-logins/suite'), 'remember\nsigned-in')
      assert.equal(cookies(), 'signed-in')
      assert.equal(inside('ls /tmp/outside 2>/dev/null || echo none'), 'none')

      // Deleted, with its home and its logins and nothing else.
      const removed = await computer.remove()
      assert.ok(removed.ok, removed.ok ? '' : removed.message)
      assert.equal(there('inspect', container), false)
      assert.equal(there('volume', 'inspect', `${container}-home`), false)
      assert.equal(there('volume', 'inspect', VOLUMES.loginsVolume), false)
      assert.equal(there('volume', 'inspect', VOLUMES.agentsVolume), true)
      assert.equal(computer.state().state, 'none')
      assert.deepEqual(machines.list(), [])
    } finally {
      machines.shutdown()
    }
  },
  60 * 60_000,
)
