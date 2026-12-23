import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { Duplex, PassThrough } from 'node:stream'

import { afterEach, test } from 'vitest'

import { conversationProviderForCli } from '../../shared/conversation-harness'
import type { SignIns } from '../machine/machine-sign-in'
import {
  applyGatewayLaunchTokenChanges,
  issueGatewayLaunchToken,
  resolveGatewayLaunchToken,
  revokeGatewayLaunchToken,
} from '../core/gateway-launch-tokens'
import {
  connectLineClient,
  createFakeAuthenticator,
  hello,
  OWNER_TOKEN,
  pairFakeClient,
  startTestServer,
} from './studio-rpc.test-helper'

// What the desktop that holds a machine's Studio asks of it
// (`environment-access.ts`): a ticket for one of its windows, asked by its
// shell connection alone, and a CLI's sign-in with no terminal, an owner's.

const cleanups: Array<() => unknown> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

type Frame = Record<string, unknown>

/** A connection the server is told is the desktop's shell (`connectShellStream`), saying hello as the owner. */
async function shellOf(server: Awaited<ReturnType<typeof startTestServer>>['server']) {
  const toServer = new PassThrough()
  const toClient = new PassThrough()
  const serverSide = new Duplex({
    read() {},
    write(chunk, _encoding, callback) {
      toClient.write(chunk)
      callback()
    },
  })
  toServer.on('data', (chunk: Buffer) => serverSide.push(chunk))
  server.attach(serverSide, { authenticator: createFakeAuthenticator(), ownWindow: false, shell: true })
  const frames: Frame[] = []
  let buffer = ''
  toClient.setEncoding('utf8')
  toClient.on('data', (chunk: string) => {
    buffer += chunk
    for (let newline = buffer.indexOf('\n'); newline !== -1; newline = buffer.indexOf('\n')) {
      frames.push(JSON.parse(buffer.slice(0, newline)) as Frame)
      buffer = buffer.slice(newline + 1)
    }
  })
  const until = async (match: (frame: Frame) => boolean) => {
    for (let tries = 0; tries < 400; tries++) {
      const found = frames.find(match)
      if (found) return found
      await new Promise((resolve) => setTimeout(resolve, 5))
    }
    throw new Error(`No matching frame in ${JSON.stringify(frames)}`)
  }
  cleanups.push(() => toServer.end())
  toServer.write(`${JSON.stringify(hello({ token: OWNER_TOKEN }, { client: { name: 'BuildDog' } }))}\n`)
  const welcome = await until((frame) => frame.t === 'welcome')
  let sequence = 0
  return {
    welcome,
    send: (frame: Record<string, unknown>) => void toServer.write(`${JSON.stringify(frame)}\n`),
    until,
    async request(method: string, params: Record<string, unknown>) {
      const id = `s${++sequence}`
      toServer.write(`${JSON.stringify({ t: 'req', id, method, params })}\n`)
      return until((frame) => frame.t === 'res' && frame.id === id)
    },
  }
}

/** A line client on the owner socket: an owner, but not the desktop's shell. */
async function lineClient(path: string, token: string) {
  const client = await connectLineClient(path)
  cleanups.push(() => client.close())
  client.send(hello({ token }))
  const welcome = (await client.next((frame) => frame.t === 'welcome')) as unknown as Frame
  let sequence = 0
  return {
    welcome,
    async request(method: string, params: Record<string, unknown>): Promise<Frame> {
      const id = `c${++sequence}`
      client.send({ t: 'req', id, method, params })
      return (await client.next((frame) => frame.t === 'res' && frame.id === id)) as unknown as Frame
    },
  }
}

const errorCode = (answer: unknown) => (answer as { error?: { code?: string } }).error?.code ?? null

test('only the shell that holds this Studio is given a ticket for one of its windows', async () => {
  const asked: Array<{ windowKey: string; origin: string }> = []
  const started = await startTestServer({
    environmentAccess: {
      windowTicket: async (request) => {
        asked.push(request)
        return { token: 'ticket-1', path: '/ws?ticket=ticket-1' }
      },
      revokeWindow: () => undefined,
    },
  })
  cleanups.push(() => started.dispose())

  const shell = await shellOf(started.server)
  assert.ok((shell.welcome.capabilities as string[]).includes('window-tickets'))
  const minted = await shell.request('environment.windowTicket', { windowKey: 'w1', origin: 'file://' })
  assert.deepEqual(minted.result, { token: 'ticket-1', path: '/ws?ticket=ticket-1' })
  assert.deepEqual(asked, [{ windowKey: 'w1', origin: 'file://' }])

  // An owner on the socket is the owner, but not the desktop's shell.
  const owner = await lineClient(started.path, OWNER_TOKEN)
  assert.equal(
    errorCode(await owner.request('environment.windowTicket', { windowKey: 'w2', origin: 'file://' })),
    'owner_required',
  )
  // A paired app, whatever it was granted, is not an owner at all.
  const paired = await lineClient(
    started.path,
    pairFakeClient(started.auth, 'chat-app', ['conversation:read', 'conversation:operate', 'settings:write']),
  )
  assert.equal(
    errorCode(await paired.request('environment.windowTicket', { windowKey: 'w3', origin: 'file://' })),
    'owner_required',
  )
  assert.equal(asked.length, 1)

  assert.equal(
    errorCode(await shell.request('environment.windowTicket', { windowKey: '', origin: 'file://' })),
    'invalid_params',
  )
})

test('a Studio no desktop holds over its front door offers no window tickets', async () => {
  const started = await startTestServer()
  cleanups.push(() => started.dispose())
  const shell = await shellOf(started.server)
  assert.ok(!(shell.welcome.capabilities as string[]).includes('window-tickets'))
  assert.equal(
    errorCode(await shell.request('environment.windowTicket', { windowKey: 'w1', origin: 'file://' })),
    'unavailable',
  )
})

/** A sign-in table that records its steps; `wait` ends when told. */
function fakeSignIns() {
  const steps: string[] = []
  let finish: (done: { ok: true }) => void = () => undefined
  const table = {
    async start(cli: string, _setup?: unknown, _chat?: unknown, elsewhere?: boolean) {
      steps.push(`start ${cli}${elsewhere ? ' from elsewhere' : ''}`)
      return { ok: true as const, id: 'login-1', url: 'https://example.test/device', code: 'ABCD-1234', paste: false }
    },
    paste(id: string, code: string) {
      steps.push(`paste ${id} ${code}`)
      return { ok: true }
    },
    wait(id: string) {
      steps.push(`wait ${id}`)
      return new Promise<{ ok: true }>((resolve) => (finish = resolve))
    },
    cancel(id: string) {
      steps.push(`cancel ${id}`)
    },
    stopAll() {},
  } as unknown as SignIns
  return { steps, table, finish: () => finish({ ok: true }) }
}

test('a CLI is signed in on the machine by its provider, one step per command id, and only by an owner', async () => {
  const signIns = fakeSignIns()
  const started = await startTestServer({ signIns: async () => signIns.table })
  cleanups.push(() => started.dispose())
  const owner = await lineClient(started.path, OWNER_TOKEN)
  assert.ok((owner.welcome.capabilities as string[]).includes('provider-sign-in-flow'))
  const codex = conversationProviderForCli('codex')!

  const begun = await owner.request('providers.signInStart', { commandId: 'c-start', providerId: codex })
  assert.deepEqual(begun.result, {
    ok: true,
    id: 'login-1',
    url: 'https://example.test/device',
    code: 'ABCD-1234',
    paste: false,
  })
  // The same command again is the same login, not a second one.
  const again = await owner.request('providers.signInStart', { commandId: 'c-start', providerId: codex })
  assert.deepEqual(again.result, begun.result)

  const waiting = owner.request('providers.signInWait', { commandId: 'c-wait', id: 'login-1' })
  await new Promise((resolve) => setTimeout(resolve, 20))
  signIns.finish()
  assert.deepEqual((await waiting).result, { ok: true })
  assert.deepEqual((await owner.request('providers.signInCancel', { commandId: 'c-cancel', id: 'login-1' })).result, {
    ok: true,
  })
  assert.deepEqual(signIns.steps, ['start codex', 'wait login-1', 'cancel login-1'])

  // A provider with no CLI is told so, and nothing runs.
  const none = await owner.request('providers.signInStart', { commandId: 'c-none', providerId: 'no-such-provider' })
  assert.equal((none.result as { ok: boolean }).ok, false)
  assert.equal(signIns.steps.length, 3)

  // A paired app that may change settings is still not an owner.
  const paired = await lineClient(started.path, pairFakeClient(started.auth, 'settings-app', ['settings:write']))
  assert.equal(
    errorCode(await paired.request('providers.signInStart', { commandId: 'p-start', providerId: codex })),
    'owner_required',
  )
  assert.equal(signIns.steps.length, 3)
})

test('a sign-in knows when the person is at another machine: a paired device, or the desktop of an SSH machine', async () => {
  const providerId = conversationProviderForCli('claude-code')!
  const startedBy = async (clientId: string, hostKind?: 'ssh' | 'wsl') => {
    const signIns = fakeSignIns()
    const started = await startTestServer({
      signIns: async () => signIns.table,
      ...(hostKind ? { hostKind } : {}),
    })
    cleanups.push(() => started.dispose())
    const token = clientId === 'owner' ? OWNER_TOKEN : pairFakeClient(started.auth, clientId, ['settings:write'])
    if (clientId !== 'owner') started.auth.grants.get(clientId)!.owner = true
    await (await lineClient(started.path, token)).request('providers.signInStart', { commandId: 'c', providerId })
    return signIns.steps
  }
  const elsewhere = ['start claude-code from elsewhere']
  const maybeHere = ['start claude-code']
  assert.deepEqual(await startedBy('tailnet:dev-1'), elsewhere)
  assert.deepEqual(await startedBy('owner', 'ssh'), elsewhere)
  assert.deepEqual(await startedBy('owner'), maybeHere)
  assert.deepEqual(await startedBy('owner', 'wsl'), maybeHere)
  assert.deepEqual(await startedBy('web:tab', 'ssh'), maybeHere)
})

test('a Studio with a terminal beside it offers no sign-in without one', async () => {
  const started = await startTestServer()
  cleanups.push(() => started.dispose())
  const owner = await lineClient(started.path, OWNER_TOKEN)
  assert.ok(!(owner.welcome.capabilities as string[]).includes('provider-sign-in-flow'))
  assert.equal(
    errorCode(await owner.request('providers.signInStart', { commandId: 'c1', providerId: 'codex' })),
    'unavailable',
  )
})

test('a window is revoked only for the shell, and a Studio that admits no device mints no device ticket', async () => {
  const revoked: string[] = []
  const started = await startTestServer({
    environmentAccess: {
      windowTicket: async () => ({ token: 't', path: '/ws?ticket=t' }),
      revokeWindow: (windowKey) => revoked.push(windowKey),
    },
  })
  cleanups.push(() => started.dispose())
  const shell = await shellOf(started.server)
  // A Studio that admits no device says so, and mints none.
  assert.ok(!(shell.welcome.capabilities as string[]).includes('device-tickets'))
  const asked = await shell.request('environment.deviceTicket', {
    deviceId: 'phone-1',
    name: 'Phone',
    scopes: ['conversation:read'],
    environmentId: 'env-test',
  })
  assert.equal(asked.ok, false, JSON.stringify(asked))

  assert.deepEqual((await shell.request('environment.revokeWindow', { windowKey: 'window-3-2' })).result, {
    revoked: true,
  })
  assert.deepEqual(revoked, ['window-3-2'])

  const owner = await lineClient(started.path, OWNER_TOKEN)
  assert.equal(
    errorCode(await owner.request('environment.revokeWindow', { windowKey: 'window-3-2' })),
    'owner_required',
  )
  assert.equal(revoked.length, 1)
})

test('what stopping the Studio would end is told to the shell that holds it, and to nobody else', async () => {
  const work = {
    working: true,
    schedules: [{ id: 'sa-1', title: 'Triage', nextRunAt: 5 }],
    watches: [],
    messages: 1,
    resumes: 0,
    compactions: 0,
    terminals: 0,
  }
  const started = await startTestServer({ work: () => work })
  cleanups.push(() => started.dispose())
  const shell = await shellOf(started.server)
  assert.ok((shell.welcome.capabilities as string[]).includes('environment-work'))
  assert.deepEqual((await shell.request('environment.work', {})).result, work)
  // An owner's own client, not the shell: refused, as every shell method is.
  const owner = await lineClient(started.path, OWNER_TOKEN)
  assert.equal(errorCode(await owner.request('environment.work', {})), 'owner_required')

  // A Studio no desktop holds does not offer it.
  const plain = await startTestServer()
  cleanups.push(() => plain.dispose())
  const plainShell = await shellOf(plain.server)
  assert.equal((plainShell.welcome.capabilities as string[]).includes('environment-work'), false)
})

test("a WSL terminal agent's launch tokens are told to the distribution's Studio by the shell alone, and prove that agent there", async () => {
  const started = await startTestServer({
    launchTokens: (change) => applyGatewayLaunchTokenChanges('environment-owner', change),
  })
  cleanups.push(() => started.dispose())
  const shell = await shellOf(started.server)
  assert.ok((shell.welcome.capabilities as string[]).includes('environment-launch-tokens'))
  const token = `selaunch_${'a'.repeat(43)}`
  const other = `selaunch_${'b'.repeat(43)}`
  const digest = (value: string) => createHash('sha256').update(value).digest('hex')
  const identity = { workspaceId: 'ws-1', agentId: 'agent-1', cliId: 'claude-code' }
  // A chat of this Studio's own, whose agent this Studio launched: not the desktop's to drop.
  const native = issueGatewayLaunchToken({ workspaceId: 'ws-native', agentId: 'native-chat' })
  try {
    // Only the digest crosses; the gateway here then takes the agent from the token.
    assert.deepEqual(
      (await shell.request('environment.launchTokens', { tokens: [{ digest: digest(token), identity }] })).result,
      { held: 1 },
    )
    assert.deepEqual(resolveGatewayLaunchToken(token), identity)
    assert.equal(resolveGatewayLaunchToken(other), null, 'a token the desktop never named proves nothing')

    // A reconnect names every live token again; one revoked meanwhile goes.
    await shell.request('environment.launchTokens', {
      tokens: [{ digest: digest(other), identity: { workspaceId: 'ws-2', agentId: 'agent-2' } }],
      replace: true,
    })
    assert.equal(resolveGatewayLaunchToken(token), null)
    assert.equal(resolveGatewayLaunchToken(other)?.agentId, 'agent-2')
    assert.equal(
      resolveGatewayLaunchToken(native)?.agentId,
      'native-chat',
      "the desktop's reconnect replaces only the tokens it told, not this Studio's own chats'",
    )
    await shell.request('environment.launchTokens', { tokens: [{ digest: digest(other), identity: null }] })
    assert.equal(resolveGatewayLaunchToken(other), null, 'revoked with its terminal')

    // A token itself, or an identity no launch has, is refused.
    assert.equal(
      errorCode(await shell.request('environment.launchTokens', { tokens: [{ digest: token, identity }] })),
      'invalid_params',
    )
    assert.equal(
      errorCode(await shell.request('environment.launchTokens', { tokens: [{ digest: digest(token), identity: {} }] })),
      'invalid_params',
    )

    // An owner's own client, not the shell: refused, as every shell method is.
    const owner = await lineClient(started.path, OWNER_TOKEN)
    assert.equal(
      errorCode(await owner.request('environment.launchTokens', { tokens: [{ digest: digest(token), identity }] })),
      'owner_required',
    )
    assert.equal(resolveGatewayLaunchToken(token), null)
  } finally {
    revokeGatewayLaunchToken(native)
    applyGatewayLaunchTokenChanges('environment-owner', { tokens: [], replace: true })
  }

  // A Studio that runs no desktop's terminal agents does not offer it.
  const plain = await startTestServer()
  cleanups.push(() => plain.dispose())
  const plainShell = await shellOf(plain.server)
  assert.equal((plainShell.welcome.capabilities as string[]).includes('environment-launch-tokens'), false)
})

test("a WSL terminal's launch files and processes are the shell's alone to ask of the distribution's Studio", async () => {
  const asked: unknown[] = []
  const started = await startTestServer({
    terminalHost: {
      launchFiles: (params) => {
        asked.push(params)
        return { paths: (params.write ?? []).map((file) => `/home/dev/sessions/${file.path}`) }
      },
      processes: async (ask) => {
        asked.push(ask)
        return ask.op === 'snapshot' ? { verdicts: { 'sid-a-1': 'busy_cpu' } } : { killed: [7] }
      },
      pluginCopy: async () => {
        asked.push('pluginCopy')
        return {
          pluginDirs: ['/home/dev/data/terminal-plugin/builddog'],
          skillPluginDirs: {},
          statusLineScriptPath: null,
        }
      },
    },
  })
  cleanups.push(() => started.dispose())
  const shell = await shellOf(started.server)
  assert.ok((shell.welcome.capabilities as string[]).includes('environment-terminal-host'))
  assert.deepEqual(
    (await shell.request('environment.launchFiles', { write: [{ path: 'sid-a-1.sh', b64: 'eA==' }] })).result,
    { paths: ['/home/dev/sessions/sid-a-1.sh'] },
  )
  assert.deepEqual(
    (await shell.request('environment.terminalProcesses', { op: 'snapshot', keys: ['sid-a-1'] })).result,
    {
      verdicts: { 'sid-a-1': 'busy_cpu' },
    },
  )
  assert.deepEqual(
    (await shell.request('environment.terminalProcesses', { op: 'kill', cliSessionId: 'aaaa', key: 'sid-a-1' })).result,
    { killed: [7] },
  )
  // The plugin copy: nothing needs to cross. An older desktop's list of area
  // skills, which this desktop still sends empty, is accepted and not read.
  const copy = {
    pluginDirs: ['/home/dev/data/terminal-plugin/builddog'],
    skillPluginDirs: {},
    statusLineScriptPath: null,
  }
  for (const params of [{}, { enabledSkills: [] }, { enabledSkills: ['studio-canvas'] }]) {
    assert.deepEqual((await shell.request('environment.pluginCopy', params)).result, copy)
    assert.equal(asked.at(-1), 'pluginCopy')
  }
  // Paths that leave the launch directory, and asks of no shape, are refused before they are served.
  for (const params of [
    { write: [{ path: '../../.bashrc', b64: '' }] },
    { write: [{ path: '/etc/passwd', b64: '' }] },
    { remove: ['a/b'] },
    {},
  ])
    assert.equal(errorCode(await shell.request('environment.launchFiles', params)), 'invalid_params')
  assert.equal(
    errorCode(await shell.request('environment.terminalProcesses', { op: 'kill', cliSessionId: '', key: '' })),
    'invalid_params',
  )
  assert.equal(
    errorCode(await shell.request('environment.terminalProcesses', { op: 'snapshot', keys: ['$(rm -rf /)'] })),
    'invalid_params',
  )
  const servedBefore = asked.length
  // An owner's own client, not the shell: refused, as every shell method is.
  const owner = await lineClient(started.path, OWNER_TOKEN)
  assert.equal(errorCode(await owner.request('environment.terminalProcesses', { op: 'endAll' })), 'owner_required')
  assert.equal(
    errorCode(await owner.request('environment.launchFiles', { write: [{ path: 'x.sh', b64: '' }] })),
    'owner_required',
  )
  assert.equal(errorCode(await owner.request('environment.pluginCopy', { enabledSkills: [] })), 'owner_required')
  assert.equal(asked.length, servedBefore, 'nothing refused reached the distribution')

  // A Studio that runs no desktop's terminals does not offer them.
  const plain = await startTestServer()
  cleanups.push(() => plain.dispose())
  const plainShell = await shellOf(plain.server)
  assert.equal((plainShell.welcome.capabilities as string[]).includes('environment-terminal-host'), false)
})

test("git, the home, CLI detection and runs on a WSL distribution are the shell's alone to ask of its Studio", async () => {
  const asked: unknown[] = []
  const pathListeners = new Set<() => void>()
  const started = await startTestServer({
    machine: {
      git: async (ask) => {
        asked.push(ask)
        return { code: 0, stdout: 'true\n', stderr: '', timedOut: false }
      },
      home: () => ({ home: '/home/dev', env: { CODEX_HOME: '/home/dev/.codex' } }),
      detectClis: async (requests, options) => {
        asked.push({ requests, options })
        return [{ found: false }]
      },
      run: async (ask) => {
        asked.push(ask)
        return { code: 0, stdout: 'gh version 2\n', stderr: '', timedOut: false }
      },
      onPathsChanged: (listener) => {
        pathListeners.add(listener)
        return () => void pathListeners.delete(listener)
      },
    },
  })
  cleanups.push(() => started.dispose())
  const shell = await shellOf(started.server)
  assert.ok((shell.welcome.capabilities as string[]).includes('environment-machine'))
  const ask = { cwd: '/home/dev/repo', args: ['rev-parse', '--is-inside-work-tree'], timeoutMs: 10_000 }
  assert.deepEqual((await shell.request('environment.git', ask)).result, {
    code: 0,
    stdout: 'true\n',
    stderr: '',
    timedOut: false,
  })
  assert.deepEqual(asked, [ask])
  assert.deepEqual((await shell.request('environment.home', {})).result, {
    home: '/home/dev',
    env: { CODEX_HOME: '/home/dev/.codex' },
  })
  assert.deepEqual(
    (await shell.request('environment.detectClis', { requests: [{ binary: 'claude' }], force: true })).result,
    { results: [{ found: false }] },
  )
  assert.deepEqual(asked.at(-1), { requests: [{ binary: 'claude' }], options: { force: true } })
  const run = { argv: ['gh', '--version'], timeoutMs: 5_000 }
  assert.deepEqual((await shell.request('environment.run', run)).result, {
    code: 0,
    stdout: 'gh version 2\n',
    stderr: '',
    timedOut: false,
  })
  // A run always has a deadline, and an argv, never a shell string.
  for (const params of [{ argv: ['gh'] }, { argv: 'gh --version', timeoutMs: 5_000 }, { argv: [], timeoutMs: 5_000 }])
    assert.equal(errorCode(await shell.request('environment.run', params)), 'invalid_params')
  assert.equal(
    errorCode(await shell.request('environment.detectClis', { requests: [{ binary: '' }] })),
    'invalid_params',
  )
  asked.length = 1
  for (const params of [
    { ...ask, cwd: 'C:\\repo' },
    { ...ask, args: 'status' },
    { ...ask, args: ['a\0b'] },
    { ...ask, timeoutMs: 0 },
    { ...ask, env: { 'BAD-NAME': 'x' } },
    { ...ask, stdinB64: '***' },
  ])
    assert.equal(errorCode(await shell.request('environment.git', params)), 'invalid_params')
  assert.equal(asked.length, 1, 'nothing refused reached the distribution')
  const owner = await lineClient(started.path, OWNER_TOKEN)
  assert.equal(errorCode(await owner.request('environment.git', ask)), 'owner_required')
  assert.equal(errorCode(await owner.request('environment.home', {})), 'owner_required')
  assert.equal(errorCode(await owner.request('environment.run', run)), 'owner_required')
  assert.equal(asked.length, 1)
  // A CLI installed on the PATH is said on a stream the desktop follows.
  shell.send({ t: 'sub', id: 'p1', topic: 'environment.cliPathsChanged', params: {} })
  for (let tries = 0; tries < 100 && pathListeners.size === 0; tries++)
    await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(pathListeners.size, 1)
  for (const listener of pathListeners) listener()
  const pushed = await shell.until((frame) => frame.t === 'push' && (frame as { sub?: string }).sub === 'p1')
  assert.deepEqual((pushed as { payload?: unknown }).payload, {})

  const plain = await startTestServer()
  cleanups.push(() => plain.dispose())
  const plainShell = await shellOf(plain.server)
  assert.equal((plainShell.welcome.capabilities as string[]).includes('environment-machine'), false)
})

test('no Studio takes a hand-over any more: an older desktop asking is told there is no such method', async () => {
  const started = await startTestServer({})
  cleanups.push(() => started.dispose())
  const shell = await shellOf(started.server)
  assert.equal((shell.welcome.capabilities as string[]).includes('environment-adopt'), false)
  const records = [{ kind: 'workspace', id: 'ws-1', digest: 'a'.repeat(64), body: { id: 'ws-1' } }]
  assert.equal(
    errorCode(await shell.request('environment.adopt', { commandId: 'h-1', migrationId: 'm-1', records })),
    'unknown_method',
  )
})

test('a paired device is listed no machine that this desktop holds: it is carried to one only by naming its id in a ticket', async () => {
  const started = await startTestServer()
  cleanups.push(() => started.dispose())
  const phone = await lineClient(started.path, pairFakeClient(started.auth, 'phone', ['conversation:read']))
  assert.ok(!(phone.welcome.capabilities as string[]).includes('relayed-environments'))
  assert.equal(errorCode(await phone.request('environment.relayed', {})), 'unknown_method')
})

test('a device ticket is the shell’s alone, never beyond the carried ceiling, only for this Studio’s id, and goes with the shell', async () => {
  // Served by a container's Studio, and by a WSL distribution's or an SSH machine's, which carry the owner's own devices.
  const asked: Array<{ deviceId: string; scopes: readonly string[]; asOwner: boolean; owner: string }> = []
  const closedOwners: string[] = []
  const started = await startTestServer({
    environmentAccess: {
      windowTicket: async () => ({ token: 't', path: '/ws?ticket=t' }),
      revokeWindow: () => undefined,
      deviceTicket: async (request) => {
        asked.push(request)
        return { token: 'device-1', path: '/device?ticket=device-1' }
      },
      ownerClosed: (owner) => closedOwners.push(owner),
    },
  })
  cleanups.push(() => started.dispose())
  const shell = await shellOf(started.server)
  assert.ok((shell.welcome.capabilities as string[]).includes('device-tickets'))
  const ask = { deviceId: 'phone-1', name: 'android-phone', scopes: ['conversation:read'], environmentId: 'env-test' }

  const minted = await shell.request('environment.deviceTicket', ask)
  assert.deepEqual(minted.result, { token: 'device-1', path: '/device?ticket=device-1' })
  assert.deepEqual(asked[0]!.scopes, ['conversation:read'])
  // Not the owner's own unless the desktop says that the device is the owner's own there.
  assert.equal(asked[0]!.asOwner, false)

  // A container made again, or another server on the same route, has another id: a ticket for the one before is refused.
  assert.equal(
    errorCode(await shell.request('environment.deviceTicket', { ...ask, environmentId: 'env-made-again' })),
    'not_found',
  )
  // The owner's own device on the desktop is carried as the owner's own, with what it holds there.
  const ownersDevice = { ...ask, scopes: ['conversation:read', 'files:write', 'settings:write'], owner: true }
  assert.equal((await shell.request('environment.deviceTicket', ownersDevice)).ok, true)
  assert.equal(asked[1]!.asOwner, true)
  assert.deepEqual(asked[1]!.scopes, ['conversation:read', 'files:write', 'settings:write'])
  // Deciding who else reaches this Studio is no device's, and an owner that is not a yes or a no is refused.
  assert.equal(
    errorCode(
      await shell.request('environment.deviceTicket', { ...ask, scopes: ['conversation:read', 'access:manage'] }),
    ),
    'invalid_params',
  )
  assert.equal(errorCode(await shell.request('environment.deviceTicket', { ...ask, owner: 'yes' })), 'invalid_params')
  const owner = await lineClient(started.path, OWNER_TOKEN)
  assert.equal(errorCode(await owner.request('environment.deviceTicket', ask)), 'owner_required')
  assert.equal(asked.length, 2)

  // The shell connection that asked closes: the devices it carried go with it.
  shell.send({ t: 'bye' })
  for (let tries = 0; tries < 200 && closedOwners.length === 0; tries++)
    await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(closedOwners.length > 0, true)
  assert.equal(closedOwners.includes(asked[0]!.owner), true)
})
