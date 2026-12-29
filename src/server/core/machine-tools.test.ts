import { expect, test } from 'vitest'

import { StudioError, type StudioClient } from '../../../packages/client-runtime/src/public'
import type { EnvironmentRoute } from '../../../packages/studio-protocol/src/environment'
import type { EnvironmentClients } from '../../shared/environment-clients'
import type { EnvironmentEntry } from '../../shared/environments'
import type { McpConnectionContext } from '../../shared/modules/mcp-tools'
import { localOnlyGatewayToolReason } from '../../main/automation/tailnet/tailnet-scopes'
import { agentRouteOf } from './environment-chat-calls'
import { LOGINS_ENV } from '../../main/environments/container/container-logins'
import { createMachineTools } from './machine-tools'
import { serverPlaceOf, type ServerPlace } from './server-place'
import { createPairedDesktopClients, withPairedDesktops } from './paired-desktop-clients'

// `machine.list`: every other machine this computer reaches is named, with
// whether it answers and the chats on it by the address the chat tools take.
// Every machine's Studio here is a stand-in; no real second desktop is asked.

const ENV = (letter: string) =>
  `${letter.repeat(8)}-${letter.repeat(4)}-4${letter.repeat(3)}-8${letter.repeat(3)}-${letter.repeat(12)}`
const PAIRED = ENV('a')
const SSH = ENV('b')
const CONTAINER = ENV('c')

function entry(
  name: string,
  routes: EnvironmentRoute[],
  environmentId: string | null,
  state: EnvironmentEntry['connection']['state'] = 'up',
  more: Partial<EnvironmentEntry> = {},
): EnvironmentEntry {
  return {
    environmentId: environmentId as EnvironmentEntry['environmentId'],
    displayName: name,
    routes,
    machine: { kind: 'local' },
    descriptor: null,
    connection: { state, detail: null, lastReachedAt: null },
    compatibility: 'compatible',
    ...more,
  }
}

/** A machine's Studio that answers its two lists. */
function studio(answer: (method: string) => unknown): StudioClient {
  return { request: async (method: string) => answer(method), supports: () => true } as unknown as StudioClient
}

const desk = studio((method) =>
  method === 'workspaces.list'
    ? {
        workspaces: [
          { id: 'ws-old', name: 'Older', folderPath: '/Users/dev/site', agentIds: ['agent-2'], recencyAt: 1 },
          {
            id: 'ws-new',
            name: 'Ship the release',
            folderPath: '/Users/dev/worktrees/app-3',
            worktree: { branch: 'agent/ship', projectFolder: '/Users/dev/app' },
            agentIds: ['agent-1'],
            recencyAt: 9,
          },
          { id: 'ws-done', name: 'Settled', folderPath: '/Users/dev/app', agentIds: ['agent-3'], settledAt: 5 },
          { id: 'ws-window', name: 'A window with no chat', folderPath: '/Users/dev/app' },
        ],
      }
    : {
        conversations: [
          { workspaceId: 'ws-new', agentId: 'agent-1', title: 'Ship', phase: 'waiting_for_approval' },
          { workspaceId: 'ws-old', agentId: 'agent-2', title: 'Older', phase: 'running' },
        ],
      },
)

function clientsOf(byRoute: Record<string, () => Promise<StudioClient>>, names: Record<string, string> = {}) {
  const asked: string[] = []
  const clients: EnvironmentClients = {
    onConnected: () => () => undefined,
    clientFor: async (route) => {
      asked.push(route)
      const open = byRoute[route]
      if (!open) return { ok: false, code: 'unavailable', message: 'This computer can’t reach that machine.' }
      return { ok: true, client: await open(), name: names[route] ?? route }
    },
  }
  return { clients, asked }
}

const list = async (deps: Parameters<typeof createMachineTools>[0], context?: McpConnectionContext) => {
  const result = await createMachineTools(deps)[0]!.handler({}, context)
  return result.structuredContent as Record<string, any>
}

test('each other machine is named with its chats by address, newest first, with what each is doing', async () => {
  const { clients } = clientsOf({ 'tailnet:conn-1': async () => desk }, { 'tailnet:conn-1': 'mac-mini' })
  const answer = await list({
    machines: async () => [
      entry('This Mac', [{ kind: 'local' }], ENV('f')),
      entry('mac-mini', [{ kind: 'tailnet', connection: 'conn-1' }], PAIRED),
    ],
    clients,
  })
  expect(answer.machines).toEqual([
    {
      environmentId: PAIRED,
      name: 'mac-mini',
      kind: 'paired desktop',
      reachable: true,
      words: 'Connected.',
      chats: [
        {
          chat: `${PAIRED}:ws-new`,
          link: `builddog://chat/${PAIRED}/ws-new`,
          name: 'Ship the release',
          project: 'app',
          state: 'waiting on the person',
          agentIds: ['agent-1'],
        },
        {
          chat: `${PAIRED}:ws-old`,
          link: `builddog://chat/${PAIRED}/ws-old`,
          name: 'Older',
          project: 'site',
          state: 'working',
          agentIds: ['agent-2'],
        },
      ],
    },
  ])
})

test('a machine that is away is listed and said to be, and an SSH machine that is not up is not connected for a list', async () => {
  const { clients, asked } = clientsOf({})
  const answer = await list({
    machines: async () => [
      entry('build-box', [{ kind: 'ssh', machine: 'build-box' }], SSH, 'offline'),
      entry('Ubuntu', [{ kind: 'wsl', distro: 'Ubuntu' }], null, 'unknown'),
      entry('dev-macbook-air', [{ kind: 'tailnet', connection: 'conn-2' }], PAIRED, 'signed-out', {
        connection: { state: 'signed-out', detail: 'Access revoked', lastReachedAt: null },
      }),
      entry('mac-mini', [{ kind: 'tailnet', connection: 'conn-1' }], ENV('d'), 'offline'),
    ],
    clients,
  })
  expect(answer.machines.map((machine: any) => [machine.name, machine.kind, machine.reachable, machine.words])).toEqual(
    [
      ['build-box', 'SSH machine', false, 'Offline'],
      ['Ubuntu', 'WSL distribution', false, 'Not connected yet'],
      ['dev-macbook-air', 'paired desktop', false, 'Access revoked'],
      // A paired desktop is asked even when its last check found it away, and its own words are kept.
      ['mac-mini', 'paired desktop', false, 'This computer can’t reach that machine.'],
    ],
  )
  expect(asked).toEqual(['tailnet:conn-1'])
  for (const machine of answer.machines) expect(machine.chats).toEqual([])
})

test('one slow machine does not hold up the others', async () => {
  const never = new Promise<StudioClient>(() => undefined)
  const { clients } = clientsOf({ 'tailnet:slow': () => never, 'ssh:build-box': async () => desk })
  const started = Date.now()
  const answer = await list({
    machines: async () => [
      entry('dev-macbook-air', [{ kind: 'tailnet', connection: 'slow' }], PAIRED),
      entry('build-box', [{ kind: 'ssh', machine: 'build-box' }], SSH),
    ],
    clients,
    answerMs: 40,
  })
  expect(Date.now() - started).toBeLessThan(2_000)
  expect(answer.machines[0]).toMatchObject({ reachable: false, words: 'dev-macbook-air did not answer in time.' })
  expect(answer.machines[1]).toMatchObject({ name: 'build-box', kind: 'SSH machine', reachable: true })
  expect(answer.machines[1].chats).toHaveLength(2)
})

test('a machine whose grant reads only chats is listed from their threads, and one that refuses both says why', async () => {
  const chatsOnly = studio((method) => {
    if (method === 'workspaces.list')
      throw new StudioError('scope_required', 'This app\'s grant does not include "workspace:read".')
    return { conversations: [{ workspaceId: 'ws-1', agentId: 'agent-1', title: 'Fix the build', phase: 'completed' }] }
  })
  const refusing = studio(() => {
    throw new StudioError('scope_required', 'This app\'s grant does not include "workspace:read".')
  })
  const { clients } = clientsOf(
    { 'tailnet:conn-1': async () => chatsOnly, 'tailnet:conn-2': async () => refusing },
    { 'tailnet:conn-2': 'dev-macbook-air' },
  )
  const answer = await list({
    machines: async () => [
      entry('mac-mini', [{ kind: 'tailnet', connection: 'conn-1' }], PAIRED),
      entry('dev-macbook-air', [{ kind: 'tailnet', connection: 'conn-2' }], SSH),
    ],
    clients,
  })
  expect(answer.machines[0].chats).toEqual([
    {
      chat: `${PAIRED}:ws-1`,
      link: `builddog://chat/${PAIRED}/ws-1`,
      name: 'Fix the build',
      project: null,
      state: 'idle',
      agentIds: ['agent-1'],
    },
  ])
  expect(answer.machines[1].reachable).toBe(false)
  // A pairing that reads nothing is said to be that, with where its owner widens it.
  expect(answer.machines[1].words).toMatch(
    /^dev-macbook-air doesn't let this computer do that\..*workspace:read.*Settings › Remote/u,
  )
})

test("a chat's container is listed from the rows this desktop keeps, and one that rests is not started", async () => {
  const { clients, asked } = clientsOf({})
  const answer = await list({
    machines: async () => [
      entry('Container on build-box', [{ kind: 'ssh', machine: 'box-1' }], CONTAINER, 'offline', {
        chatContainer: { stopped: true },
      }),
      // The long-lived agents' container is no machine, so it is not listed at all.
      entry("The agents' computer", [{ kind: 'ssh', machine: 'agents' }], ENV('f'), 'up', {
        chatContainer: { stopped: false, residents: true },
      }),
      entry(
        'Container on mac-mini',
        [{ kind: 'relay', via: 'conn-1', environment: ENV('e') as never }],
        ENV('e'),
        'up',
        {
          chatContainer: { stopped: false },
        },
      ),
    ],
    clients,
    containerChats: () => [
      {
        environmentId: CONTAINER,
        place: 'build-box',
        stopped: true,
        workspace: { id: 'ws-c', name: 'In a container', folderPath: '/workspace/app', agentIds: ['agent-1'] },
        conversations: [],
        readAt: 1,
      },
    ],
  })
  expect(asked).toEqual([])
  expect(answer.machines).toHaveLength(2)
  expect(answer.machines[0]).toMatchObject({
    kind: 'chat container',
    reachable: true,
    words: 'Its container rests. A message or a read starts it again.',
    chats: [{ chat: `${CONTAINER}:ws-c`, name: 'In a container', project: 'app', state: 'unknown' }],
  })
  // A paired desktop's own container is named, and said not to be reached from here.
  expect(answer.machines[1]).toMatchObject({ kind: 'chat container on a paired desktop', reachable: false, chats: [] })
  expect(answer.machines[1].words).toMatch(/paired desktop made this container/u)
})

test('a guest device is not shown the machines; the owner’s own device and a server with no shell are answered', async () => {
  const machines = async () => [entry('mac-mini', [{ kind: 'tailnet', connection: 'conn-1' }], PAIRED)]
  const { clients, asked } = clientsOf({ 'tailnet:conn-1': async () => desk })
  const guest: McpConnectionContext = { metadata: { kind: 'remote-tailnet', deviceId: 'dev-1' } }
  const refused = await list({ machines, clients }, guest)
  expect(refused.error.code).toBe('tailnet_local_only')
  expect(asked).toEqual([])
  // Nor is an agent in a chat that a paired device or app started here.
  const guestsAgent: McpConnectionContext = { metadata: { kind: 'studio-agent', agentId: 'a-1' } }
  const kept = await list({ machines, clients, startedByAnother: () => true }, guestsAgent)
  expect(kept.error.code).toBe('tailnet_local_only')
  expect(asked).toEqual([])
  // The tailnet listener refuses a guest before the handler, and lets the owner's own device through.
  expect(localOnlyGatewayToolReason('machine.list')).toMatch(/other machines/u)
  expect(localOnlyGatewayToolReason('machine.list', true)).toBeNull()
  const owners: McpConnectionContext = { metadata: { kind: 'remote-tailnet', deviceId: 'dev-2', ownersDevice: true } }
  expect((await list({ machines, clients }, owners)).machines).toHaveLength(1)

  expect(await list({ clients: null })).toEqual({ machines: [], words: 'This computer reaches no other machines.' })
  const failed = await list({ machines: () => Promise.reject(new Error('timed out')), clients })
  expect(failed.error.message).toMatch(/timed out/u)
})

test('a server that a desktop reaches says where it runs, and lists no other machine', async () => {
  const said = async (place: ServerPlace) => (await list({ clients: null, place: () => place })).words as string
  expect(await said({ kind: 'wsl', machine: 'WSL: Ubuntu', distro: 'Ubuntu' })).toBe(
    'This BuildDog runs in the WSL distribution Ubuntu, which the Windows desktop reaches. It reaches no other machines.',
  )
  expect(await said({ kind: 'ssh', machine: 'build-box' })).toBe(
    'This BuildDog runs on the SSH machine build-box, which a desktop reaches over SSH. It reaches no other machines.',
  )
  expect(await said({ kind: 'container', machine: 'builddog-0123456789abcdef' })).toBe(
    'This BuildDog runs in the chat container builddog-0123456789abcdef, which the desktop that made it reaches. ' +
      'It reaches no other machines.',
  )
  // One started on its own says only that it reaches none.
  expect(await said({ kind: 'standalone', machine: 'build-box' })).toBe('This computer reaches no other machines.')
  expect((await list({ clients: null, place: () => ({ kind: 'ssh', machine: 'build-box' }) })).machines).toEqual([])
})

test('where a server runs is read from what the desktop told it', () => {
  const env = { CLAUDE_CONFIG_DIR: LOGINS_ENV.CLAUDE_CONFIG_DIR, CODEX_HOME: LOGINS_ENV.CODEX_HOME }
  expect(serverPlaceOf({ hostKind: 'wsl', machine: 'WSL: Ubuntu', wslDistro: 'Ubuntu', env: {} })).toEqual({
    kind: 'wsl',
    machine: 'WSL: Ubuntu',
    distro: 'Ubuntu',
  })
  expect(serverPlaceOf({ hostKind: 'ssh', machine: 'build-box', env: {} })).toEqual({
    kind: 'ssh',
    machine: 'build-box',
  })
  // A chat's container is an SSH machine to the code that starts its server, told apart by its variables.
  expect(serverPlaceOf({ hostKind: 'ssh', machine: 'builddog-0123456789abcdef', env })).toEqual({
    kind: 'container',
    machine: 'builddog-0123456789abcdef',
  })
  expect(serverPlaceOf({ hostKind: 'local', machine: 'build-box', env })).toEqual({
    kind: 'standalone',
    machine: 'build-box',
  })
  expect(serverPlaceOf({ machine: 'build-box', env: {} }).kind).toBe('standalone')
})

test('an owner connection is preferred to a pairing, and a route no agent call takes gives none', () => {
  expect(
    agentRouteOf([
      { kind: 'tailnet', connection: 'conn-1' },
      { kind: 'ssh', machine: 'build-box' },
    ]),
  ).toEqual({ kind: 'ssh', machine: 'build-box' })
  expect(agentRouteOf([{ kind: 'tailnet', connection: 'conn-1' }])).toEqual({ kind: 'tailnet', connection: 'conn-1' })
  expect(agentRouteOf([{ kind: 'relay', via: 'conn-1', environment: ENV('e') as never }])).toBeNull()
})

test("a paired desktop's client is the mesh's own, and a desktop that is away or unpaired is said so in words", async () => {
  const work: string[] = []
  const mesh = {
    listConnections: () =>
      [
        { id: 'conn-1', machineName: 'mac-mini' },
        { id: 'conn-2', machineName: 'dev-macbook-air' },
      ] as never,
    askStudio: async <T>(connectionId: string, ask: (client: StudioClient) => Promise<T>) => {
      work.push(connectionId)
      if (connectionId === 'conn-2') throw new Error('dev-macbook-air did not answer.')
      return ask({
        ...desk,
        supports: (capability: string) => capability !== 'caller-limit',
      } as unknown as StudioClient)
    },
    holdStudio: () => () => undefined,
    onMachineReached: () => () => undefined,
  }
  const paired = createPairedDesktopClients({ mesh: () => mesh })
  const reached = await paired.clientFor('tailnet:conn-1')
  expect(reached.ok && reached.name).toBe('mac-mini')
  expect(work).toEqual(['conn-1'])
  // A desktop too old to hold a call to its caller's limit is not handed one.
  const old = await paired.clientFor('tailnet:conn-1', 'caller-limit')
  expect(old).toMatchObject({ ok: false, code: 'outdated' })
  expect(await paired.clientFor('tailnet:conn-2')).toEqual({
    ok: false,
    code: 'unavailable',
    message: 'dev-macbook-air did not answer.',
  })
  expect(await paired.clientFor('tailnet:gone')).toMatchObject({ ok: false, code: 'unknown_route' })
  expect(await paired.clientFor('ssh:build-box')).toMatchObject({ ok: false, code: 'unsupported_route' })
  expect(await createPairedDesktopClients({ mesh: () => null }).clientFor('tailnet:conn-1')).toMatchObject({
    ok: false,
    code: 'unsupported_route',
  })

  // Beside this computer's own clients, only a pairing's route goes to the mesh.
  const { clients: own, asked } = clientsOf({ 'ssh:build-box': async () => desk })
  const both = withPairedDesktops(own, paired)!
  expect((await both.clientFor('ssh:build-box')).ok).toBe(true)
  expect((await both.clientFor('tailnet:conn-1')).ok).toBe(true)
  expect(asked).toEqual(['ssh:build-box'])
})
