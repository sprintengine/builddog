import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { MeshBrowse, MeshConversation, MeshWorkspace } from '../../../../../shared/tailnet-mesh'
import type { EnvironmentEntry } from '../../../../../shared/environments'
import type { Workspace } from '../../../../../shared/workspace'
import {
  branchPullRequestsOfWire,
  canMarkRemoteConversationUnread,
  chatManageOf,
  chatLayersByAddress,
  environmentChatRows,
  interleaveChats,
  NEW_CHAT_GRACE_MS,
  openSpecOfConversation,
  outsideProjects,
  remoteHighlightAfter,
  remoteLinkStateOf,
  remotePaneTabLabel,
  remoteRowActivity,
  remoteRowFinishUnseen,
  type EnvironmentChatSourceView,
  type RemoteBrowseEntry,
} from './remoteSessionsModel'

// Every other environment's chats as the sidebar's rows:
// by address, from each environment's own lists, whatever kind of
// machine it is.

const MINI_ID = '3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a'
const BOX_ID = '6f1c2a9e-4b7d-4e2f-9a1b-0c3d5e7f9a1b'

const chat = (workspaceId: string, over: Partial<MeshConversation> = {}): MeshConversation => ({
  workspaceId,
  agentId: 'agent-1',
  title: 'Gael Corry',
  phase: 'completed',
  updatedAt: 1_000,
  createdAt: 500,
  providerId: 'claude-agent',
  modelId: 'opus',
  turnCount: 1,
  lastSeq: 4,
  ...over,
})

const held = (id: string, name: string, over: Partial<MeshWorkspace> = {}): MeshWorkspace => ({
  id,
  name,
  mode: 'standard',
  folderPath: '/Users/dev/app',
  repository: null,
  settledAt: null,
  ...over,
})

const browse = (workspaces: MeshWorkspace[] = []): MeshBrowse => ({
  connectionId: 'c1',
  reachable: true,
  unreachableReason: null,
  unauthorized: false,
  scopes: ['workspace:read', 'conversation:operate'],
  workspaces,
  gaps: [],
})

const source = (
  route: string,
  machineName: string,
  entry: Partial<RemoteBrowseEntry> = {},
  over: Partial<EnvironmentChatSourceView> = {},
): EnvironmentChatSourceView => ({
  route,
  machineName,
  environmentId: route.startsWith('tailnet:') ? MINI_ID : BOX_ID,
  connectionId: route.startsWith('tailnet:') ? route.slice('tailnet:'.length) : null,
  live: true,
  entry: { browse: browse(), loading: false, error: null, at: 1, lifecycle: true, access: 'operate', ...entry },
  ...over,
})

const rows = (sources: EnvironmentChatSourceView[], extra: Partial<Parameters<typeof environmentChatRows>[0]> = {}) =>
  environmentChatRows({ sources, environments: [], layers: new Map(), ...extra })

test('a paired desktop’s and an SSH machine’s chats are rows alike, keyed by their address', () => {
  const listed = rows([
    source('tailnet:c1', 'mac-mini', { conversations: [chat('rw1', { lastUserMessageAt: 3_000 })] }),
    source('ssh:build-box', 'build-box', {
      browse: browse([held('sw1', 'Port the parser', { row: { recencyAt: 2_000 } })]),
      conversations: [chat('sw1', { updatedAt: 2_000 })],
    }),
  ])
  assert.deepEqual(
    listed.map((row) => [row.key, row.route, row.connectionId, row.title]),
    [
      [`${MINI_ID}:rw1`, 'tailnet:c1', 'c1', 'Gael Corry'],
      [`${BOX_ID}:sw1`, 'ssh:build-box', null, 'Port the parser'],
    ],
  )
  assert.equal(listed[1]!.address, `${BOX_ID}:sw1`)
})

test('a chat its environment holds is a row whether or not an agent of it is listed', () => {
  const [row, ...rest] = rows([
    source('ssh:build-box', 'build-box', {
      browse: browse([
        held('sw1', 'Terminals only', {
          row: { recencyAt: 4_000, lastTurnEndedAt: 3_500, lastVisitedAt: 1_000, highlight: { starred: true } },
        }),
        held('sw2', 'Resting', { settledAt: 2_000, row: { recencyAt: 5_000 } }),
      ]),
      conversations: [],
    }),
  ])
  assert.equal(rest.length, 0, 'a settled chat has no row')
  assert.equal(row!.title, 'Terminals only')
  assert.deepEqual(row!.agents, [])
  assert.equal(row!.recencyAt, 4_000)
  assert.deepEqual(row!.highlight, { starred: true, color: null })
  // Its clocks are its workspace's: it finished a turn nobody has seen.
  assert.equal(remoteRowFinishUnseen(row!, 10_000), true)
  assert.equal(canMarkRemoteConversationUnread({ ...row!, lastVisitedAt: 4_000 }, 10_000), true)
})

test('a turn that ended after the last browse turns the row green, from the agents’ list', () => {
  const listedWith = (over: Partial<MeshConversation>) =>
    rows([
      source('tailnet:c1', 'mac-mini', {
        // The browse was read before the turn ended, and its machine does not
        // say to browse again for a clock.
        browse: browse([held('rw1', 'Finished', { row: { recencyAt: 2_000, lastVisitedAt: 3_000 } })]),
        conversations: [chat('rw1', { lastVisitedAt: 3_000, ...over })],
      }),
    ])[0]!
  const finished = listedWith({ lastTurnEndedAt: 5_000 })
  assert.equal(finished.lastTurnEndedAt, 5_000)
  assert.equal(remoteRowFinishUnseen(finished, 10_000), true)
  // A look after the finish, read off the list, takes the green down again.
  assert.equal(remoteRowFinishUnseen(listedWith({ lastTurnEndedAt: 5_000, lastVisitedAt: 6_000 }), 10_000), false)
  // Mark unread moves the visit clock back, and the list says so before the browse does.
  const rewound = rows([
    source('tailnet:c1', 'mac-mini', {
      browse: browse([held('rw1', 'Finished', { row: { lastTurnEndedAt: 5_000, lastVisitedAt: 6_000 } })]),
      conversations: [chat('rw1', { lastTurnEndedAt: 5_000, lastVisitedAt: 4_000 })],
    }),
  ])[0]!
  assert.equal(remoteRowFinishUnseen(rewound, 10_000), true)
})

test('a message read off the conversation list moves its row past what the browse said, and a turn’s work does not', () => {
  const listedWith = (lastUserMessageAt: number | undefined, updatedAt: number) =>
    rows([
      source('tailnet:c1', 'mac-mini', {
        browse: browse([
          held('rw1', 'Written to', { row: { recencyAt: 2_000, lastUserMessageAt: 2_000 } }),
          held('rw2', 'Other', { row: { recencyAt: 3_000 } }),
        ]),
        conversations: [chat('rw1', { lastUserMessageAt, updatedAt })],
      }),
    ])
  const before = listedWith(2_000, 9_000)
  assert.deepEqual(
    before.map((row) => [row.workspaceId, row.recencyAt]),
    [
      ['rw2', 3_000],
      ['rw1', 2_000],
    ],
    'its agent working moves nothing',
  )
  const after = listedWith(4_000, 4_000)
  assert.deepEqual(
    after.map((row) => [row.workspaceId, row.recencyAt, row.lastUserMessageAt]),
    [
      ['rw1', 4_000, 4_000],
      ['rw2', 3_000, null],
    ],
    'the list says the newer message, which the browse has not been read again for',
  )
})

test('a chat made from here on another machine has its row at once, until that machine’s list names it', () => {
  const made = [
    { route: 'tailnet:c1', chatId: 'new', title: 'Fix the login', folder: '/Users/dev/app', createdAt: 10_000 },
  ]
  const before = rows(
    [source('tailnet:c1', 'mac-mini', { browse: browse([held('old', 'Old', { row: { recencyAt: 5_000 } })]) })],
    { made },
  )
  assert.deepEqual(
    before.map((row) => [row.workspaceId, row.title, row.workspaceRoot, row.recencyAt]),
    [
      ['new', 'Fix the login', '/Users/dev/app', 10_000],
      ['old', 'Old', '/Users/dev/app', 5_000],
    ],
    'drawn as its creation answered, at the top',
  )
  const listed = rows(
    [
      source('tailnet:c1', 'mac-mini', {
        browse: browse([held('new', 'Login fixes', { row: { recencyAt: 10_200 } })]),
        browseAskedAt: 10_100,
      }),
    ],
    { made },
  )
  assert.deepEqual(
    listed.map((row) => row.title),
    ['Login fixes'],
    'the list’s row takes its place',
  )
  const early = rows([source('tailnet:c1', 'mac-mini', { browse: browse([]), browseAskedAt: 10_001 })], { made })
  assert.deepEqual(
    early.map((row) => row.workspaceId),
    ['new'],
    'a browse asked just after it was made may not have heard of it yet',
  )
  const late = rows(
    [source('tailnet:c1', 'mac-mini', { browse: browse([]), browseAskedAt: 10_000 + NEW_CHAT_GRACE_MS })],
    { made },
  )
  assert.deepEqual(late, [], 'one asked a while after has answered without it: it is not there')
})

test('a Studio from before `chat-rows` lists only its chats that have an agent', () => {
  const listed = rows([
    source('tailnet:c1', 'mac-mini', {
      browse: browse([held('rw1', 'Listed'), held('rw2', 'Idle seat')]),
      conversations: [chat('rw1', { chatTitle: 'Nightly triage', highlight: { starred: false, color: 'blue' } })],
    }),
  ])
  assert.deepEqual(
    listed.map((row) => row.title),
    ['Nightly triage'],
  )
  assert.deepEqual(listed[0]!.highlight, { starred: false, color: 'blue' }, 'its marks ride its agents')
})

test('rows sit by their environment’s recency key, interleaved across environments', () => {
  const listed = rows([
    source('tailnet:c1', 'mac-mini', {
      conversations: [chat('a', { recencyAt: 1_000 }), chat('b', { recencyAt: 5_000 })],
    }),
    source('ssh:build-box', 'build-box', { conversations: [chat('c', { recencyAt: 3_000 })] }),
  ])
  assert.deepEqual(
    listed.map((row) => row.workspaceId),
    ['b', 'c', 'a'],
  )
  const local = [{ id: 'l1', lastUserMessageAt: 4_000 } as Workspace]
  assert.deepEqual(
    interleaveChats(local, listed, (workspace) => workspace.lastUserMessageAt ?? 0).map((entry) =>
      entry.kind === 'local' ? entry.workspace.id : entry.conversation.workspaceId,
    ),
    ['b', 'l1', 'c', 'a'],
  )
})

test('a chat whose agent waits on a person, or failed, says so; a last-known list claims no live work', () => {
  const [waiting, failed] = rows([
    source('ssh:build-box', 'build-box', {
      conversations: [
        chat('w', { phase: 'waiting_for_approval', recencyAt: 2 }),
        chat('f', { phase: 'failed', recencyAt: 1 }),
      ],
    }),
  ])
  assert.equal(waiting!.activity, 'needs-input')
  assert.equal(remoteRowActivity(failed!), 'failed')
  const [away] = rows([
    source('ssh:build-box', 'build-box', {
      conversations: [chat('w', { phase: 'running' })],
      listFailure: { kind: 'unavailable', message: 'gone' } as never,
      listedAt: 7,
    }),
  ])
  assert.equal(away!.activity, 'idle')
  assert.deepEqual(away!.lastKnown, { reason: 'not-answering', since: 7 })
})

test('a resting WSL distribution draws its last-known rows as not connected', () => {
  const [row] = rows([
    source(
      'wsl:Ubuntu',
      'Ubuntu',
      { conversations: [chat('u1', { phase: 'running' })], listedAt: 40 },
      { live: false, environmentId: null },
    ),
  ])
  assert.deepEqual(row!.lastKnown, { reason: 'not-connected', since: 40 })
  assert.equal(row!.activity, 'idle')
  assert.equal(row!.key, 'wsl:Ubuntu:u1', 'keyed by its route until its id is known')
  assert.equal(row!.address, null)
})

test('off the tailnet a paired desktop’s rows go, and an SSH machine’s stay', () => {
  const listed = rows(
    [
      source('tailnet:c1', 'mac-mini', { conversations: [chat('rw1')] }),
      source('ssh:build-box', 'build-box', { conversations: [chat('sw1')] }),
    ],
    { onTailnet: false, reachedOverTailnet: (route) => route.startsWith('tailnet:') },
  )
  assert.deepEqual(
    listed.map((row) => row.workspaceId),
    ['sw1'],
  )
})

test('a kind of workspace kept off the sidebar is not a row', () => {
  const listed = rows(
    [source('ssh:build-box', 'build-box', { browse: browse([held('b1', 'Board', { mode: 'board', row: {} })]) })],
    { hiddenMode: (mode) => mode === 'board' },
  )
  assert.deepEqual(listed, [])
})

test('a dog bot’s own chat is never a row, at work or settled, and the chats beside it stay', () => {
  // The window's own Studio lists it as a paired machine does, so one rule covers both.
  for (const route of ['local', 'tailnet:c1']) {
    const entry = (settledAt: number | null) => ({
      browse: browse([
        held('bot-1', 'Biscuit', { folderPath: '/home/node/agents/bot-1', resident: true, settledAt, row: {} }),
        held('rw1', 'Port the parser', { settledAt, row: {} }),
      ]),
      conversations: [chat('bot-1', { title: 'Biscuit', phase: 'running' }), chat('rw1')],
    })
    assert.deepEqual(
      rows([source(route, 'mac-mini', entry(null))]).map((row) => row.workspaceId),
      ['rw1'],
      `${route}: its chat has no row while it works`,
    )
    assert.deepEqual(
      rows([source(route, 'mac-mini', entry(2_000))], { settled: true }).map((row) => row.workspaceId),
      ['rw1'],
      `${route}: nor among the settled chats`,
    )
  }
})

test('a pairing that may only follow a machine’s chats offers no Settle and no marks', () => {
  const [row] = rows([source('tailnet:c1', 'mac-mini', { conversations: [chat('rw1')], access: 'read' as never })])
  assert.equal(row!.lifecycle, false)
  assert.equal(row!.rowMenu, false)
  assert.equal(row!.markUnread, false)
})

test('a chat a window here shows is drawn by the layer of its view; opening its row asks its address', () => {
  // The views a window holds: an SSH machine's chat and a paired desktop's,
  // no record standing for either, and this computer's own.
  const local = { id: 'mine' } as Workspace
  const view = (key: string, route: string | null, environmentId: string | null, chatId: string) => ({
    key,
    route,
    environmentId,
    chatId,
    layoutModel: { global: {}, layout: { type: 'row' as const, children: [] } },
    layoutEditedAt: 1,
  })
  const ids: Record<string, string> = { 'ssh:build-box': BOX_ID, 'tailnet:c1': MINI_ID }
  const layers = chatLayersByAddress(
    {
      workspaces: [local],
      chatViews: [
        view(`${BOX_ID}:sw1`, 'ssh:build-box', BOX_ID, 'sw1'),
        view(`${MINI_ID}:rw1`, 'tailnet:c1', MINI_ID, 'rw1'),
        view('env-own:mine', null, 'env-own-0000000000000000', 'mine'),
      ],
    },
    (route) => ids[route] ?? null,
  )
  assert.deepEqual(
    [...layers],
    [
      [`${BOX_ID}:sw1`, `${BOX_ID}:sw1`],
      [`${MINI_ID}:rw1`, `${MINI_ID}:rw1`],
    ],
  )
  const listed = rows(
    [
      source('tailnet:c1', 'mac-mini', { conversations: [chat('rw1')] }),
      source('ssh:build-box', 'build-box', { conversations: [chat('sw1'), chat('sw2', { agentId: 'agent-2' })] }),
    ],
    { layers },
  )
  const byChat = new Map(listed.map((row) => [row.workspaceId, row]))
  assert.equal(byChat.get('rw1')!.layerId, `${MINI_ID}:rw1`)
  assert.equal(byChat.get('sw1')!.layerId, `${BOX_ID}:sw1`)
  assert.equal(byChat.get('sw2')!.layerId, null)
  const spec = openSpecOfConversation(byChat.get('sw2')!)
  assert.deepEqual(
    { route: spec.route, environmentId: spec.environmentId, chatId: spec.chatId, agent: spec.agent?.agentId },
    { route: 'ssh:build-box', environmentId: BOX_ID, chatId: 'sw2', agent: 'agent-2' },
  )
  // Only an agent asked for is brought to the front of a chat already laid out.
  assert.equal(spec.agentAsked, undefined)
  assert.equal(openSpecOfConversation(byChat.get('sw2')!, 'agent-2').agentAsked, true)
  assert.equal(openSpecOfConversation(byChat.get('sw2')!, 'agent-gone').agentAsked, undefined)
})

test('an environment followed by two routes is drawn once, from its best route', () => {
  // The Mini is paired and saved over SSH; a copy here names the SSH route, so
  // the window follows both, and both list the same chats.
  const mini: EnvironmentEntry = {
    environmentId: MINI_ID as EnvironmentEntry['environmentId'],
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
  const listed = { conversations: [chat('rw1'), chat('rw2', { agentId: 'agent-2' })] }
  const both = [
    // The copy's route first, as the window may have followed it first.
    source('ssh:mac-mini', 'mac-mini', listed, { environmentId: MINI_ID }),
    source('tailnet:c1', 'mac-mini', listed),
  ]
  const drawn = rows(both, { environments: [mini] })
  assert.deepEqual(
    drawn.map((row) => [row.key, row.route]),
    [
      [`${MINI_ID}:rw1`, 'tailnet:c1'],
      [`${MINI_ID}:rw2`, 'tailnet:c1'],
    ],
  )
  // Off the tailnet its pairing is gone, and its SSH route draws them.
  assert.deepEqual(
    rows(both, {
      environments: [mini],
      onTailnet: false,
      reachedOverTailnet: (route) => route.startsWith('tailnet:'),
    }).map((row) => [row.key, row.route]),
    [
      [`${MINI_ID}:rw1`, 'ssh:mac-mini'],
      [`${MINI_ID}:rw2`, 'ssh:mac-mini'],
    ],
  )
})

test('a star or colour change keeps the other half, and leaves no highlight when neither is left', () => {
  assert.deepEqual(remoteHighlightAfter(null, { starred: true }), { starred: true, color: null })
  assert.deepEqual(remoteHighlightAfter({ starred: true, color: 'blue' }, { starred: false }), {
    starred: false,
    color: 'blue',
  })
  assert.equal(remoteHighlightAfter({ starred: true, color: null }, { starred: false }), null)
})

test('the helpers a record of another environment’s chat still reads', () => {
  // ── remoteLinkStateOf ────────────────────────────────────────────────────
  // Three answers, not two: "we have not been told" must never read as
  // "disconnected", or a host without the tailnet bridge empties the sidebar.
  assert.equal(remoteLinkStateOf(null), 'unknown')
  assert.equal(remoteLinkStateOf(undefined), 'unknown')
  assert.equal(remoteLinkStateOf({ tailnetAddress: null }), 'down', 'Tailscale is not up on this machine')
  assert.equal(remoteLinkStateOf({ tailnetAddress: '100.64.0.5' }), 'up')

  // ── remotePaneTabLabel ───────────────────────────────────────────────────
  // A remote pane's tab is its agent's name; the machine mark says where it
  // runs (owner, 2026-10-08). A tab saved under the old rule drops the machine.
  assert.equal(remotePaneTabLabel('Aidan Darcy', 'mac-mini.tail1234.ts.net'), 'Aidan Darcy')
  assert.equal(remotePaneTabLabel('Aidan Darcy · mac-mini.tail1234.ts.net', 'mac-mini.tail1234.ts.net'), 'Aidan Darcy')
  assert.equal(
    remotePaneTabLabel('Aidan Darcy · studio', 'mac-mini'),
    'Aidan Darcy · studio',
    'another machine’s name is kept',
  )
  assert.equal(remotePaneTabLabel(' · mac-mini', 'mac-mini'), ' · mac-mini', 'never down to nothing')
  assert.equal(remotePaneTabLabel('Aidan Darcy · mac-mini', undefined), 'Aidan Darcy · mac-mini')

  console.log('remote sessions model tests passed')
})

test('what of its chats a machine takes from here is read off its Studio’s welcome', () => {
  assert.deepEqual(chatManageOf({ lifecycle: true, unwatchPullRequest: false }), {
    rename: true,
    autoCompact: true,
    unwatchPullRequest: false,
    deleteSettled: true,
    search: true,
    regenerateTitle: false,
    move: false,
  })
  assert.deepEqual(chatManageOf({ lifecycle: false, unwatchPullRequest: true }), {
    rename: false,
    autoCompact: false,
    unwatchPullRequest: true,
    deleteSettled: false,
    search: false,
    regenerateTitle: false,
    move: false,
  })
  // Move to folder is its own capability (`chat-move`), beside the chats' records.
  assert.equal(chatManageOf({ lifecycle: true, unwatchPullRequest: false, move: true }).move, true)
  assert.equal(chatManageOf({ lifecycle: false, unwatchPullRequest: false, move: true }).move, false)
})

// A record this window keeps of another environment's chat (a paired chat
// attached here) is in the window's own Studio's list too; it is that chat's
// address row, never a chat of this computer's, active or settled.
test("this computer's list leaves out the records it keeps of other environments' chats", () => {
  const sources = [
    source('local', 'This computer', {
      browse: browse([
        held('w1', 'Mine', { row: { recencyAt: 2 }, settledAt: 5 }),
        held('ws-attached', 'Theirs', { row: { recencyAt: 1 }, settledAt: 5 }),
      ]),
    }),
  ]
  const layers = new Map([[`${MINI_ID}:rw1`, 'ws-attached']])
  for (const settled of [false, true])
    assert.deepEqual(
      rows(sources, { layers, settled }).map((row) => row.workspaceId),
      settled ? ['w1'] : [],
    )
  const active = [
    source('local', 'This computer', {
      browse: browse([
        held('w1', 'Mine', { row: { recencyAt: 2 } }),
        held('ws-attached', 'Theirs', { row: { recencyAt: 1 } }),
      ]),
    }),
  ]
  assert.deepEqual(
    rows(active, { layers }).map((row) => row.workspaceId),
    ['w1'],
  )
})

test('a listed pull request from the chat’s current branch is stamped as a local record stamps it', () => {
  const listed = { number: 7, state: 'open' as const, url: 'https://github.com/acme/app/pull/7', title: 'Fix it' }
  const [onBranch] = branchPullRequestsOfWire([{ ...listed, onConversationBranch: true }])
  assert.equal(onBranch?.onSessionBranch, true)
  const [elsewhere] = branchPullRequestsOfWire([listed])
  assert.equal('onSessionBranch' in elsewhere!, false)
})

test('a project’s thread on another machine is with its project, and in no list of chats there', () => {
  const projects = [
    { id: 'p1', chatId: 'rw1', threadsElsewhere: [{ environmentId: BOX_ID, chatId: 'sw1', agentId: 'agent-tax' }] },
  ] as unknown as RemoteBrowseEntry['projects']
  const mini = source('tailnet:c1', 'mac-mini', { projects, conversations: [chat('rw1'), chat('sw1')] })
  const box = source('ssh:build-box', 'build-box', { conversations: [chat('sw1'), chat('sw2')] })
  const shown = (sources: EnvironmentChatSourceView[], extra = {}) =>
    outsideProjects(rows(sources, extra))
      .map((row) => `${row.machineName} ${row.workspaceId}`)
      .sort()
  // By its address: mac-mini's own chat of the same id is another chat.
  assert.deepEqual(shown([mini, box]), ['build-box sw2', 'mac-mini sw1'])
  // It keeps a row for what opens it and counts it.
  assert.equal(
    rows([mini, box]).find((row) => row.route === 'ssh:build-box' && row.workspaceId === 'sw1')!.threadElsewhere,
    true,
  )
  // With the project out of sight it would be nowhere, so it is an ordinary chat.
  const offTailnet = { onTailnet: false, reachedOverTailnet: (route: string) => route.startsWith('tailnet:') }
  assert.deepEqual(shown([mini, box], offTailnet), ['build-box sw1', 'build-box sw2'])
  // So it is while the machine that keeps the project does not answer: the thread can still be answered where it runs.
  const listFailure = { kind: 'unavailable', message: 'No answer.' } as const
  for (const said of [{ listFailure }, { away: true as const }])
    assert.ok(shown([{ ...mini, entry: { ...mini.entry, ...said } }, box]).includes('build-box sw1'))
  // One that was settled there is with its project too.
  const rested = source('ssh:build-box', 'build-box', { browse: browse([held('sw1', 'Fix tax', { settledAt: 5 })]) })
  assert.deepEqual(rows([mini, rested], { settled: true }), [])
  assert.equal(rows([rested], { settled: true }).length, 1)
})

test('a project’s chat keeps its row for whoever opens it, and is in no list of chats', () => {
  const projects = [{ id: 'p1', chatId: 'rw1' }] as unknown as RemoteBrowseEntry['projects']
  const listed = rows([source('tailnet:c1', 'mac-mini', { projects, conversations: [chat('rw1'), chat('rw2')] })])
  assert.deepEqual(listed.map((row) => [row.workspaceId, row.projectId]).sort(), [
    ['rw1', 'p1'],
    ['rw2', null],
  ])
  assert.deepEqual(
    outsideProjects(listed).map((row) => row.workspaceId),
    ['rw2'],
  )
  const settled = rows(
    [
      source('ssh:build-box', 'build-box', {
        projects,
        browse: browse([held('rw1', 'Storefront', { settledAt: 5 }), held('rw2', 'Rested', { settledAt: 5 })]),
      }),
    ],
    { settled: true },
  )
  assert.deepEqual(
    settled.map((row) => row.workspaceId),
    ['rw2'],
  )
})
