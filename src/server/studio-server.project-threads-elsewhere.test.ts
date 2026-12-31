import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, test as anywhere, vi } from 'vitest'

import { connect, type StudioClient } from '../../packages/client-runtime/src/public'
import { socketTransport } from '../../packages/agent-sdk/src/node'
import type { ConversationSubagent } from '../../packages/conversation-protocol/src/public'
import { SUBAGENT_MAX_RUNNING_IN_PROJECT } from '../main/automation/subagent-tools'
import { pairingUrl } from '../main/automation/tailnet/tailnet-service'
import { writeTailnetSettings } from '../main/automation/tailnet/tailnet-settings'
import { readProjectThreadTask } from '../shared/project-thread'
import { TAILNET_SCOPES } from '../shared/tailnet'
import { standInPrograms } from '../../tests/stand-in-programs'
import type { EnvironmentEntry } from '../shared/environments'
import type { StudioServer } from './studio-server'

// The stand-in agent is a script with a shebang, which Windows cannot start.
const test = anywhere.skipIf(process.platform === 'win32')

// A project's threads on another machine, end to end: two whole BuildDog
// servers in this process, `mac-mini`, which has the project, and `build-box`,
// each with its own data folder. They are paired over their tailnet listeners
// (on loopback) as a person pairs two machines, and everything between them
// goes over that pairing. Each runs the stand-in agent CLI of
// tests/docker/bin, which calls BuildDog's own tools through its MCP server.
//
// One thing stands in for the desktop around a server: its shell keeps the
// list of the machines that the computer knows (environment-registry.ts), and
// here that list is the server's own pairings. The shell makes the containers
// too, and here it only counts what it is asked for.
const askedForContainer = vi.hoisted(() => [] as string[])
vi.mock('./core/studio-gateway', async (original) => {
  const real = await original<typeof import('./core/studio-gateway')>()
  return {
    ...real,
    createStudioGateway: (...[core, options]: Parameters<typeof real.createStudioGateway>) => {
      const known = (): EnvironmentEntry[] =>
        gateway
          .mesh()
          .listConnections()
          .map(
            (connection) =>
              ({
                environmentId: connection.environmentId ?? null,
                displayName: connection.machineName,
                machine: { kind: 'paired', name: connection.machineName },
                routes: [{ kind: 'tailnet', connection: connection.id }],
              }) as unknown as EnvironmentEntry,
          )
      const gateway: ReturnType<typeof real.createStudioGateway> = real.createStudioGateway(core, {
        ...options,
        chatContainers: {
          create: async ({ request }) => {
            askedForContainer.push(String(request.name))
            return { ok: false, code: 'unavailable', message: 'There are no containers here.' }
          },
          places: async () => [],
          entryOf: () => null,
          start: async () => ({ ok: true }),
          chats: () => [],
        },
        environmentList: async () => known(),
        environmentRoutes: async (id) =>
          known().flatMap((entry) =>
            entry.environmentId === id
              ? entry.routes.flatMap((route) => (route.kind === 'tailnet' ? [`tailnet:${route.connection}`] : []))
              : [],
          ),
      })
      return gateway
    },
  }
})

// A machine paired at an address that no tailnet names is called by the address.
const THERE = '127.0.0.1'

const ROOT = resolve(__dirname, '..', '..')
type Name = 'mac-mini' | 'build-box'
type Machine = { name: Name; server: StudioServer; owner: StudioClient; port: number; stop(): Promise<void> }
type Key = { workspaceId: string; agentId: string }

let scratch = ''
const saved = {
  HOME: process.env.HOME,
  PATH: process.env.PATH,
  SHELL: process.env.SHELL ?? '',
  STAND_IN_RESUMES: '',
}
const running = new Set<Machine>()
const ports = new Map<Name, number>()

beforeAll(() => {
  scratch = realpathSync(mkdtempSync(join(tmpdir(), 'elsewhere-')))
  process.env.HOME = join(scratch, 'home')
  // Both servers run in this process, so these are the programs of both.
  Object.assign(process.env, standInPrograms(scratch))
  process.env.STAND_IN_RESUMES = '1'
  mkdirSync(process.env.HOME)
})
afterAll(async () => {
  for (const machine of [...running]) await machine.stop()
  Object.assign(process.env, saved)
  rmSync(scratch, { recursive: true, force: true, maxRetries: 5 })
}, 60_000)

const freePort = () =>
  new Promise<number>((done) => {
    const server = createServer()
    server.listen(0, '127.0.0.1', () => {
      const address = server.address()
      server.close(() => done(typeof address === 'object' && address ? address.port : 0))
    })
  })

/** Start a machine, or start it again on what it had. */
async function start(name: Name): Promise<Machine> {
  const { startStudioServer } = await import('./studio-server')
  const dataDir = join(scratch, name)
  mkdirSync(dataDir, { recursive: true, mode: 0o700 })
  const port = ports.get(name) ?? (await freePort())
  ports.set(name, port)
  writeTailnetSettings(dataDir, { enabled: true, port, notifications: false })
  const server = await startStudioServer({
    dataDir,
    logsDir: join(dataDir, 'logs'),
    version: '0.0.0-test',
    packaged: false,
    appRoot: ROOT,
    machineName: name,
    tailnetBindAddress: '127.0.0.1',
  } as Parameters<typeof startStudioServer>[0])
  const owner = await connect({
    transport: socketTransport({ socketPath: server.rpc.getStatus().socketPath! }),
    client: { name: `${name} window` },
    auth: { token: server.rpc.ownerToken() },
    heartbeat: false,
  })
  const machine: Machine = {
    name,
    server,
    owner,
    port,
    async stop() {
      running.delete(machine)
      owner.close()
      await server.stop()
    },
  }
  running.add(machine)
  return machine
}

async function pair(from: Machine, to: Machine): Promise<void> {
  const offer = to.server.gateway.offerTailnetPairing({ scopes: TAILNET_SCOPES })
  const mesh = from.server.gateway.mesh()
  const paired = await mesh.pair({ pairingUrl: pairingUrl('127.0.0.1', to.port, offer.token), deviceName: from.name })
  assert.ok(paired.ok, paired.ok ? '' : paired.message)
  await until('it says which BuildDog it is', () => mesh.listConnections().some((each) => each.environmentId))
}

/** What a wait that ends in vain says beside what it waited for. */
let standing: () => Promise<unknown> = async () => null

async function until<T>(what: string, read: () => Promise<T> | T, ms = 40_000): Promise<NonNullable<T>> {
  for (const from = Date.now(); Date.now() - from < ms;) {
    const value = await read()
    if (value) return value as NonNullable<T>
    await new Promise((done) => setTimeout(done, 100))
  }
  throw new Error(`It never happened: ${what}. ${JSON.stringify(await standing())}`)
}

let sends = 0
const say = (owner: StudioClient, key: Key, text: string) =>
  owner.request('conversation.send', { key, commandId: `say-${++sends}`, message: text } as never)
type Event = { type: string; payload: Record<string, unknown> & { text?: string } }
const eventsOf = async (owner: StudioClient, key: Key) =>
  (await owner.request('conversation.loadEarlier', { key, beforeCursor: 1_000_000 } as never)).page.events as Event[]
/** What was sent to a chat and, joined, what its agent said, in order. */
async function said(owner: StudioClient, key: Key): Promise<string[]> {
  const texts: string[] = []
  let open = false
  for (const { type, payload } of await eventsOf(owner, key)) {
    const words = payload.text ?? ''
    if (type === 'user_message') texts.push(words)
    if (type === 'content_delta') texts.push(open ? texts.pop()! + words : words)
    open = type === 'content_delta'
  }
  return texts
}
const saidThat = (machine: Machine, key: Key, what: string, words: RegExp) =>
  until(what, async () => (await said(machine.owner, key)).find((text) => words.test(text)))

function threadsOf({ owner }: Machine, key: Key) {
  let threads: ConversationSubagent[] = []
  owner.subscribe('conversation.subagents', { key }, { onPayload: (frame) => void (threads = frame.subagents) })
  return (title: string) => threads.find((each) => each.title === title)
}

/** A clone of the same repository, on a machine of its own. */
function clone(machine: string): string {
  const folder = join(scratch, `${machine}-code`, 'storefront')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'README.md'), 'Storefront')
  const git = (...args: string[]) => execFileSync('git', ['-C', folder, ...args], { stdio: 'pipe' })
  git('init', '-b', 'main')
  git('remote', 'add', 'origin', 'https://github.com/acme/storefront.git')
  git('add', '.')
  git('-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', 'commit', '-m', 'First')
  return folder
}

test('a thread on another machine asks, is answered and reports back, across a restart of each server', async () => {
  let here = await start('mac-mini')
  let there = await start('build-box')
  await pair(here, there)
  const repository = clone('mac-mini')
  const theirs = clone('build-box')
  // The other machine knows the repository from a chat of its own.
  await there.owner.request('conversation.create', { commandId: 'own', folder: theirs, cli: 'opencode', prompt: 'Hi' })
  const { project } = await here.owner.request('projects.create', {
    commandId: 'make',
    name: 'Storefront',
    glyph: 'chart',
    hue: 20,
    repositories: [repository],
  })
  const { conversation } = await here.owner.request('conversation.create', {
    projectId: project.id,
    cli: 'opencode',
    prompt: 'Hello',
    commandId: 'first',
  })
  const key: Key = { workspaceId: conversation.workspaceId, agentId: conversation.agentId }
  await until('the project answers', async () => (await said(here.owner, key)).length > 1)
  let row = threadsOf(here, key)
  standing = async () => ({
    threads: ['Pick a provider', 'Slow job'].map((title) => row(title)),
    said: (await said(here.owner, key)).slice(-6),
  })

  await say(here.owner, key, `!thread Pick a provider %${THERE} :: !question payment`)
  await saidThat(here, key, 'it links the thread', /\[Pick a provider\]\(builddog:\/\/chat\//u)
  const asking = await until('the thread asks', () => {
    const now = row('Pick a provider')
    return now?.status === 'needs_input' && now.waitingFor ? now : null
  })
  assert.equal(asking.waitingFor, 'Which payment provider should checkout use?')
  assert.equal(asking.elsewhere?.machine, THERE)
  assert.equal(asking.elsewhere?.environmentId, (await there.owner.request('server.info', {})).environment.id)
  assert.equal(asking.elsewhere?.away, undefined)
  assert.equal(asking.sessionId, undefined)
  assert.match(asking.branch ?? '', /pick-a-provider/u)
  // It is an ordinary chat there, under the same agent id, in a worktree of the clone that was there.
  const far: Key = { workspaceId: asking.elsewhere!.chatId, agentId: asking.agentId }
  const chat = (await there.owner.request('workspaces.list', {})).workspaces.find((each) => each.id === far.workspaceId)
  assert.equal(chat?.worktree?.projectFolder, theirs)
  assert.equal(chat?.name, 'Pick a provider')
  const task = readProjectThreadTask((await said(there.owner, far))[0]!)
  assert.equal(task?.project, 'Storefront')
  assert.equal(task?.repository, 'storefront')
  assert.equal(task?.task, '!question payment')
  // No chat record here names it: only the project does.
  const records = JSON.stringify(here.server.core.workspaceRegistry.getRecords())
  assert.ok(!records.includes(far.workspaceId) && !records.includes(asking.agentId))
  const listed = async (machine: Machine) => (await machine.owner.request('projects.list', {})).projects[0]!
  assert.deepEqual((await listed(here)).threadsElsewhere, [
    { environmentId: asking.elsewhere!.environmentId, chatId: far.workspaceId, agentId: far.agentId },
  ])
  assert.equal((await listed(here)).work.state, 'question')

  // This server restarts while the thread waits on the person.
  await here.stop()
  here = await start('mac-mini')
  row = threadsOf(here, key)
  await until('it is found again', () => {
    const now = row('Pick a provider')
    return now?.status === 'needs_input' && !now.elsewhere?.away
  })
  const requestId = String(
    (await eventsOf(there.owner, far)).find((each) => each.type === 'approval_requested')!.payload.requestId,
  )
  void there.owner
    .request('conversation.answerQuestion', {
      key: far,
      commandId: 'answer',
      requestId,
      answers: { 'Which payment provider should checkout use?': 'Stripe (Recommended)' },
    } as never)
    .catch(() => undefined)
  await until('the thread ends', () => row('Pick a provider')?.status === 'completed')
  // The project's agent had no session after the restart: the report opens one.
  const told = await saidThat(here, key, 'the agent hears of it', /^\[BuildDog\] [\s\S]*You picked Stripe/u)
  assert.match(told, /Pick a provider/u)
  const answered = await until('the answer stays in the project’s chat', async () =>
    (await eventsOf(here.owner, key)).find((each) => each.type === 'subagent_answered'),
  )
  assert.equal(answered.payload.subagentId, far.agentId)

  // The other server restarts in the middle of a thread's work.
  await say(here.owner, key, `!thread Slow job %${THERE} :: !work 12`)
  await until('the slow job is part way', () => (row('Slow job')?.tasks?.done ?? 0) > 0)
  await there.stop()
  await until('its machine is away', () => row('Slow job')?.elsewhere?.away)
  assert.notEqual(row('Slow job')?.status, 'failed')
  there = await start('build-box')
  await until('it is reached again', () => row('Slow job')?.elsewhere?.away !== true, 60_000)

  // More of the same work goes to the same chat there.
  await say(here.owner, key, '!again Pick a provider :: !work 1')
  await until('its second round ends', () => {
    const now = row('Pick a provider')
    return now?.round === 2 && now.status === 'completed'
  })
  assert.equal(readProjectThreadTask((await said(there.owner, far)).at(-2)!)?.task, '!work 1')
  await saidThat(here, key, 'the agent hears of the second round', /^\[BuildDog\] [\s\S]*the tests pass/u)

  // Its server gives the person a minute to say no, and then sends the slow job on by itself.
  await until('the slow job ends', () => row('Slow job')?.status === 'completed', 90_000)
  const reports = await until('its agent hears of it', async () => {
    const heard = (await said(here.owner, key)).filter((text) => /^\[BuildDog\] [\s\S]*Slow job/u.test(text))
    return heard.length > 0 ? heard : null
  })
  assert.equal(reports.length, 1, 'its agent hears of the end alone, and not of the stop before it')
  assert.match(reports[0]!, /finished/u)

  // As many threads as may run at once are at work, and two more wait: one for the other machine, one for a container.
  const atWork = Array.from({ length: SUBAGENT_MAX_RUNNING_IN_PROJECT }, (_, index) => `Long job ${index + 1}`)
  const queued = [`Waits for there %${THERE}`, 'Waits for a container %container']
  const handedOut = [...atWork, ...queued].map((title) => `${title} :: !work 300`)
  await say(here.owner, key, `!thread ${handedOut.join(' ;; ')}`)
  await until(
    'the last two wait for their turn',
    () =>
      atWork.every((title) => row(title)?.status === 'working') &&
      row('Waits for there')?.status === 'queued' &&
      row('Waits for a container')?.status === 'queued',
    90_000,
  )
  const branchesThere = () =>
    execFileSync('git', ['-C', theirs, 'branch', '--format=%(refname:short)'], { encoding: 'utf8' })
  const before = branchesThere()

  // Deleting the project deletes its chats there, and leaves the machine's own.
  await here.owner.request('projects.delete', { commandId: 'gone', id: project.id } as never)
  await until('its chats there are gone', async () => {
    const { workspaces } = await there.owner.request('workspaces.list', {})
    return workspaces.length === 1
  })
  // The places that the stopped ones left went to neither of the two that waited.
  assert.equal(branchesThere(), before)
  assert.deepEqual(askedForContainer, [])
  assert.ok(readFileSync(join(theirs, 'README.md')))
}, 300_000)
