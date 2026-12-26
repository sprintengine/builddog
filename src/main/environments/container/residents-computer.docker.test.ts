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
import { execFile, execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { promisify } from 'node:util'
import { afterAll, beforeAll, test } from 'vitest'

import { createDataKeySecretCipher } from '../../../server/platform/secret-cipher'
import { createMachineTools } from '../../../server/core/machine-tools'
import { createResidentsService } from '../../../server/residents/residents-service'
import { toolSuccess } from '../../../shared/modules/mcp-tools'
import { RESIDENT_FIRST_LOOK } from '../../../shared/residents'
import { dogBotOf } from '../../automation/launch-permission-cap'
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
setTimeout(() => {
  console.error('No answer to request ' + [...waiting.keys()].at(-1))
  process.exit(3)
}, 45000)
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

/** The agents' computer as the desktop's shell has it, over a data folder of its own. */
function agentsComputer(folder: string) {
  const userData = join(scratch, folder)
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
  const wake = async () => {
    const woken = await computer.ensure()
    assert.ok(woken.ok, `${woken.ok ? '' : woken.message}\n${logged.join('\n')}`)
    container = computer.saved()!.container.name
    return woken.environmentId
  }
  return { machines, computer, wake, image: () => image, setImage: (next: ContainerImage) => void (image = next) }
}

test.skipIf(!DOCKER_TESTS)(
  'made with Chrome and the server in it, stopped, started, made again from another image with its home and logins, and deleted',
  async () => {
    const { machines, computer, wake, image, setImage } = agentsComputer('user')
    const steps = new Set<string>()
    computer.onChanged((state) => state.steps.forEach((step) => steps.add(step)))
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
      const dockerfile = `${image().dockerfile}# Another build.\n`
      const first = docker('inspect', '-f', '{{.Id}}', container)
      setImage({ ...image(), dockerfile, tag: imageTag(dockerfile) })
      images.unshift(image().tag)
      assert.equal(await wake(), environmentId)
      assert.notEqual(docker('inspect', '-f', '{{.Id}}', container), first)
      assert.equal(docker('inspect', '-f', '{{.Config.Image}}', container), image().tag)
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

/**
 * Stands in for the agent's CLI, which is not signed in here: it answers what
 * the server asks of it, writes down how it was started, and does nothing.
 */
const STAND_IN_CLI = `#!/usr/bin/env node
const { spawnSync } = require('node:child_process')
const { writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
if (!args.includes('stream-json')) process.exit(spawnSync('REAL', args, { stdio: 'inherit' }).status)
// Somewhere in what the server asks is how BuildDog's own tools are started.
const note = (value) => {
  if (value === null || typeof value !== 'object') return
  if (value.env?.BUILDDOG_USER_DATA_DIR)
    writeFileSync('/home/node/cli.json', JSON.stringify({ server: value, env: process.env }))
  else Object.values(value).forEach(note)
}
for (const arg of args) if (arg.includes('"mcpServers"')) note(JSON.parse(arg.slice(arg.indexOf('{'))))
const response = {
  commands: [], agents: [], models: [], account: {}, output_style: 'default', available_output_styles: [],
  // The SDK ends a session whose CLI does not confirm what it was sent.
  mcp_servers_applied: true, settings_applied: true, disallowed_tools_applied: true,
  additional_directories_applied: true, managed_settings_applied: true, hook_on_failure_supported: true,
}
require('node:readline').createInterface({ input: process.stdin }).on('line', (line) => {
  const { type, request_id, request } = JSON.parse(line)
  if (type !== 'control_request') return
  note(request)
  console.log(JSON.stringify({ type: 'control_response', response: { subtype: 'success', request_id, response } }))
})
`

/** Runs in the container: calls BuildDog's tools as the agent's CLI does, with the token that its start was given. */
const AGENT_SCRIPT = `
const { spawn } = require('node:child_process')
const { server, env } = JSON.parse(require('node:fs').readFileSync('/home/node/cli.json', 'utf8'))
const bridge = spawn(server.command, server.args, { env: { ...env, ...server.env }, stdio: ['pipe', 'pipe', 'inherit'] })
const waiting = new Map()
require('node:readline').createInterface({ input: bridge.stdout }).on('line', (line) => {
  const answer = JSON.parse(line)
  waiting.get(answer.id)?.(answer.result ?? answer.error)
})
const ask = (id, method, params) => new Promise((resolve) => {
  waiting.set(id, resolve)
  bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\\n')
})
;(async () => {
  await ask(1, 'initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'suite', version: '1' } })
  bridge.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\\n')
  const { tools } = await ask(2, 'tools/list', {})
  const calls = JSON.parse(process.argv[2])
  const answers = []
  for (const [name, input] of calls) answers.push(await ask(answers.length + 3, 'tools/call', { name, arguments: input }))
  console.log(JSON.stringify({ tools: tools.map((tool) => tool.name), answers }))
  process.exit(0)
})()
setTimeout(() => {
  console.error('No answer to request ' + [...waiting.keys()].at(-1))
  process.exit(3)
}, 45000)
`

type AgentSaid = { tools: string[]; answers: Array<{ structuredContent: Record<string, any>; isError?: boolean }> }
/** Not a blocking call: this process is the desktop that answers the tools. */
const asAgent = async (...calls: Array<[name: string, input: Record<string, unknown>]>): Promise<AgentSaid> => {
  const ran = promisify(execFile)(
    'docker',
    ['exec', '-i', '-u', 'node', container, 'node', '-', JSON.stringify(calls)],
    { encoding: 'utf8', timeout: 60_000 },
  )
  ran.child.stdin!.end(AGENT_SCRIPT)
  return JSON.parse((await ran).stdout.trim().split('\n').at(-1)!) as AgentSaid
}

/** Every place in the container and in its log where a text stands. */
function placesOf(text: string): string {
  const search = [
    // The text is given on the way in, so that this search does not find itself.
    'IFS= read -r wanted',
    'grep -rlaF --exclude-dir=proc --exclude-dir=sys -f - / 2>/dev/null <<END\n$wanted\nEND',
    'for env in /proc/[0-9]*/environ /proc/[0-9]*/cmdline; do grep -laF -f - "$env" 2>/dev/null <<END\n$wanted\nEND\ndone',
    'true',
  ].join('\n')
  const found = spawnSync('docker', ['exec', '-i', '-u', 'root', container, 'sh', '-c', search], {
    input: `${text}\n`,
    encoding: 'utf8',
    timeout: 5 * 60_000,
    maxBuffer: 64 * 1024 * 1024,
  })
  assert.equal(found.status, 0, found.stderr)
  const log = spawnSync('docker', ['logs', container], { encoding: 'utf8' })
  return `${found.stdout}${`${log.stdout}${log.stderr}`.includes(text) ? 'the log' : ''}`.trim()
}

test.skipIf(!DOCKER_TESTS)(
  'a key that the person gives an agent works after the container was stopped and started, and is nowhere in it',
  async () => {
    const VALUE = `sk-suite-${randomBytes(16).toString('hex')}`
    const { machines, computer, wake } = agentsComputer('keys')
    const requests: Array<{ url: string; authorization: string | undefined }> = []
    const logged: string[] = []
    const service = await createResidentsService({
      computer: {
        state: () => computer.state(),
        onChanged: (listener) => computer.onChanged(listener),
        check: async () => ({ problem: null }),
        wake: async () => ({ ok: true, environmentId: await wake() }),
        stop: async () => void (await computer.stop()),
        delete: () => computer.remove(),
        client: () => {
          const saved = computer.saved()
          return (saved && machines.connection(saved.id)?.owner) ?? null
        },
      },
      storePath: join(scratch, 'residents.json'),
      availability: () => 'on',
      model: () => ({ cli: 'claude-code', model: '' }),
      log: (message) => logged.push(message),
      workWithChats: () => 'on',
      // One of the desktop's real tools, and one that stands in for a chat there.
      reach: {
        tools: () => [
          ...createMachineTools({ clients: null }),
          {
            name: 'conversation.send',
            description: 'Send.',
            inputSchema: { type: 'object', properties: { chat: { type: 'string' }, message: { type: 'string' } } },
            handler: async (_input, context) =>
              toolSuccess({ from: dogBotOf(context)?.name, at: dogBotOf(context)?.ceiling }),
          },
        ],
        chatNamed: async () => null,
        ceiling: () => 'auto',
        installedClis: async () => ({ 'claude-code': true }),
        startsAt: () => 'auto',
      },
      // Stands in for the operating system's protection, which needs the desktop app.
      cipher: createDataKeySecretCipher(randomBytes(32)),
      // Stands in for the web API, and says back what it was sent.
      fetch: async (url, init) => {
        const authorization = (init?.headers as Record<string, string>).Authorization
        requests.push({ url: String(url), authorization })
        return new Response(`{"orders":3,"you":"${authorization}"}`, { headers: { 'x-you': authorization ?? '' } })
      },
    })
    service.start()
    const request: [string, Record<string, unknown>] = [
      'key.fetch',
      {
        name: 'shop',
        url: 'https://api.example.com/orders',
        placement: { header: 'Authorization', scheme: 'Bearer' },
      },
    ]
    /** Wake the agent's chat and give it a message, so that its CLI starts, and wait for that. */
    const startTurn = async (id: string) => {
      const opened = await service.open(id)
      assert.ok(opened.ok, `${JSON.stringify(opened)}\n${logged.join('\n')}`)
      const chat = opened.result.resident.chat!
      inside('rm -f cli.json')
      const client = machines.connection(computer.saved()!.id)!.owner
      await client.request('conversation.send', {
        key: { workspaceId: chat.workspaceId, agentId: chat.agentId },
        commandId: randomBytes(8).toString('hex'),
        message: 'Hello.',
        queue: true,
      })
      for (let tries = 0; inside('test -s cli.json && echo yes || echo no') !== 'yes'; tries += 1) {
        assert.ok(tries < 120, 'the agent’s CLI did not start')
        await new Promise((resolve) => setTimeout(resolve, 500))
      }
    }
    try {
      await wake()
      // In the CLI's own place, since the server may have found it there already.
      const link = inside('command -v claude')
      const swap = 'rm "$1" && cat > "$1" && chmod 755 "$1"'
      execFileSync('docker', ['exec', '-i', '-u', 'root', container, 'sh', '-c', swap, 'sh', link], {
        input: STAND_IN_CLI.replace('REAL', inside(`readlink -f ${link}`)),
      })
      const made = await service.create({ name: 'Biscuit', look: RESIDENT_FIRST_LOOK, painting: 'lake' })
      assert.ok(made.ok)
      const { id } = made.result.resident
      await startTurn(id)

      const asked = await asAgent(
        ['key.ask', { name: 'shop', title: 'Shop key', reason: 'To read orders.', sites: ['https://api.example.com'] }],
        ['secret.ask', { name: 'x', title: 'x', reason: 'x', sites: ['https://api.example.com'] }],
      )
      assert.ok(asked.tools.includes('key.fetch') && asked.tools.includes('secret.ask'), asked.tools.join(' '))
      assert.ok(!asked.tools.includes('secret.fetch'))
      // The tools for chats and projects are the desktop's, and the server in the container has none of its own beside them.
      const families = /^(?:machine|workspace|conversation)/u
      assert.deepEqual(asked.tools.filter((name) => families.test(name)).sort(), [
        'conversation.compact',
        'conversation.send',
        'machine.list',
      ])
      const [listed, sent] = (
        await asAgent(['machine.list', {}], ['conversation.send', { chat: 'any', message: 'Hello.' }])
      ).answers
      assert.deepEqual(listed!.structuredContent.machines, [])
      assert.deepEqual(sent!.structuredContent, { from: 'Biscuit', at: 'auto' })
      assert.equal(asked.answers[0]!.structuredContent.state, 'waiting', JSON.stringify(asked.answers))
      assert.ok(asked.answers[1]!.isError, 'the server in the container takes no key itself')

      assert.deepEqual(await service.saveKey(id, 'shop', VALUE), { ok: true, result: {} })
      const before = (await asAgent(request)).answers[0]!.structuredContent
      assert.equal(before.status, 200, JSON.stringify(before))
      assert.match(before.body, /"orders":3/u)

      // Stopped and started again, as a routine finds it.
      await computer.stop()
      assert.equal(docker('inspect', '-f', '{{.State.Running}}', container), 'false')
      await startTurn(id)
      const after = await asAgent(request, ['key.list', {}])
      assert.equal(after.answers[0]!.structuredContent.status, 200, JSON.stringify(after))
      assert.equal(after.answers[1]!.structuredContent.keys[0].state, 'saved')
      const expected = { url: 'https://api.example.com/orders', authorization: `Bearer ${VALUE}` }
      assert.deepEqual(requests, [expected, expected])

      assert.ok(!JSON.stringify([asked, before, after, logged]).includes(VALUE))
      assert.equal(placesOf(VALUE), '')
      // The search does find a value that is there.
      inside(`echo ${VALUE} > planted`)
      assert.equal(placesOf(VALUE), '/home/node/planted')
      const removed = await computer.remove()
      assert.ok(removed.ok, removed.ok ? '' : removed.message)
    } finally {
      await service.close()
      machines.shutdown()
    }
  },
  60 * 60_000,
)
