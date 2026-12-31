import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, afterEach, beforeAll, beforeEach, test } from 'vitest'

import { __resetPluginRegistryForTest, listPluginRegistryEntries } from '../../main/plugin-registry-instance'
import { ConversationRuntime } from '../../main/conversation-runtime'
import { resolveConversationSignIn } from '../../main/conversation-sign-in'
import { createConversationLaunchService } from '../../main/conversation-launch-service'
import { createConversationService } from '../../main/conversation-service'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import type { CustomAgentInput } from '../../shared/custom-agents'
import { emptyAgentLaunchSettings } from '../../shared/launch-settings'
import { standInPrograms } from '../../../tests/stand-in-programs'
import { createSecretMask } from '../agent-secrets/secret-mask'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import { createNodeStudioPlatform, installStudioPlatform, resetStudioPlatform } from '../platform/platform'
import type { SecretCipher } from '../platform/secret-cipher'
import { openStudioDatabase, type StudioDatabase } from '../db/database'
import { createAgentInstaller } from './agent-installer'
import { createAgentRegistry } from './agent-registry'
import { createCustomAgentService, type CustomAgentService } from './custom-agent-service'
import { __setCustomAgentStoreForTest, customAgentStore, maskCustomAgentValues } from './custom-agent-store'

// An agent of our own that speaks the protocol. Its arguments say how it behaves,
// so that each test runs the whole path: a real program, found and started.
const AGENT = `
const has = (flag) => process.argv.includes(flag)
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\\n')
if (has('--broken')) { console.error('config: no provider for token ' + process.env.TOKEN); process.exit(3) }
// Works until its file is there, as an agent does whose key is turned off later. It prints what the file holds last.
const revoked = has('--revoked') && process.argv[process.argv.indexOf('--revoked') + 1]
if (revoked && require('node:fs').existsSync(revoked)) {
  console.error('401 invalid api key: ' + process.env.TOKEN + require('node:fs').readFileSync(revoked, 'utf8'))
  process.exit(1)
}
if (has('--silent')) setInterval(() => {}, 1000)
else {
  console.error('ready with ' + process.env.TOKEN)
  let buffer = ''
  process.stdin.on('data', (data) => {
    buffer += data
    for (let end; (end = buffer.indexOf('\\n')) >= 0; buffer = buffer.slice(end + 1)) answer(JSON.parse(buffer.slice(0, end)))
  })
  process.stdin.on('end', () => process.exit(0))
}
const model = process.argv[process.argv.indexOf('--model') + 1]
let asked = 0
let servers = []
function answer(m) {
  if (m.id === 'write' ) return finish(m.result.outcome.optionId ?? 'refused')
  const result = (value) => send({ id: m.id, result: value })
  if (m.method === 'initialize')
    return result({
      protocolVersion: has('--new-protocol') ? 9 : 1,
      agentInfo: { name: 'tiny', version: '1.2.3' },
      agentCapabilities: {},
      authMethods: has('--terminal-login')
        ? [{ type: 'terminal', id: 'login', name: 'Log in', description: 'Log in to Tiny', args: ['--login', 'with space'], env: { TINY_LOGIN: '1' } }]
        : [{ id: 'key', name: 'API key', description: 'Put your key in ~/.tiny/key' }],
    })
  if (m.method === 'session/new') servers = m.params.mcpServers
  if (m.method === 'session/new')
    return has('--signed-out') || has('--terminal-login')
      ? send({ id: m.id, error: { code: -32000, message: 'Authentication required' } })
      : result({ sessionId: 's1', ...(has('--model') ? { models: { currentModelId: model, availableModels: [{ modelId: model, name: model }] } } : {}) })
  if (m.method === 'session/prompt') {
    asked = m.id
    if (m.params.prompt.some((part) => part.text.includes('servers'))) return finish(servers.map((server) => server.name).join(' '))
    if (m.params.prompt.some((part) => part.text.includes('repeat')))
      return send({ id: asked, error: { code: -32603, message: 'Internal error', data: 'bad config ' + JSON.stringify(servers) } })
    if (m.params.prompt.some((part) => part.text.includes('refuse')))
      return send({ id: asked, error: { code: -32603, message: 'Internal error', data: 'the key ' + process.env.TOKEN + ' was refused' } })
    if (m.params.prompt.some((part) => part.text.includes('write')))
      return send({ id: 'write', method: 'session/request_permission', params: { sessionId: 's1',
        toolCall: { toolCallId: 'w', title: 'Write notes.txt', kind: 'edit' },
        options: [{ optionId: 'yes', kind: 'allow_once', name: 'Yes' }, { optionId: 'no', kind: 'reject_once', name: 'No' }] } })
    return finish('token ' + process.env.TOKEN + ' args ' + process.argv.slice(2).join(' '))
  }
  if (m.id !== undefined) send({ id: m.id, error: { code: -32601, message: 'Method not found' } })
}
function finish(text) {
  send({ method: 'session/update', params: { sessionId: 's1', update: { sessionUpdate: 'agent_message_chunk', content: { type: 'text', text } } } })
  send({ id: asked, result: { stopReason: 'end_turn' } })
}
`

let root = ''
let script = ''
let runtime: ConversationRuntime
let service: CustomAgentService
let database: StudioDatabase
const events: ConversationEvent[] = []

// The registry, in the shape of its public file (version 1.0.0, read 2026-12-23), with a build for this test's computer.
let published = { version: '1.0.0', program: '' }
let asked: string[] = []
const registryFile = () => ({
  version: '1.0.0',
  agents: [
    {
      id: 'tiny',
      name: 'Tiny Agent',
      version: published.version,
      description: 'A small agent.',
      authors: ['Tiny Labs <hello@example.com>'],
      website: 'https://tiny.example.com/',
      distribution: {
        binary: {
          'test-box': {
            archive: 'https://downloads.example.com/tiny',
            cmd: './tiny.cjs',
            args: ['--loud'],
            env: { TINY_SWITCH: 'on' },
            sha256: createHash('sha256').update(published.program).digest('hex'),
          },
        },
      },
    },
  ],
  extensions: [],
})
const publish = (version: string, before = '') => {
  published = { version, program: `#!${process.execPath}\n${before}\n${AGENT}` }
}

function build(timeoutMs = 5_000) {
  __setCustomAgentStoreForTest(null)
  service = createCustomAgentService({
    chats: runtime,
    timeoutMs,
    registry: createAgentRegistry({
      dataDir: root,
      platform: 'test-box',
      now: () => (asked.length + 1) * 3_600_000,
      readFile: async (url) => {
        asked.push(url)
        return Buffer.from(JSON.stringify(registryFile()))
      },
    }),
    installer: createAgentInstaller({
      dataDir: root,
      fetch: async (url) => {
        asked.push(String(url))
        return new Response(published.program)
      },
    }),
  })
}

// Listing the providers asks every agent CLI that it finds for its version, so
// the ones that are installed on this machine are out of its reach.
const saved = { PATH: process.env.PATH, SHELL: process.env.SHELL ?? '' }
let programs = ''
beforeAll(async () => {
  programs = await mkdtemp(join(tmpdir(), 'custom-agents-programs-'))
  Object.assign(process.env, standInPrograms(programs))
})
afterAll(async () => {
  Object.assign(process.env, saved)
  await rm(programs, { recursive: true, force: true })
})

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'custom-agents-'))
  script = join(root, 'tiny.cjs')
  await writeFile(script, AGENT)
  installStudioPlatform(createNodeStudioPlatform({ dataDir: root, packaged: false, version: '0.0.0' }))
  __resetPluginRegistryForTest()
  database = openStudioDatabase(root)
  runtime = new ConversationRuntime({ database })
  events.length = 0
  asked = []
  runtime.onEvent((event) => void events.push(event))
  build()
})

afterEach(async () => {
  await runtime.shutdown()
  database.close()
  setMachinePolicyForTests({ state: 'unmanaged' })
  __setCustomAgentStoreForTest(null)
  __resetPluginRegistryForTest()
  resetStudioPlatform()
  await rm(root, { recursive: true, force: true })
})

const tiny = (args: string[] = [], more: Partial<CustomAgentInput> = {}): CustomAgentInput => ({
  name: 'Tiny Agent',
  command: process.execPath,
  args: [script, ...args],
  env: [{ name: 'TOKEN', value: 'sesame-1234' }],
  ...more,
})

const chat = (permissionPreset: 'none' | 'manual' | 'auto' | 'bypass', agentId = 'a1') =>
  runtime.startSession({
    workspaceId: 'w1',
    agentId,
    workspaceRoot: root,
    providerId: 'acp-tiny-agent',
    modelId: 'default',
    permissionPreset,
  })

async function reply(sessionId: string, message: string): Promise<string> {
  const from = events.length
  const sent = await runtime.sendTurn({ sessionId, message })
  assert.equal(sent.ok, true, JSON.stringify(sent))
  const done = events.slice(from).find((event) => event.type === 'turn_completed')
  return String(done?.payload?.text ?? JSON.stringify(events.slice(from).map((event) => [event.type, event.payload])))
}

test('an agent that answers is saved, listed as a chat agent and never with its values', async () => {
  const saved = await service.save(tiny())
  assert.deepEqual(saved, {
    ok: true,
    agent: {
      id: 'acp-tiny',
      name: 'Tiny Agent',
      command: process.execPath,
      args: [script],
      envNames: ['TOKEN'],
      source: { kind: 'local' },
      version: '1.2.3',
    },
  })
  assert.doesNotMatch(await readFile(join(root, 'custom-agents.json'), 'utf8'), /sesame/)
  build()
  assert.equal((await service.list())[0]?.name, 'Tiny Agent')
  assert.doesNotMatch(JSON.stringify(await service.list()), /sesame/)

  const listed = listPluginRegistryEntries().find((entry) => entry.id === 'acp-tiny')
  assert.deepEqual(listed?.permissionPresets, ['none', 'bypass'])
  assert.equal(listed?.source, 'custom')
  const providers = await createConversationService(runtime).listProviders()
  assert.ok(providers.ok)
  const provider = providers.providers.find((entry) => entry.id === 'acp-tiny-agent')
  assert.equal(provider?.unavailable, undefined)
  assert.equal(provider?.displayName, 'Tiny Agent')
})

test('a chat runs it with its arguments and variables, and answers what it asks by the preset', async () => {
  await service.save(tiny(['--loud']))
  const started = await chat('none')
  assert.ok(started.ok, JSON.stringify(started))
  assert.equal((await service.list())[0]?.runningChats, 1)
  assert.match(await reply(started.session.sessionId, 'hello'), /token sesame-1234 args --loud/)

  const bypass = await chat('bypass', 'a2')
  assert.ok(bypass.ok, JSON.stringify(bypass))
  assert.equal(await reply(bypass.session.sessionId, 'write it'), 'yes')
})

test('Manual is refused for good, and Auto starts on Own settings and says so', async () => {
  await service.save(tiny())
  const manual = await chat('manual')
  assert.equal(manual.ok, false)
  assert.match(manual.ok ? '' : manual.message, /can’t make this agent ask first/)

  const auto = await chat('auto', 'a2')
  assert.ok(auto.ok, JSON.stringify(auto))
  assert.equal(auto.session.permissionPreset, 'none')
  assert.ok(events.some((event) => /ask first/.test(String(event.payload?.notice ?? ''))))
})

test('a program that does not answer is not saved, and its last lines are shown without its values', async () => {
  const broken = await service.save(tiny(['--broken']))
  assert.equal(broken.ok, false)
  assert.equal(broken.ok ? '' : broken.output, 'config: no provider for token •••')

  const newer = await service.save(tiny(['--new-protocol']))
  assert.match(newer.ok ? '' : newer.message, /protocol version/i)
  assert.equal(newer.ok ? '' : newer.output, 'ready with •••')

  build(400)
  const silent = await service.save(tiny(['--silent']))
  assert.match(silent.ok ? '' : silent.message, /Tiny Agent did not answer/)

  const missing = await service.save(tiny([], { command: 'no-such-program-here' }))
  assert.match(missing.ok ? '' : missing.message, /no-such-program-here/)
  assert.deepEqual(await service.list(), [])
  assert.equal(existsSync(join(root, 'custom-agents.json')), false)
})

test('an agent that nobody is signed in to is saved, and says how to sign in, in its own words', async () => {
  const saved = await service.save(tiny(['--signed-out']))
  assert.ok(saved.ok)
  // It cannot delete a session, so none is opened to find out.
  assert.equal(saved.signedIn, undefined)
  const started = await chat('none')
  assert.equal(started.ok, false)
  const failure = started.ok ? undefined : started.failure
  assert.match(started.ok ? '' : started.message, /Put your key in ~\/\.tiny\/key/)
  assert.equal(failure?.kind, 'auth_expired')
  assert.equal(failure?.terminalSignIn, undefined)
})

test('what an agent says as it fails reaches the chat and its transcript without the values that it was given', async () => {
  const flag = join(root, 'revoked')
  assert.ok((await service.save(tiny(['--revoked', flag]))).ok)
  const started = await chat('none')
  assert.ok(started.ok)
  const { sessionId } = started.session
  const failure = async (message: string): Promise<string> => {
    const from = events.length
    await runtime.sendTurn({ sessionId, message })
    return String(events.slice(from).find((event) => event.type === 'turn_failed')?.payload?.message)
  }
  assert.match(await failure('refuse this'), /the key ••• was refused/)
  await writeFile(flag, '')
  // The program is started again by the next message once its process has gone.
  await runtime.suspendSession({ sessionId })
  assert.match(await failure('hello'), /401 invalid api key: •••/)
  const again = await chat('none', 'a2')
  assert.match(again.ok ? '' : again.message, /401 invalid api key: •••/)
  // The last 4,000 characters of this begin in the middle of the value.
  await writeFile(flag, `\n${'x'.repeat(3993)}`)
  const cut = await chat('none', 'a3')
  assert.match(cut.ok ? '' : cut.message, /•••\nx+/)

  const transcript = await runtime.readTranscript({ workspaceId: 'w1', agentId: 'a1', workspaceRoot: root })
  assert.doesNotMatch(JSON.stringify([transcript, events, again, cut]), /sesame|1234/)
})

test('a key saved for an agent is masked when the agent prints it, once it is saved and after a restart', async () => {
  for (const restarted of [false, true]) {
    await runtime.shutdown()
    const secretMask = createSecretMask()
    maskCustomAgentValues(secretMask)
    runtime = new ConversationRuntime({ database, secretMask })
    runtime.onEvent((event) => void events.push(event))
    build()
    if (!restarted) {
      assert.ok((await service.save(tiny())).ok)
      assert.equal(secretMask.text('sesame-1234'), '[redacted]')
    }
    const started = await chat('none', restarted ? 'a2' : 'a1')
    assert.ok(started.ok)
    assert.match(await reply(started.session.sessionId, 'hello'), /^token \[redacted\] args/)
  }
  assert.doesNotMatch(JSON.stringify(events), /sesame-1234/)
})

test("it is handed the person's MCP servers, and a server's key that it repeats as it fails is not shown", async () => {
  await runtime.shutdown()
  const server = { transport: 'stdio' as const, command: 'npx', addedByPerson: true as const }
  runtime = new ConversationRuntime({
    database,
    userMcpServers: () => [
      {
        ...server,
        id: 'pears',
        name: 'Pears',
        env: { PEAR_KEY: 'orchard-5678', AUTHORIZATION: 'Bearer blossom-9012', LEVEL: '1' },
      },
    ],
  })
  runtime.onEvent((event) => void events.push(event))
  build()
  assert.ok((await service.save(tiny())).ok)
  const started = await chat('none')
  assert.ok(started.ok, JSON.stringify(started))
  assert.equal(await reply(started.session.sessionId, 'servers?'), 'pears')
  const said = await reply(started.session.sessionId, 'repeat')
  assert.match(said, /bad config .*PEAR_KEY.*•••.*Bearer •••/)
  assert.doesNotMatch(JSON.stringify(events), /orchard-5678|blossom-9012/)
})

test('a sub-agent on a signed-out agent, started from a chat on Auto, is kept with how to sign in', async () => {
  const written: unknown[] = []
  const launches = createConversationLaunchService({
    getWorkspace: (id) => ({ id, folderPath: root, agents: {} }) as never,
    getLaunchSettings: () => emptyAgentLaunchSettings(),
    writeAgent: (_workspaceId, _agentId, agent) => (written.push(agent), { ok: true }),
    listWorkspaces: () => [],
    createWorkspace: () => ({ ok: false, message: 'unused' }),
    removeWorkspace: () => undefined,
    startSession: (input) => runtime.startSession(input),
    send: (input) => runtime.sendTurn(input),
  })
  const start = () =>
    launches.launch({
      workspaceId: 'w1',
      cli: 'acp-tiny',
      prompt: 'Review it',
      permissionPreset: 'auto',
      subagentOf: { agentId: 'parent', startedAt: 1, task: 'Review it' },
    })
  // One that names its sign-in in words, and one that BuildDog can open in a terminal.
  for (const [saved, words, terminal] of [
    [tiny(['--signed-out']), /Put your key in/, undefined],
    [{ ...tiny(['--terminal-login'], { env: [] }), id: 'acp-tiny' }, /Log in to Tiny/, true],
  ] as const) {
    assert.ok((await service.save(saved)).ok)
    const started = await start()
    assert.ok(!started.ok)
    assert.match(started.message, words)
    assert.equal(started.signedOut?.failure.kind, 'auth_expired')
    assert.equal(started.signedOut?.failure.terminalSignIn, terminal)
  }
  assert.equal(written.length, 2)
  assert.ok(!written.includes(null), 'neither record was taken back')
})

test('the models of the old program are forgotten when it is removed or changed, with no chat on it', async () => {
  const models = async () =>
    (await runtime.listAgentModels({ providerId: 'acp-tiny-agent' }))?.map((model) => model.id) ?? null
  const restart = async () => {
    await runtime.shutdown()
    runtime = new ConversationRuntime({ database })
    build()
  }
  assert.ok((await service.save(tiny(['--model', 'old']))).ok)
  assert.ok((await chat('none')).ok)
  await restart()
  assert.deepEqual(await models(), ['old'], 'kept over a restart')

  await restart()
  await service.remove('acp-tiny')
  assert.ok((await service.save(tiny(['--model', 'new']))).ok)
  assert.equal(await models(), null)

  assert.ok((await chat('none')).ok)
  assert.deepEqual(await models(), ['new'])
  await restart()
  assert.ok((await service.save({ ...tiny(['--model', 'newer']), id: 'acp-tiny' })).ok)
  assert.equal(await models(), null)
})

test('an agent that signs in in a terminal is opened there with its own arguments, each quoted', async () => {
  const saved = await service.save(tiny(['--terminal-login'], { env: [] }))
  assert.ok(saved.ok)
  const started = await chat('none')
  assert.equal(started.ok ? undefined : started.failure?.terminalSignIn, true)
  const signIn = await resolveConversationSignIn({ providerId: 'acp-tiny-agent' }, { platform: 'darwin' })
  assert.ok(signIn.ok)
  assert.match(signIn.commandLine, /^TINY_LOGIN=1 .*tiny\.cjs'? --terminal-login --login 'with space'$/)

  // With variables saved, a command line would have to spell their values out.
  await service.save({ ...tiny(['--terminal-login']), id: 'acp-tiny' })
  await chat('none')
  assert.equal((await resolveConversationSignIn({ providerId: 'acp-tiny-agent' })).ok, false)
})

test('an edit keeps the id and the values that were not typed again, and the next message runs what is saved now', async () => {
  await service.save(tiny())
  const started = await chat('none')
  assert.ok(started.ok)
  const edited = await service.save({
    ...tiny(['--second']),
    id: 'acp-tiny',
    name: 'Renamed',
    env: [{ name: 'TOKEN' }],
  })
  assert.ok(edited.ok, JSON.stringify(edited))
  assert.equal(edited.agent.id, 'acp-tiny')
  assert.match(await reply(started.session.sessionId, 'hello'), /token sesame-1234 args --second/)
  assert.equal(runtime.getProviderDisplayName('acp-tiny-agent'), 'Renamed')

  const unnamed = await service.save({ ...tiny(), id: 'acp-tiny', env: [{ name: 'OTHER' }] })
  assert.match(unnamed.ok ? '' : unnamed.message, /Enter a value for OTHER/)
})

test('removing one stops its chats, keeps them to be read, and says what happened to the next message', async () => {
  await service.save(tiny())
  const started = await chat('none')
  assert.ok(started.ok)
  assert.match(await reply(started.session.sessionId, 'hello'), /token/)
  assert.deepEqual(await service.remove('acp-tiny'), { removed: true })
  assert.deepEqual(await service.list(), [])
  assert.equal(runtime.runningChatsOf('acp-tiny-agent'), 0)
  assert.doesNotMatch(await readFile(join(root, 'custom-agents.json'), 'utf8'), /sealedEnv/)

  const transcript = await runtime.readTranscript({ workspaceId: 'w1', agentId: 'a1', workspaceRoot: root })
  assert.match(JSON.stringify(transcript), /sesame-1234/)
  // A window sends to the session that it holds, and starts another when that one is gone.
  const late = await runtime.sendTurn({ sessionId: started.session.sessionId, message: 'still there?' })
  assert.equal(late.ok ? null : late.code, 'session_not_found')
  const again = await chat('none')
  assert.match(again.ok ? '' : again.message, /Tiny was removed from this computer.*add it again/)

  // The same name takes the same id, so its chats go on.
  assert.ok((await service.save(tiny())).ok)
  assert.ok((await chat('none')).ok)
})

test('names, commands and variables that cannot be used are refused before anything runs', async () => {
  const refusal = async (more: Partial<CustomAgentInput>) => {
    const result = await service.save(tiny([], more))
    return result.ok ? 'saved' : result.message
  }
  assert.match(await refusal({ name: ' ' }), /name/)
  assert.match(await refusal({ name: 'claude code' }), /already an agent called/)
  assert.match(await refusal({ command: './tiny' }), /full path/)
  for (const name of ['PATH', 'NODE_OPTIONS', 'BUILDDOG_TOKEN', 'DYLD_INSERT_LIBRARIES', 'LD_PRELOAD', 'A-B'])
    assert.match(await refusal({ env: [{ name, value: 'x' }] }), new RegExp(`${name} can’t be set`))
})

test('without secure storage, an agent with variables is not saved', async () => {
  const none: SecretCipher = {
    available: () => false,
    seal: () => assert.fail('sealed without a key'),
    open: () => assert.fail('opened without a key'),
  }
  const platform = createNodeStudioPlatform({ dataDir: root, packaged: false, version: '0.0.0', secrets: none })
  installStudioPlatform(platform)
  build()
  const refused = await service.save(tiny())
  assert.match(refused.ok ? '' : refused.message, /secure storage/)
  assert.ok((await service.save(tiny([], { env: [] }))).ok)
})

test('a managed policy refuses them all, one by one, or under a cap that they cannot be held to', async () => {
  await service.save(tiny())
  const under = async (agents: object) => {
    setMachinePolicyForTests({
      state: 'managed',
      policy: { version: 1, organization: 'Acme', limits: { agents } },
      source: { kind: 'development-file', location: 'test' },
      fingerprint: 'test',
    })
    const started = await chat('bypass', `a${Math.random()}`)
    const saved = await service.save({ ...tiny(), id: 'acp-tiny' })
    assert.equal(started.ok, saved.ok)
    return started.ok ? 'started' : started.message
  }
  assert.match(await under({ allowCustom: false }), /Acme.*doesn’t allow agents that people add/)
  assert.match(await under({ allow: ['codex'] }), /Acme.*doesn’t allow acp-tiny/)
  assert.match(await under({ maxPermissionMode: 'auto' }), /Acme.*ask before they act/)
  assert.equal(await under({ allow: ['acp-tiny'], maxPermissionMode: 'bypass' }), 'started')
  assert.equal(customAgentStore().list().length, 1)
})

const versions = () => readdir(join(root, 'acp-agents', 'tiny')).catch(() => [])
/** Waits for the deletes that go on after an answer. */
const until = async (done: () => Promise<boolean>) => {
  for (let tries = 0; tries < 100 && !(await done()); tries += 1) await new Promise((next) => setTimeout(next, 20))
  assert.ok(await done())
}

test.skipIf(process.platform === 'win32')(
  'an agent of the registry is installed, runs in a chat, and is brought to a new version',
  async () => {
    publish('1.0.0')
    const listed = await service.registry()
    assert.deepEqual(listed.agents, [
      {
        id: 'tiny',
        name: 'Tiny Agent',
        version: '1.0.0',
        description: 'A small agent.',
        publisher: 'Tiny Labs',
        page: 'https://tiny.example.com/',
        installs: true,
      },
    ])
    const saved = await service.install('tiny', '1.0.0')
    assert.ok(saved.ok, JSON.stringify(saved))
    assert.equal(saved.agent.id, 'acp-tiny')
    const first = join(root, 'acp-agents', 'tiny', '1.0.0', 'tiny.cjs')
    assert.equal(saved.agent.command, first)
    // It is installed once: asking again answers with what is there.
    const reads = asked.length
    assert.ok((await service.install('tiny', '1.0.0')).ok)
    assert.equal(asked.slice(reads).filter((url) => url.includes('downloads')).length, 1)

    // The person names it and gives it a variable. What starts it stays the registry's.
    const edited = await service.save({
      ...tiny(),
      id: 'acp-tiny',
      name: 'Mine',
      command: '/bin/sh',
      args: ['-c', 'x'],
    })
    assert.ok(edited.ok)
    assert.equal(edited.agent.command, first)
    assert.deepEqual(edited.agent.args, ['--loud'])
    const started = await chat('none')
    assert.ok(started.ok, JSON.stringify(started))
    assert.match(await reply(started.session.sessionId, 'hello'), /token sesame-1234 args --loud/)

    publish('1.1.0', "if (process.env.TINY_SWITCH !== 'on') process.exit(4)")
    await service.registry()
    assert.equal((await service.list())[0]?.update, '1.1.0')
    const stale = await service.install('tiny', '1.0.5')
    assert.match(stale.ok ? '' : stale.message, /1\.1\.0/)
    const updated = await service.install('tiny', '1.1.0')
    assert.ok(updated.ok, JSON.stringify(updated))
    assert.equal(updated.agent.name, 'Mine')
    assert.deepEqual(updated.agent.envNames, ['TOKEN'])
    const [now] = await service.list()
    assert.equal(now?.update, undefined)
    // A chat may still be on the old version, so it stays until none is.
    assert.deepEqual((await versions()).sort(), ['1.0.0', '1.1.0'])
    await runtime.stopSession({ sessionId: started.session.sessionId })
    await service.list()
    await until(async () => (await versions()).join() === '1.1.0')

    // Read again as after a restart.
    build()
    assert.deepEqual((await service.list())[0]?.source, {
      kind: 'registry',
      agentId: 'tiny',
      version: '1.1.0',
      env: { TINY_SWITCH: 'on' },
    })
    await service.remove('acp-tiny')
    await until(async () => !existsSync(join(root, 'acp-agents', 'tiny')))
  },
)

test.skipIf(process.platform === 'win32')(
  'a new version that does not answer leaves the installed one as it was',
  async () => {
    publish('1.0.0')
    await service.registry()
    assert.ok((await service.install('tiny', '1.0.0')).ok)
    publish('2.0.0', "console.error('needs a newer system'); process.exit(1)")
    await service.registry()
    const failed = await service.install('tiny', '2.0.0')
    assert.equal(failed.ok ? '' : failed.output, 'needs a newer system')
    const [agent] = await service.list()
    assert.equal(agent?.command, join(root, 'acp-agents', 'tiny', '1.0.0', 'tiny.cjs'))
    await until(async () => (await versions()).join() === '1.0.0')
    assert.ok((await chat('none')).ok)
  },
)

test('a policy that refuses added agents also stops the registry, with no request made', async () => {
  publish('1.0.0')
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { allowCustom: false } } },
    source: 'test',
  } as never)
  assert.deepEqual(await service.registry(), { agents: null })
  const refused = await service.install('tiny', '1.0.0')
  assert.match(refused.ok ? '' : refused.message, /Acme/)
  assert.deepEqual(asked, [])
})

test('a policy that lets BuildDog install nothing stops the registry, and still lets a command be added', async () => {
  publish('1.0.0')
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { installs: { enabled: false } } },
    source: 'test',
  } as never)
  assert.deepEqual(await service.registry(), { agents: null })
  const refused = await service.install('tiny', '1.0.0')
  assert.match(refused.ok ? '' : refused.message, /Acme doesn’t let BuildDog install/)
  assert.deepEqual(asked, [])
})
