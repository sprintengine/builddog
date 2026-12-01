import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import {
  DATA_FORMAT_FILENAME,
  prepareDataFormat,
  STUDIO_DATA_FORMAT,
  STUDIO_DATA_FORMAT_STEPS,
  StudioDataMigrationError,
} from '../environment/data-format'
import { STUDIO_ENVIRONMENT_FILENAME } from '../environment/environment-id'
import {
  CONVERTED_CHATS_STEP,
  convertChats,
  HANDOVER_JOURNAL_FILENAME,
  planConvertedChats,
  splitTerminalsId,
  type ConvertedChatsInput,
} from './converted-chats-step'
import { databaseCopyName } from './copies'
import { prepareStudioDatabase, STUDIO_DATABASE_FILENAME } from './database'

// Format 10 on data shaped as format 9 left it: every kind of record that
// stood here for another machine's chat, beside this computer's own, two
// windows, a hand-over still waiting for one machine, and machines this
// desktop has and has not heard from. Names and paths are placeholders.

const OWN = '11111111-1111-4111-8111-111111111111'
const PAIRED = '22222222-2222-4222-8222-222222222222'
const SSH = '33333333-3333-4333-8333-333333333333'
const WSL = '44444444-4444-4444-8444-444444444444'
const LATE = '55555555-5555-4555-8555-555555555555'

const ROUTES: Record<string, string> = {
  'tailnet:pair1': PAIRED,
  'ssh:box1': SSH,
  'wsl:Ubuntu': WSL,
  // Answered since format 9 ran: its waiting view is placed.
  'ssh:box3': LATE,
}

const addr = (environmentId: string, chatId: string) => `${environmentId}:${chatId}`

const terminalAgent = {
  id: 'wt-a',
  name: 'Claude',
  runtimeKind: 'terminal',
  cli: 'claude-code',
  cliSessionId: 'sess-wsl-1',
  harnessSessionId: 'harness-wsl-1',
  cliHasLaunched: true,
  cliResumeAvailable: true,
  cliUsesStableSessionId: true,
  cliModel: 'opus',
  cliPermissionPreset: 'manual',
  hostId: 'wsl:Ubuntu',
  execution: { mode: 'local', worktreeId: null, cwd: null },
}
const chatAgent = { id: 'wc-a', name: 'Chat', runtimeKind: 'conversation', cli: 'claude-code' }

function record(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name: `Chat ${id}`,
    mode: 'standard',
    folderPath: '/Users/dev/projects/demo',
    templateId: 'solo',
    agents: {},
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    createdAt: 1,
    fieldEditedAt: { name: 5 },
    ...extra,
  }
}

const ubuntu = { kind: 'wsl', id: 'Ubuntu', label: 'Ubuntu' }

function profileRecords(): Array<Record<string, unknown>> {
  return [
    record('local-1', { highlight: { starred: true } }),
    record('ssh-copy', { environment: { kind: 'ssh', id: 'box1', label: 'build-box' }, folderPath: '/home/dev/p' }),
    record('ssh-original', { environment: { kind: 'ssh', id: 'box2', label: 'mac-mini' }, folderPath: '/home/dev/q' }),
    record('ssh-late', { environment: { kind: 'ssh', id: 'box3', label: 'box3' } }),
    record('wsl-term', {
      environment: ubuntu,
      hostId: 'wsl:Ubuntu',
      agents: { 'wt-a': terminalAgent },
      settledAt: null,
    }),
    record('wsl-term-unheard', {
      environment: { kind: 'wsl', id: 'Debian', label: 'Debian' },
      hostId: 'wsl:Debian',
      agents: { 'wd-a': { ...terminalAgent, id: 'wd-a', hostId: 'wsl:Debian' } },
    }),
    record('wsl-empty', { environment: ubuntu, hostId: 'wsl:Ubuntu' }),
    record('wsl-chat', { environment: ubuntu, hostId: 'wsl:Ubuntu', agents: { 'wc-a': chatAgent } }),
    record('wsl-mixed', {
      environment: ubuntu,
      hostId: 'wsl:Ubuntu',
      agents: { 'wt-a': terminalAgent, 'wc-a': chatAgent },
      highlight: { starred: true },
    }),
    record('wsl-original-term', { hostId: 'wsl:Ubuntu', agents: { 'wt-a': terminalAgent } }),
    record('attached-1', {
      remoteOrigin: {
        connectionId: 'pair1',
        machineName: 'desk-b',
        workspaceId: 'proj-b',
        workspaceName: 'demo',
        workspaceRoot: null,
        sessionId: 'conversation:remote-chat-1:ra1',
      },
      highlight: { starred: true },
    }),
    record('attached-waiting', {
      remoteOrigin: {
        connectionId: 'pair2',
        machineName: 'desk-c',
        workspaceId: 'remote-chat-4',
        workspaceName: 'demo',
        workspaceRoot: null,
      },
    }),
  ]
}

const layout = { global: {}, layout: { type: 'row', children: [] } }
const view = (chatId: string, route: string | null, environmentId: string | null) => ({
  chatId,
  route,
  environmentId,
  layoutModel: layout,
  layoutEditedAt: 7,
})

/** The views format 9 made, by key. */
function profileViews(): Array<[string, Record<string, unknown>]> {
  return [
    [addr(OWN, 'local-1'), view('local-1', null, OWN)],
    [addr(SSH, 'ssh-copy'), view('ssh-copy', 'ssh:box1', SSH)],
    ['waiting:ssh:box3|ssh-late', view('ssh-late', 'ssh:box3', null)],
    [addr(WSL, 'wsl-term'), view('wsl-term', 'wsl:Ubuntu', WSL)],
    ['waiting:wsl:Debian|wsl-term-unheard', view('wsl-term-unheard', 'wsl:Debian', null)],
    [addr(WSL, 'wsl-mixed'), view('wsl-mixed', 'wsl:Ubuntu', WSL)],
    [addr(OWN, 'wsl-original-term'), view('wsl-original-term', null, OWN)],
    [addr(PAIRED, 'remote-chat-1'), view('remote-chat-1', 'tailnet:pair1', PAIRED)],
    ['waiting:tailnet:pair2|remote-chat-4', view('remote-chat-4', 'tailnet:pair2', null)],
  ]
}

function profileHead(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    revision: 40,
    workspaceWindows: [
      {
        id: 'primary',
        kind: 'primary',
        chats: [
          addr(OWN, 'local-1'),
          addr(SSH, 'ssh-copy'),
          'waiting:ssh:box3|ssh-late',
          addr(WSL, 'wsl-term'),
          addr(PAIRED, 'remote-chat-1'),
          'waiting:tailnet:pair2|remote-chat-4',
        ],
        activeChat: addr(WSL, 'wsl-term'),
        lastFocusedAt: 10,
      },
      {
        id: 'w2',
        kind: 'detached',
        chats: [addr(WSL, 'wsl-mixed'), 'waiting:wsl:Debian|wsl-term-unheard', addr(OWN, 'wsl-original-term')],
        activeChat: 'waiting:wsl:Debian|wsl-term-unheard',
        lastFocusedAt: 20,
      },
    ],
    primaryWorkspaceWindowId: 'primary',
    activeChat: addr(WSL, 'wsl-term'),
    tombstones: [],
  }
}

/** box1 and Ubuntu were handed over; box2 still waits; a terminal chat of Ubuntu is still planned. */
function profileJournal() {
  return {
    v: 1 as const,
    environments: {
      'ssh:box1': { state: 'retired', migrationId: 'm1', records: [], workspacesHandedOver: true },
      'ssh:box2': {
        state: 'planned',
        migrationId: 'm2',
        records: [{ kind: 'workspace', id: 'ssh-original', digest: 'd', file: 'f' }],
      },
      'ssh:box3': { state: 'retired', migrationId: 'm3', records: [], workspacesHandedOver: true },
      'wsl:Ubuntu': {
        state: 'planned',
        migrationId: 'm4',
        workspacesHandedOver: true,
        records: [
          { kind: 'workspace', id: 'wsl-original-term', digest: 'd', file: 'f1' },
          { kind: 'schedule', id: 's1', digest: 'd', file: 'f2' },
        ],
      },
    },
  }
}

function planInput(): ConvertedChatsInput {
  return {
    rows: profileRecords().map((body, position) => ({ id: body.id as string, position, body: JSON.stringify(body) })),
    views: profileViews().map(([id, body], position) => ({ id, position, body: JSON.stringify(body) })),
    head: profileHead(),
    journal: profileJournal(),
    ownEnvironmentId: () => OWN,
    environmentOfRoute: (route) => ROUTES[route] ?? null,
    platform: 'win32',
  }
}

test("each record of another machine's chat is deleted, with a row saying where its chat is", () => {
  const plan = planConvertedChats(planInput())
  const rows = new Map(plan.converted.map((row) => [row.oldId, row]))
  assert.deepEqual(plan.deleted.map((record) => record.id).sort(), [
    'attached-1',
    'attached-waiting',
    'ssh-copy',
    'ssh-late',
    'ssh-original',
    'wsl-chat',
    'wsl-mixed',
  ])
  assert.deepEqual(rows.get('attached-1'), {
    oldId: 'attached-1',
    route: 'tailnet:pair1',
    chatId: 'remote-chat-1',
    address: addr(PAIRED, 'remote-chat-1'),
    here: false,
    body: null,
  })
  assert.equal(rows.get('attached-waiting')?.address, null, 'a machine not heard from is not guessed')
  assert.equal(rows.get('attached-waiting')?.chatId, 'remote-chat-4')
  assert.equal(rows.get('ssh-copy')?.address, addr(SSH, 'ssh-copy'))
  assert.equal(rows.get('ssh-copy')?.body, null, 'a copy of a chat the machine was handed keeps no body')
  assert.equal(rows.get('wsl-chat')?.route, 'wsl:Ubuntu')
  assert.equal(rows.get('wsl-chat')?.body, null)
})

test('a record a hand-over has not delivered keeps its body for it', () => {
  const plan = planConvertedChats(planInput())
  const row = plan.converted.find((each) => each.oldId === 'ssh-original')!
  assert.equal(row.route, 'ssh:box2')
  assert.deepEqual(
    JSON.parse(row.body!),
    profileRecords().find((each) => each.id === 'ssh-original'),
  )
  // With no journal that reads, every body is kept: the machine answers one it has as its own.
  const unread = planConvertedChats({ ...planInput(), journal: null })
  assert.ok(
    unread.converted.filter((each) => !each.here).every((each) => each.oldId.startsWith('attached') || each.body),
  )
  assert.equal(unread.journal, null)
})

test("a WSL terminal chat becomes this computer's, with every field its resume reads, and its view moves here", () => {
  const plan = planConvertedChats(planInput())
  const change = plan.changed.find((each) => each.id === 'wsl-term')!
  const after = JSON.parse(change.to) as Record<string, unknown>
  const { environment: _environment, ...expected } = profileRecords().find((each) => each.id === 'wsl-term')!
  assert.deepEqual(after, expected)
  assert.deepEqual((after.agents as Record<string, unknown>)['wt-a'], terminalAgent)
  assert.equal(after.hostId, 'wsl:Ubuntu', 'its terminals still run in the distribution')
  assert.deepEqual(
    plan.converted.find((each) => each.oldId === 'wsl-term'),
    {
      oldId: 'wsl-term',
      route: 'wsl:Ubuntu',
      chatId: 'wsl-term',
      address: addr(OWN, 'wsl-term'),
      here: true,
      body: null,
    },
  )
  // Its view, and a waiting one of a distribution never heard from, are at this computer's address.
  assert.ok(plan.viewsDeleted.includes(addr(WSL, 'wsl-term')))
  assert.ok(plan.viewsDeleted.includes('waiting:wsl:Debian|wsl-term-unheard'))
  const written = new Map(plan.viewsWritten.map((each) => [each.id, JSON.parse(each.body) as Record<string, unknown>]))
  assert.deepEqual(written.get(addr(OWN, 'wsl-term')), view('wsl-term', null, OWN))
  assert.deepEqual(written.get(addr(OWN, 'wsl-term-unheard')), view('wsl-term-unheard', null, OWN))
  const [primary, detached] = plan.head!.workspaceWindows as Array<{ chats: string[]; activeChat: string }>
  assert.equal(primary!.chats[3], addr(OWN, 'wsl-term'), 'in its place')
  assert.equal(primary!.activeChat, addr(OWN, 'wsl-term'))
  assert.equal(detached!.activeChat, addr(OWN, 'wsl-term-unheard'))
  assert.equal(plan.head!.activeChat, addr(OWN, 'wsl-term'))
  // A WSL chat with no agents goes the same way.
  assert.equal(plan.converted.find((each) => each.oldId === 'wsl-empty')?.here, true)
})

test('a terminal chat still waiting to be handed over is kept here and taken off the hand-over', () => {
  const plan = planConvertedChats(planInput())
  assert.ok(!plan.deleted.some((each) => each.id === 'wsl-original-term'))
  assert.ok(!plan.changed.some((each) => each.id === 'wsl-original-term'), 'nothing of it changes')
  assert.equal(plan.converted.find((each) => each.oldId === 'wsl-original-term')?.here, true)
  assert.deepEqual(
    plan.journal!.environments['wsl:Ubuntu']!.records!.map((each) => each.id),
    ['s1'],
    'the rest of its hand-over still goes',
  )
})

test('a WSL chat of terminal and chat agents is split: its terminals move into a chat of this computer beside it', () => {
  const plan = planConvertedChats(planInput())
  const newId = splitTerminalsId('wsl-mixed')
  const made = plan.made.find((each) => each.id === newId)!
  const body = JSON.parse(made.body) as Record<string, unknown>
  assert.equal(body.name, 'Chat wsl-mixed (terminals)')
  assert.equal(body.folderPath, '/Users/dev/projects/demo')
  assert.equal(body.hostId, 'wsl:Ubuntu')
  assert.equal(body.environment, undefined)
  assert.equal(body.highlight, undefined, 'marks stay with the chat')
  assert.deepEqual(body.agents, { 'wt-a': terminalAgent })
  const row = plan.converted.find((each) => each.oldId === 'wsl-mixed')!
  assert.equal(row.here, false)
  const [, detached] = plan.head!.workspaceWindows as Array<{ chats: string[] }>
  assert.deepEqual(detached!.chats.slice(0, 2), [addr(WSL, 'wsl-mixed'), addr(OWN, newId)])
})

test('a waiting view of a machine that has answered since is placed at its address', () => {
  const plan = planConvertedChats(planInput())
  assert.ok(plan.viewsDeleted.includes('waiting:ssh:box3|ssh-late'))
  assert.ok(plan.viewsWritten.some((each) => each.id === addr(LATE, 'ssh-late')))
  const [primary] = plan.head!.workspaceWindows as Array<{ chats: string[] }>
  assert.equal(primary!.chats[2], addr(LATE, 'ssh-late'))
  // One of a machine still not heard from waits, as it did.
  assert.ok(primary!.chats.includes('waiting:tailnet:pair2|remote-chat-4'))
  assert.equal(plan.report.placed, 1)
})

const folders: string[] = []
afterEach(() => {
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true })
})

/** A data folder at format 9 holding the profile. */
function profileFolder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'se-converted-'))
  folders.push(dir)
  assert.equal(prepareDataFormat(dir, { version: '1.0.0', format: 9 }).format, 9)
  writeFileSync(join(dir, STUDIO_ENVIRONMENT_FILENAME), `${JSON.stringify({ id: OWN })}\n`)
  writeFileSync(join(dir, 'environments.json'), JSON.stringify({ version: 1, routes: ROUTES, environments: {} }))
  writeFileSync(join(dir, HANDOVER_JOURNAL_FILENAME), `${JSON.stringify(profileJournal())}\n`)
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    connection.run('INSERT INTO chat_registry (id, body) VALUES (1, ?)', [JSON.stringify(profileHead())])
    for (const [position, body] of profileRecords().entries())
      connection.run('INSERT INTO chats (id, position, body) VALUES (?, ?, ?)', [
        body.id as string,
        position,
        JSON.stringify(body),
      ])
    for (const [position, [id, body]] of profileViews().entries())
      connection.run('INSERT INTO chat_views (id, position, body) VALUES (?, ?, ?)', [
        id,
        position,
        JSON.stringify(body),
      ])
  } finally {
    connection.close()
  }
  return dir
}

function dump(dir: string): Record<string, unknown> {
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    return {
      head: connection.get<{ body: string }>('SELECT body FROM chat_registry WHERE id = 1')?.body,
      chats: connection.all('SELECT id, position, body FROM chats ORDER BY id').map((row) => ({ ...row })),
      views: connection.all('SELECT id, position, body FROM chat_views ORDER BY id').map((row) => ({ ...row })),
      converted: connection.all('SELECT * FROM converted_chats ORDER BY old_id').map((row) => ({ ...row })),
      journal: readFileSync(join(dir, HANDOVER_JOURNAL_FILENAME), 'utf8'),
    }
  } finally {
    connection.close()
  }
}

const formatOf = (dir: string) =>
  (JSON.parse(readFileSync(join(dir, DATA_FORMAT_FILENAME), 'utf8')) as { format: number }).format

test('format 10 keeps where each chat went and the records still to hand over, and asks nothing of any machine', () => {
  const dir = profileFolder()
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    assert.deepEqual(
      connection
        .all<{ name: string }>('SELECT name FROM pragma_table_info(?)', ['converted_chats'])
        .map((row) => row.name),
      ['old_id', 'route', 'chat_id', 'address', 'here', 'body'],
    )
  } finally {
    connection.close()
  }
})

test('format 10 runs once, and run again on its own data changes nothing', () => {
  const dir = profileFolder()
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    assert.ok(convertChats(connection, dir, 'win32'))
  } finally {
    connection.close()
  }
  const after = dump(dir)
  const ids = (after.chats as Array<{ id: string }>).map((row) => row.id)
  assert.deepEqual(ids, [
    'local-1',
    'wsl-empty',
    'wsl-mixed-terminals',
    'wsl-original-term',
    'wsl-term',
    'wsl-term-unheard',
  ])
  assert.equal((after.converted as unknown[]).length, 11)
  assert.match(after.journal as string, /"s1"/u)
  assert.doesNotMatch(after.journal as string, /wsl-original-term/u)

  const again = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    assert.equal(convertChats(again, dir, 'win32'), null)
  } finally {
    again.close()
  }
  assert.deepEqual(dump(dir), after)
})

test('format 10 runs from format 9 through the framework, keeps the copy before it, and a second start changes nothing', () => {
  assert.equal(CONVERTED_CHATS_STEP.to, STUDIO_DATA_FORMAT)
  const dir = profileFolder()
  assert.deepEqual(prepareDataFormat(dir, { version: '2.0.0' }), {
    format: CONVERTED_CHATS_STEP.to,
    migrated: [CONVERTED_CHATS_STEP.to],
    restored: false,
  })
  assert.ok(readFileSync(join(dir, databaseCopyName(CONVERTED_CHATS_STEP.to))).length > 0)
  const after = dump(dir)
  // Whatever the platform: every record marked as another machine's is gone.
  for (const row of after.chats as Array<{ body: string }>) {
    const body = JSON.parse(row.body) as Record<string, unknown>
    assert.equal(body.environment, undefined)
    assert.equal(body.remoteOrigin, undefined)
  }
  assert.deepEqual(prepareDataFormat(dir, { version: '2.0.0' }).migrated, [])
  assert.deepEqual(dump(dir), after)
})

test('a format 10 that fails is put back as it was, the hand-over journal with it', () => {
  const dir = profileFolder()
  const before = dump(dir)
  const failing = {
    ...CONVERTED_CHATS_STEP,
    run(dataDir: string) {
      const connection = prepareStudioDatabase(join(dataDir, STUDIO_DATABASE_FILENAME))
      try {
        convertChats(connection, dataDir, 'win32')
      } finally {
        connection.close()
      }
      throw new Error('stopped after writing')
    },
  }
  const steps = STUDIO_DATA_FORMAT_STEPS.map((step) => (step === CONVERTED_CHATS_STEP ? failing : step))
  assert.throws(() => prepareDataFormat(dir, { version: '2.0.0', steps }), StudioDataMigrationError)
  assert.deepEqual(dump(dir), before)
  assert.equal(formatOf(dir), 9)
})

/** A plan of these records and views alone, all in one window, with the profile's machines. */
function planOf(
  records: Array<Record<string, unknown>>,
  views: Array<[string, Record<string, unknown>]>,
  journal = profileJournal(),
) {
  return planConvertedChats({
    rows: records.map((body, position) => ({ id: body.id as string, position, body: JSON.stringify(body) })),
    views: views.map(([id, body], position) => ({ id, position, body: JSON.stringify(body) })),
    head: {
      workspaceWindows: [
        { id: 'primary', kind: 'primary', chats: views.map(([id]) => id), activeChat: views[0]?.[0] ?? null },
      ],
      primaryWorkspaceWindowId: 'primary',
      activeChat: null,
    },
    journal,
    ownEnvironmentId: () => OWN,
    environmentOfRoute: (route) => ROUTES[route] ?? null,
    platform: 'win32',
  })
}

test('a WSL record from before the hand-over takes its view to the distribution, and a split one gets its terminals beside it', () => {
  const plan = planOf(
    [
      record('orig-chat', { hostId: 'wsl:Ubuntu', agents: { 'wc-a': chatAgent } }),
      record('orig-mixed', { hostId: 'wsl:Ubuntu', agents: { 'wt-a': terminalAgent, 'wc-a': chatAgent } }),
      record('orig-unheard', { hostId: 'wsl:Debian', agents: { 'wc-a': chatAgent } }),
    ],
    [
      [addr(OWN, 'orig-chat'), { ...view('orig-chat', null, OWN), layoutEditedAt: 9 }],
      [addr(OWN, 'orig-mixed'), view('orig-mixed', null, OWN)],
      [addr(OWN, 'orig-unheard'), view('orig-unheard', null, OWN)],
    ],
  )
  const written = new Map(plan.viewsWritten.map((each) => [each.id, JSON.parse(each.body) as Record<string, unknown>]))
  // Its arrangement goes with it, to its address there.
  assert.deepEqual(written.get(addr(WSL, 'orig-chat')), {
    ...view('orig-chat', 'wsl:Ubuntu', WSL),
    layoutEditedAt: 9,
  })
  // A distribution not heard from: the view waits for it.
  assert.equal(written.get('waiting:wsl:Debian|orig-unheard')?.route, 'wsl:Debian')
  assert.ok(plan.viewsDeleted.includes(addr(OWN, 'orig-chat')))
  const [primary] = plan.head!.workspaceWindows as Array<{ chats: string[] }>
  assert.deepEqual(primary!.chats, [
    addr(WSL, 'orig-chat'),
    addr(WSL, 'orig-mixed'),
    addr(OWN, splitTerminalsId('orig-mixed')),
    'waiting:wsl:Debian|orig-unheard',
  ])
})

test("a split moves its terminal agents' tabs into the new chat's view, and leaves the distribution's view the rest", () => {
  const tab = (agentId: string) => ({ type: 'tab', id: `t-${agentId}`, component: 'agent', config: { agentId } })
  const files = { type: 'tab', id: 'files', component: 'files' }
  const arranged = {
    ...view('mixed', 'wsl:Ubuntu', WSL),
    layoutModel: {
      global: { tabEnableClose: true },
      borders: [],
      layout: {
        type: 'row',
        children: [
          { type: 'tabset', selected: 2, children: [tab('wc-a'), files, tab('wt-a')] },
          { type: 'tabset', selected: 0, children: [tab('wt-b')] },
        ],
      },
    },
  }
  const plan = planOf(
    [
      record('mixed', {
        environment: ubuntu,
        hostId: 'wsl:Ubuntu',
        agents: { 'wc-a': chatAgent, 'wt-a': terminalAgent, 'wt-b': { ...terminalAgent, id: 'wt-b' } },
      }),
    ],
    [[addr(WSL, 'mixed'), arranged]],
  )
  const changed = new Map(plan.viewsChanged.map((each) => [each.id, JSON.parse(each.body) as Record<string, unknown>]))
  // The distribution's chat keeps its own tabs and the rest of its arrangement.
  assert.deepEqual(changed.get(addr(WSL, 'mixed'))!.layoutModel, {
    global: { tabEnableClose: true },
    borders: [],
    layout: { type: 'row', children: [{ type: 'tabset', selected: 1, children: [tab('wc-a'), files] }] },
  })
  const terminals = plan.viewsWritten.find((each) => each.id === addr(OWN, splitTerminalsId('mixed')))!
  assert.deepEqual((JSON.parse(terminals.body) as { layoutModel: unknown }).layoutModel, {
    global: {},
    borders: [],
    layout: { type: 'row', children: [{ type: 'tabset', selected: 0, children: [tab('wt-a'), tab('wt-b')] }] },
  })
})

test("what a split's terminal agent opened or was sent stays here, under the new chat; the chat agent's goes on", () => {
  const dir = profileFolder()
  const opened = (url: string, agentId: string) => ({
    url,
    state: 'open',
    title: 'Fix',
    openedByWorkspaceId: 'wsl-mixed',
    openedByAgentId: agentId,
    watch: { startedAt: 1 },
    untold: [{ conversation: { workspaceId: 'wsl-mixed', agentId }, kind: 'checks' }],
  })
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    for (const [position, row] of [
      opened('https://github.com/acme/app/pull/7', 'wt-a'),
      opened('https://github.com/acme/app/pull/8', 'wc-a'),
    ].entries())
      connection.run('INSERT INTO pull_requests (id, position, body) VALUES (?, ?, ?)', [
        row.url,
        position,
        JSON.stringify(row),
      ])
    connection.run('INSERT INTO store_records (name, body) VALUES (?, ?)', [
      'scheduled_messages',
      JSON.stringify({
        version: 1,
        messages: [
          { id: 'm-1', workspaceId: 'wsl-mixed', agentId: 'wt-a', text: 'later' },
          { id: 'm-2', workspaceId: 'wsl-mixed', agentId: 'wc-a', text: 'later' },
        ],
        heldSources: [],
      }),
    ])
    convertChats(connection, dir, 'win32')
    const rows = new Map(
      connection
        .all<{ id: string; body: string }>('SELECT id, body FROM pull_requests')
        .map((row) => [row.id, JSON.parse(row.body) as ReturnType<typeof opened>]),
    )
    const moved = rows.get('https://github.com/acme/app/pull/7')!
    assert.equal(moved.openedByWorkspaceId, splitTerminalsId('wsl-mixed'))
    assert.deepEqual(moved.untold[0]!.conversation, { workspaceId: splitTerminalsId('wsl-mixed'), agentId: 'wt-a' })
    assert.deepEqual(moved.watch, { startedAt: 1 }, 'its watch kept')
    assert.equal(rows.get('https://github.com/acme/app/pull/8')!.openedByWorkspaceId, 'wsl-mixed')
    const messages = (
      JSON.parse(
        connection.get<{ body: string }>("SELECT body FROM store_records WHERE name = 'scheduled_messages'")!.body,
      ) as { messages: Array<{ id: string; workspaceId: string }> }
    ).messages
    assert.deepEqual(
      messages.map((message) => `${message.id} ${message.workspaceId}`),
      [`m-1 ${splitTerminalsId('wsl-mixed')}`, 'm-2 wsl-mixed'],
    )
  } finally {
    connection.close()
  }
})

test('a pull request a planned hand-over had taken from a WSL terminal chat kept here is put back here', () => {
  const dir = profileFolder()
  const url = 'https://github.com/acme/app/pull/9'
  const pending = join(dir, 'environment-migration', 'pending', 'm4')
  mkdirSync(pending, { recursive: true })
  const copy = (workspaceId: string, prUrl: string) => ({
    kind: 'pull-request',
    id: prUrl,
    digest: 'd',
    body: {
      workspaceId,
      agentId: 'wt-a',
      url: prUrl,
      title: 'Port the parser',
      watched: true,
      untold: [{ kind: 'checks' }],
    },
    files: [],
  })
  writeFileSync(join(pending, 'pr-kept.json'), JSON.stringify(copy('wsl-original-term', url)))
  writeFileSync(
    join(pending, 'pr-other.json'),
    JSON.stringify(copy('someone-else', 'https://github.com/acme/app/pull/10')),
  )
  const journal = profileJournal()
  journal.environments['wsl:Ubuntu'].records.push(
    { kind: 'pull-request', id: url, digest: 'd', file: 'pr-kept.json' },
    { kind: 'pull-request', id: 'https://github.com/acme/app/pull/10', digest: 'd', file: 'pr-other.json' },
  )
  writeFileSync(join(dir, HANDOVER_JOURNAL_FILENAME), JSON.stringify(journal))
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    convertChats(connection, dir, 'win32')
    const rows = connection.all<{ id: string; body: string }>('SELECT id, body FROM pull_requests')
    assert.deepEqual(
      rows.map((row) => row.id),
      [url],
    )
    const row = JSON.parse(rows[0]!.body) as Record<string, unknown>
    assert.equal(row.openedByWorkspaceId, 'wsl-original-term')
    assert.equal(row.openedByAgentId, 'wt-a')
    assert.deepEqual(row.untold, [{ kind: 'checks' }])
    assert.ok(typeof (row.watch as { startedAt?: unknown }).startedAt === 'number', 'watched again')
  } finally {
    connection.close()
  }
  const after = JSON.parse(readFileSync(join(dir, HANDOVER_JOURNAL_FILENAME), 'utf8')) as {
    environments: Record<string, { records: Array<{ id: string }> }>
  }
  assert.deepEqual(
    after.environments['wsl:Ubuntu']!.records.map((record) => record.id),
    ['s1', 'https://github.com/acme/app/pull/10'],
    "another chat's pull request still goes",
  )
})

/** A folder at format 9 whose WSL hand-over still has these pending copies planned, beside the profile's. */
function folderWithPlanned(
  copies: Array<{ file: string; copy: Record<string, unknown> }>,
  extra: Array<Record<string, unknown>> = [],
) {
  const dir = profileFolder()
  const pending = join(dir, 'environment-migration', 'pending', 'm4')
  mkdirSync(pending, { recursive: true })
  for (const { file, copy } of copies) writeFileSync(join(pending, file), JSON.stringify(copy))
  const journal = profileJournal()
  for (const { file, copy } of copies)
    journal.environments['wsl:Ubuntu'].records.push({
      kind: copy.kind as string,
      id: copy.id as string,
      digest: 'd',
      file,
    })
  writeFileSync(join(dir, HANDOVER_JOURNAL_FILENAME), JSON.stringify(journal))
  if (extra.length) {
    const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
    try {
      for (const [index, body] of extra.entries())
        connection.run('INSERT INTO chats (id, position, body) VALUES (?, ?, ?)', [
          body.id as string,
          100 + index,
          JSON.stringify(body),
        ])
    } finally {
      connection.close()
    }
  }
  return dir
}

test("a pull request a split's terminal agent had planned for its distribution comes back with its news for the new chat", async () => {
  const { createPullRequestUntoldWakes } = await import('../pull-requests/pull-request-untold')
  const url = 'https://github.com/acme/app/pull/11'
  const wake = { url, number: 11, repo: 'acme/app', news: [{ kind: 'checks-failed' }] }
  const dir = folderWithPlanned(
    [
      {
        file: 'pr-split.json',
        copy: {
          kind: 'pull-request',
          id: url,
          digest: 'd',
          body: {
            workspaceId: 'orig-mixed',
            agentId: 'wt-a',
            url,
            title: 'Fix',
            watched: false,
            untold: [{ conversation: { workspaceId: 'orig-mixed', agentId: 'wt-a' }, wake }],
          },
          files: [],
        },
      },
    ],
    [record('orig-mixed', { hostId: 'wsl:Ubuntu', agents: { 'wt-a': terminalAgent, 'wc-a': chatAgent } })],
  )
  const before = Date.now()
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    convertChats(connection, dir, 'win32')
    const row = JSON.parse(
      connection.get<{ body: string }>('SELECT body FROM pull_requests WHERE id = ?', [url])!.body,
    ) as { openedByWorkspaceId: string; openedAt: number; untold: unknown }
    assert.equal(row.openedByWorkspaceId, splitTerminalsId('orig-mixed'))
    const untold = createPullRequestUntoldWakes()
    untold.load(url, row.untold)
    assert.deepEqual(untold.chats(), [{ workspaceId: splitTerminalsId('orig-mixed'), agentId: 'wt-a' }])
    assert.ok(row.openedAt >= before, 'it sorts as put back now, not as the oldest')
  } finally {
    connection.close()
  }
})

test("a waiting hand-over's copy that cannot be read stops format 10, which is undone and changes nothing", async () => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return
  const { chmodSync } = await import('node:fs')
  const url = 'https://github.com/acme/app/pull/12'
  const dir = folderWithPlanned([
    {
      file: 'pr-locked.json',
      copy: {
        kind: 'pull-request',
        id: url,
        digest: 'd',
        body: { workspaceId: 'wsl-original-term', agentId: 'wt-a', url },
        files: [],
      },
    },
  ])
  const before = dump(dir)
  const locked = join(dir, 'environment-migration', 'pending', 'm4', 'pr-locked.json')
  chmodSync(locked, 0o000)
  try {
    assert.throws(() => prepareDataFormat(dir, { version: '2.0.0' }), StudioDataMigrationError)
  } finally {
    chmodSync(locked, 0o600)
  }
  assert.deepEqual(dump(dir), before)
  assert.equal(formatOf(dir), 9)
})

test('a terminal chat kept here gets back its scheduled message and held words a planned hand-over had taken, with their files', async () => {
  const { createHash } = await import('node:crypto')
  const picture = Buffer.from('png bytes')
  const sha256 = createHash('sha256').update(picture).digest('hex')
  const dir = folderWithPlanned([
    {
      file: 'sm-later.json',
      copy: {
        kind: 'scheduled-message',
        id: 'sm-later',
        digest: 'd',
        body: {
          id: 'sm-later',
          workspaceId: 'wsl-original-term',
          agentId: 'wt-a',
          text: 'run the tests',
          sendAt: 5,
          createdAt: 1,
        },
        files: [],
      },
    },
    {
      file: 'sm-held.json',
      copy: {
        kind: 'scheduled-message',
        id: 'sm-held',
        digest: 'd',
        body: {
          id: 'sm-held',
          workspaceId: 'wsl-original-term',
          agentId: 'wt-a',
          text: 'look at this',
          sendAt: 6,
          createdAt: 2,
          queued: true,
          carried: { images: [{ sha256, name: 'shot.png', bytes: picture.length, mediaType: 'image/png' }] },
        },
        files: [{ sha256, name: 'shot.png', mediaType: 'image/png', bytes: picture.length }],
      },
    },
  ])
  mkdirSync(join(dir, 'environment-migration', 'pending', 'm4', 'files'), { recursive: true })
  writeFileSync(join(dir, 'environment-migration', 'pending', 'm4', 'files', sha256), picture)
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    convertChats(connection, dir, 'win32')
    const store = JSON.parse(
      connection.get<{ body: string }>("SELECT body FROM store_records WHERE name = 'scheduled_messages'")!.body,
    ) as {
      messages: Array<{ id: string; workspaceId: string; carried?: { images: Array<{ path: string; name: string }> } }>
    }
    assert.deepEqual(
      store.messages.map((message) => `${message.id} ${message.workspaceId}`),
      ['sm-later wsl-original-term', 'sm-held wsl-original-term'],
    )
    const image = store.messages[1]!.carried!.images[0]!
    assert.equal(image.name, 'shot.png')
    assert.ok(image.path.startsWith(join(dir, 'held-message-pictures')), image.path)
    assert.deepEqual(readFileSync(image.path), picture, 'its picture is on this disk again')
  } finally {
    connection.close()
  }
  const journal = JSON.parse(readFileSync(join(dir, HANDOVER_JOURNAL_FILENAME), 'utf8')) as {
    environments: Record<string, { records: Array<{ id: string }> }>
  }
  assert.deepEqual(
    journal.environments['wsl:Ubuntu']!.records.map((record) => record.id),
    ['s1'],
    'neither goes to the distribution',
  )
})

test("a split keeps the distribution's chat on the tab it had selected", () => {
  const tab = (agentId: string) => ({ type: 'tab', id: `t-${agentId}`, component: 'agent', config: { agentId } })
  const arranged = {
    ...view('mixed', 'wsl:Ubuntu', WSL),
    layoutModel: {
      global: {},
      borders: [],
      layout: {
        type: 'row',
        children: [{ type: 'tabset', selected: 1, children: [tab('wt-a'), tab('wc-a'), tab('wc-b')] }],
      },
    },
  }
  const plan = planOf(
    [
      record('mixed', {
        environment: ubuntu,
        hostId: 'wsl:Ubuntu',
        agents: { 'wt-a': terminalAgent, 'wc-a': chatAgent, 'wc-b': { ...chatAgent, id: 'wc-b' } },
      }),
    ],
    [[addr(WSL, 'mixed'), arranged]],
  )
  const changed = JSON.parse(plan.viewsChanged.find((each) => each.id === addr(WSL, 'mixed'))!.body) as {
    layoutModel: { layout: { children: Array<{ selected: number; children: Array<{ id: string }> }> } }
  }
  const [set] = changed.layoutModel.layout.children
  assert.equal(set!.children[set!.selected]!.id, 't-wc-a', 'the tab it had selected')
})
