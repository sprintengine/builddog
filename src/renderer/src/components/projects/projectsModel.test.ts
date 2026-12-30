import { expect, test } from 'vitest'

import type { StudioProject } from '../../../../../packages/studio-protocol/src/public'
import type { EnvironmentEntry } from '../../../../shared/environments'
import { environmentChatRows, type EnvironmentChatSourceView } from '../workspace/otherMachines/remoteSessionsModel'
import { windowProjectOf } from './projects.double'
import {
  isProjectsAgent,
  openSpecOfProject,
  projectChatIds,
  projectStateWords,
  projectThreadToOpen,
  projectWantsYou,
  threadsRunHere,
  windowProjects,
} from './projectsModel'

const project = (patch: Partial<StudioProject> = {}): StudioProject => ({
  id: 'p1',
  slug: 'storefront',
  name: 'Storefront',
  glyph: 'triangle',
  hue: 45,
  repositories: ['/Users/dev/storefront'],
  createdAt: 1,
  updatedAt: 1,
  sortOrder: 0,
  work: { state: 'done', working: 0 },
  ...patch,
})

const source = (
  route: string,
  environmentId: string,
  projects: StudioProject[] | undefined,
  live = true,
): EnvironmentChatSourceView => ({
  route,
  machineName: route === 'local' ? 'This computer' : 'mac-mini',
  environmentId,
  connectionId: null,
  live,
  entry: { browse: null, loading: false, error: null, at: 1, listedAt: 1, ...(projects ? { projects } : {}) },
})

const listed = (sources: EnvironmentChatSourceView[], onTailnet = true) =>
  windowProjects({ sources, environments: [], onTailnet })

test('every machine’s projects are one list, in the order that each keeps', () => {
  const all = listed([
    source('local', 'env-here', [project({ id: 'a', sortOrder: 2 }), project({ id: 'b', sortOrder: 0 })]),
    source('tailnet:c1', 'env-mini', [project({ id: 'a', name: 'Mobile app', sortOrder: 1 })]),
    source('ssh:build-box', 'env-box', undefined),
  ])
  expect(all.map((each) => [each.key, each.route])).toEqual([
    ['env-here:b', 'local'],
    ['env-mini:a', 'tailnet:c1'],
    ['env-here:a', 'local'],
  ])
})

test('a machine reached two ways lists its projects once, and one over the tailnet goes with it', () => {
  const twice = [
    source('tailnet:c1', 'env-mini', [project()]),
    source('ssh:mac-mini', 'env-mini', [project()]),
    source('local', 'env-here', [project()]),
  ]
  expect(listed(twice).map((each) => each.route)).toEqual(['local', 'tailnet:c1'])
  expect(listed(twice, false).map((each) => each.route)).toEqual(['local', 'ssh:mac-mini'])
})

test('a project names the route that its chat’s row does, whichever route the window followed first', () => {
  const mini: EnvironmentEntry = {
    environmentId: 'env-mini' as EnvironmentEntry['environmentId'],
    displayName: 'mac-mini',
    routes: [
      { kind: 'tailnet', connection: 'c1' },
      { kind: 'ssh', machine: 'mac-mini' },
    ],
    machine: { kind: 'paired', name: 'mac-mini' },
    descriptor: null,
    connection: { state: 'up', detail: null, lastReachedAt: null },
    compatibility: 'compatible',
  }
  // A view kept from before the pairing names the SSH route, which a restart follows before the list is read.
  const sources = ['ssh:mac-mini', 'tailnet:c1'].map((route) => {
    const followed = source(route, 'env-mini', [project({ chatId: 'chat-1' })])
    const conversations = [
      { workspaceId: 'chat-1', workspaceName: 'Storefront', agentId: 'agent-1', sessionId: 's1', title: 'Storefront' },
    ]
    return { ...followed, entry: { ...followed.entry, conversations } } as unknown as EnvironmentChatSourceView
  })
  const routes = (onTailnet: boolean) => ({
    projects: windowProjects({ sources, environments: [mini], onTailnet }).map((each) => each.route),
    chats: environmentChatRows({
      sources,
      environments: [mini],
      layers: new Map(),
      onTailnet,
      reachedOverTailnet: (route) => route.startsWith('tailnet:'),
    }).map((row) => row.route),
  })
  expect(routes(true)).toEqual({ projects: ['tailnet:c1'], chats: ['tailnet:c1'] })
  expect(routes(false)).toEqual({ projects: ['ssh:mac-mini'], chats: ['ssh:mac-mini'] })
})

test('the line says what the project’s server said, and claims no work of a machine that is away', () => {
  const words = (patch: Parameters<typeof windowProjectOf>[0]) => projectStateWords(windowProjectOf(patch))
  expect(words({})).toBe('Nothing started yet')
  expect(words({ work: { state: 'question', working: 1 } })).toBe('Asked you a question')
  expect(words({ work: { state: 'approval', working: 0 } })).toBe('Needs your approval')
  expect(words({ work: { state: 'working', working: 3 } })).toBe('3 working')
  // Its own agent alone replies.
  expect(words({ work: { state: 'working', working: 0 } })).toBe('Working')
  expect(words({ work: { state: 'failed', working: 0 } })).toBe('Stopped by an error')
  expect(words({ work: { state: 'done', working: 0 } })).toBe('All done')
  expect(words({ work: { state: 'idle', working: 0 } })).toBe('Nothing running')
  const [away] = listed([
    source('ssh:build-box', 'env-box', [project({ work: { state: 'working', working: 2 } })], false),
  ])
  expect(away!.lastKnown?.reason).toBe('not-connected')
  expect(projectStateWords(away!)).toBe('Was working')
  expect(projectWantsYou({ ...away!, work: { state: 'question', working: 0 } })).toBe(false)
  expect(projectWantsYou(windowProjectOf({ work: { state: 'question', working: 0 } }))).toBe(true)
})

test('a chat is a project’s while the server says so, or before the server has heard of it', () => {
  const projects = [
    windowProjectOf({ id: 'p1', chatId: 'chat-1' }),
    windowProjectOf({ id: 'p2' }),
    // Another machine's chat of the same id is not this window's record.
    windowProjectOf({ id: 'p3', route: 'tailnet:c1', environmentId: 'env-mini', chatId: 'chat-3' }),
  ]
  const records = [
    { id: 'chat-1' },
    { id: 'chat-2', projectId: 'p2' },
    { id: 'chat-3' },
    // A copy that names a project with another chat, and one that outlived its project.
    { id: 'chat-4', projectId: 'p1' },
    { id: 'chat-5', projectId: 'gone' },
  ]
  expect([...projectChatIds(records, projects, 'env-here')]).toEqual(['chat-1', 'chat-2'])
})

const tax = { environmentId: 'env-box', chatId: 'chat-tax', agentId: 'agent-tax' }
const shop = windowProjectOf({
  id: 'p1',
  route: 'tailnet:c1',
  environmentId: 'env-mini',
  chatId: 'chat-shop',
  agentId: 'agent-lead',
  threadsElsewhere: [tax, { environmentId: 'env-here', chatId: 'chat-here', agentId: 'agent-here' }],
})

test('a thread that another machine’s project runs on this computer is in no list of its chats', () => {
  const records = [{ id: 'chat-here' }, { id: 'chat-tax' }]
  // Another machine's thread by the same id as a chat here is not that chat.
  expect([...projectChatIds(records, [shop], 'env-here')]).toEqual(['chat-here'])
  expect([...projectChatIds(records, [shop], null)]).toEqual([])
  // One whose chat was made a moment ago: the project knows its agent, and not the chat's id yet.
  const making = windowProjectOf({
    route: 'tailnet:c1',
    threadsElsewhere: [{ environmentId: 'env-here', chatId: '', agentId: 'agent-new' }],
  })
  const made = [
    { id: 'chat-new', agents: { 'agent-new': {} } },
    { id: 'chat-other', agents: { 'agent-other': {} } },
  ]
  expect([...projectChatIds(made, [making], 'env-here')]).toEqual(['chat-new'])
  expect([...threadsRunHere(made, [making], 'env-box')]).toEqual([])
})

test('a thread whose project’s machine is away is an ordinary chat, which its own machine can still answer', () => {
  const unread = { ...shop, lastKnown: { reason: 'not-answering', since: 1 } as const }
  for (const away of [unread, { ...shop, away: true as const }]) {
    expect([...projectChatIds([{ id: 'chat-here' }], [away], 'env-here')]).toEqual([])
    expect(projectThreadToOpen([away], tax)).toBeNull()
  }
  // One that only rests is started by opening the project, which leads to its threads.
  const resting = { ...shop, lastKnown: { reason: 'not-connected', since: 1 } as const }
  expect([...projectChatIds([{ id: 'chat-here' }], [resting], 'env-here')]).toEqual(['chat-here'])
  expect(projectThreadToOpen([resting], tax)?.agentId).toBe('agent-tax')
})

test('a thread on another machine opens beside its project’s chat, whatever names it', () => {
  const spec = expect.objectContaining({ route: 'tailnet:c1', chatId: 'chat-shop' })
  expect(projectThreadToOpen([shop], tax)).toEqual({ spec, under: ['agent-lead'], agentId: 'agent-tax' })
  // A link to a sub-agent of the thread opens it in the thread.
  expect(projectThreadToOpen([shop], { ...tax, agentId: 'agent-deep', under: ['agent-tax'] })).toEqual({
    spec,
    under: ['agent-lead', 'agent-tax'],
    agentId: 'agent-deep',
  })
  expect(projectThreadToOpen([shop], { ...tax, environmentId: 'env-here' })).toBeNull()
  expect(projectThreadToOpen([shop], { ...tax, environmentId: null })).toBeNull()
  // Its project is gone: the chat is an ordinary one.
  expect(projectThreadToOpen([], tax)).toBeNull()
})

test('a project opens its chat at the address of the machine that keeps it', () => {
  expect(openSpecOfProject(windowProjectOf())).toBeNull()
  const spec = openSpecOfProject(
    windowProjectOf({ route: 'tailnet:c1', environmentId: 'env-mini', chatId: 'chat-3', agentId: 'agent-1' }),
  )
  expect(spec).toMatchObject({
    route: 'tailnet:c1',
    environmentId: 'env-mini',
    chatId: 'chat-3',
    title: 'Storefront',
    agent: { agentId: 'agent-1' },
  })
})

test('a second agent in a project’s chat is not the project’s', () => {
  expect(isProjectsAgent({ agentId: 'main' }, 'main')).toBe(true)
  expect(isProjectsAgent({ agentId: 'main' }, 'second')).toBe(false)
  expect(isProjectsAgent(null, 'main')).toBe(false)
})
