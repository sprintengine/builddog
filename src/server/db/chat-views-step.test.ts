import assert from 'node:assert/strict'
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import {
  DATA_FORMAT_FILENAME,
  MIGRATION_BACKUP_DIRNAME,
  prepareDataFormat,
  STUDIO_DATA_FORMAT,
  STUDIO_DATA_FORMAT_STEPS,
  StudioDataMigrationError,
} from '../environment/data-format'
import { STUDIO_ENVIRONMENT_FILENAME } from '../environment/environment-id'
import {
  ARRANGEMENT_FIELDS,
  CHAT_VIEWS_SOURCE,
  CHAT_VIEWS_STEP,
  convertToChatViews,
  planChatViews,
  waitingViewKey,
  type ChatViewsInput,
} from './chat-views-step'
import { copyStudioDatabase, databaseCopyName } from './copies'
import { prepareStudioDatabase, STUDIO_DATABASE_FILENAME } from './database'

// Format 9 on data shaped like a real profile: every kind of record a window
// held before it, two windows with panes open in each, and a machine this
// desktop has not heard from since environment ids existed. Names and paths
// are placeholders.

const OWN = '11111111-1111-4111-8111-111111111111'
const PAIRED = '22222222-2222-4222-8222-222222222222'
const SSH = '33333333-3333-4333-8333-333333333333'
const WSL = '44444444-4444-4444-8444-444444444444'

const layout = (...tabs: Array<Record<string, unknown>>) => ({
  global: {},
  borders: [],
  layout: {
    type: 'row',
    children: [{ type: 'tabset', selected: 0, children: tabs.map((tab) => ({ type: 'tab', ...tab })) }],
  },
})
const agentTab = (agentId: string) => ({ id: `t-${agentId}`, name: agentId, component: 'agent', config: { agentId } })
const meshTab = (connectionId: string, chatId: string, agentId: string, component = 'mesh-conversation') => ({
  id: `mesh-${chatId}`,
  name: 'Remote',
  component,
  config: {
    connectionId,
    machineName: 'desk-b',
    remoteWorkspaceId: chatId,
    remoteAgentId: agentId,
    remoteSessionId: `conversation:${chatId}:${agentId}`,
  },
})

function record(id: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    id,
    name: `Chat ${id}`,
    mode: 'standard',
    folderPath: '/Users/dev/projects/demo',
    templateId: 'solo',
    layoutModel: layout(agentTab(`${id}-a`)),
    agents: {},
    worktreeState: { containerPath: null, entries: {}, updatedAt: null },
    editorState: { openFiles: [], activeFilePath: null },
    createdAt: 1,
    revision: 3,
    fieldEditedAt: { name: 5, layoutModel: 7, folderPath: 0 },
    ...extra,
  }
}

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
  hostId: 'wsl:Ubuntu',
  execution: { mode: 'local', worktreeId: null, cwd: null },
}

const { hostId: _wslHost, ...localTerminalAgent } = terminalAgent

/** The records of the profile, in registry order. */
function profileRecords(): Array<Record<string, unknown>> {
  return [
    record('local-1', {
      layoutModel: layout(
        agentTab('local-1-a'),
        { id: 'term', name: 'Shell', component: 'terminal', config: { terminalId: 'p1' } },
        { id: 'mod', name: 'Board', component: 'some-module-panel' },
      ),
      paneState: {
        open: true,
        tabs: [
          { id: 'b1', kind: 'browser', url: 'http://localhost:5173' },
          { id: 'd1', kind: 'diff', diff: { focusPath: null, focusKind: null } },
        ],
      },
      moduleState: { 'some-module': { pinned: true } },
      fileExplorerState: { expandedPaths: ['src'], selectedPath: null },
    }),
    record('local-term', {
      agents: { 'lt-a': { ...localTerminalAgent, id: 'lt-a', cliSessionId: 'sess-local-1' } },
      layoutModel: layout(agentTab('lt-a')),
    }),
    record('local-settled', { settledAt: 100 }),
    record('ssh-copy', { environment: { kind: 'ssh', id: 'box1', label: 'build-box' }, folderPath: '/home/dev/proj' }),
    record('wsl-copy', { environment: { kind: 'wsl', id: 'Ubuntu', label: 'Ubuntu' }, hostId: 'wsl:Ubuntu' }),
    record('wsl-term', {
      environment: { kind: 'wsl', id: 'Ubuntu', label: 'Ubuntu' },
      hostId: 'wsl:Ubuntu',
      agents: { 'wt-a': terminalAgent },
      layoutModel: layout(agentTab('wt-a')),
    }),
    record('wsl-original', { hostId: 'wsl:Ubuntu' }),
    record('attached-1', {
      remoteOrigin: {
        connectionId: 'pair1',
        machineName: 'desk-b',
        workspaceId: 'proj-b',
        workspaceName: 'demo',
        workspaceRoot: null,
        sessionId: 'conversation:remote-chat-1:ra1',
      },
      layoutModel: layout(meshTab('pair1', 'remote-chat-1', 'ra1')),
    }),
    record('attached-old', {
      remoteOrigin: {
        connectionId: 'pair1',
        machineName: 'desk-b',
        workspaceId: 'remote-chat-2',
        workspaceName: 'demo',
        workspaceRoot: null,
      },
      layoutModel: layout(meshTab('pair1', 'remote-chat-2', 'ra2', 'fleet-conversation')),
    }),
    // Two records of one chat, one in each window: the detached window was focused last.
    record('dup-primary', {
      remoteOrigin: {
        connectionId: 'pair1',
        machineName: 'desk-b',
        workspaceId: 'x',
        workspaceName: 'demo',
        workspaceRoot: null,
        sessionId: 'conversation:remote-chat-3:ra3',
      },
      layoutModel: layout(meshTab('pair1', 'remote-chat-3', 'ra3')),
    }),
    record('dup-detached', {
      remoteOrigin: {
        connectionId: 'pair1',
        machineName: 'desk-b',
        workspaceId: 'x',
        workspaceName: 'demo',
        workspaceRoot: null,
        sessionId: 'conversation:remote-chat-3:ra3',
      },
      layoutModel: layout(meshTab('pair1', 'remote-chat-3', 'ra3'), agentTab('kept-tab')),
    }),
    // A paired machine that has not answered since environment ids existed.
    record('attached-waiting', {
      remoteOrigin: {
        connectionId: 'pair2',
        machineName: 'desk-c',
        workspaceId: 'x',
        workspaceName: 'demo',
        workspaceRoot: null,
        sessionId: 'conversation:remote-chat-4:ra4',
      },
      layoutModel: layout(meshTab('pair2', 'remote-chat-4', 'ra4')),
    }),
    record('bad-route', {
      remoteOrigin: {
        connectionId: 'has space',
        machineName: 'desk-d',
        workspaceId: 'remote-chat-5',
        workspaceName: 'demo',
        workspaceRoot: null,
      },
    }),
    record('retired', { mode: 'sprintengine' }),
    record('in-no-window'),
  ]
}

function profileHead(): Record<string, unknown> {
  return {
    schemaVersion: 1,
    revision: 40,
    changedAt: 1,
    lastWrite: { actor: 'ui', at: '' },
    workspaceWindows: [
      {
        id: 'primary',
        kind: 'primary',
        workspaceIds: [
          'local-1',
          'local-term',
          'local-settled',
          'ssh-copy',
          'wsl-copy',
          'wsl-original',
          'attached-old',
          'dup-primary',
          'attached-waiting',
          'bad-route',
          'retired',
          'ghost',
        ],
        activeWorkspaceId: 'dup-primary',
        bounds: null,
        isMaximized: false,
        displayId: null,
        createdAt: 1,
        lastFocusedAt: 10,
      },
      {
        id: 'w2',
        kind: 'detached',
        workspaceIds: ['wsl-term', 'attached-1', 'dup-detached'],
        activeWorkspaceId: 'attached-1',
        bounds: { x: 10, y: 10, width: 900, height: 700 },
        isMaximized: false,
        displayId: 2,
        createdAt: 2,
        lastFocusedAt: 20,
      },
    ],
    primaryWorkspaceWindowId: 'primary',
    activeWorkspaceId: 'dup-primary',
    registryEmptyState: null,
    tombstones: [{ id: 'gone', removedAt: 1, revision: 2 }],
  }
}

const ROUTES: Record<string, string> = { 'tailnet:pair1': PAIRED, 'ssh:box1': SSH, 'wsl:Ubuntu': WSL }

function planInput(records = profileRecords(), head: Record<string, unknown> | null = profileHead()): ChatViewsInput {
  return {
    rows: records.map((body, position) => ({ id: body.id as string, position, body: JSON.stringify(body) })),
    head,
    ownEnvironmentId: () => OWN,
    environmentOfRoute: (route) => ROUTES[route] ?? null,
  }
}

const addr = (environmentId: string, chatId: string) => `${environmentId}:${chatId}`

test('each record becomes a view at the address its pane read, and its window lists it in its place', () => {
  const plan = planChatViews(planInput())!
  const keyOf = new Map(plan.views.map((view) => [view.body.fromRecord, view.key]))
  assert.deepEqual(Object.fromEntries(keyOf), {
    'local-1': addr(OWN, 'local-1'),
    'local-term': addr(OWN, 'local-term'),
    'local-settled': addr(OWN, 'local-settled'),
    'ssh-copy': addr(SSH, 'ssh-copy'),
    'wsl-copy': addr(WSL, 'wsl-copy'),
    'wsl-term': addr(WSL, 'wsl-term'),
    // Not handed over yet: this computer's, as the pane read it.
    'wsl-original': addr(OWN, 'wsl-original'),
    // The chat its session id names; a row from before session ids, the chat it was opened from.
    'attached-1': addr(PAIRED, 'remote-chat-1'),
    'attached-old': addr(PAIRED, 'remote-chat-2'),
    'dup-detached': addr(PAIRED, 'remote-chat-3'),
    'attached-waiting': waitingViewKey('tailnet:pair2', 'remote-chat-4'),
    // Its route does not read: it waits under that text, by the chat its record named.
    'bad-route': waitingViewKey('tailnet:has space', 'remote-chat-5'),
    'in-no-window': addr(OWN, 'in-no-window'),
  })
  // A view's key is the one its body names; none but this Studio's own has no route.
  for (const view of plan.views) {
    const { environmentId, route, chatId } = view.body
    assert.equal(view.key, environmentId ? addr(environmentId, chatId) : waitingViewKey(route, chatId))
    if (route === null) assert.equal(environmentId, OWN)
  }
  const windows = plan.head!.workspaceWindows as Array<Record<string, unknown>>
  assert.deepEqual(
    windows.map((window) => [window.id, window.chats, window.activeChat]),
    [
      [
        'primary',
        [
          addr(OWN, 'local-1'),
          addr(OWN, 'local-term'),
          addr(OWN, 'local-settled'),
          addr(SSH, 'ssh-copy'),
          addr(WSL, 'wsl-copy'),
          addr(OWN, 'wsl-original'),
          addr(PAIRED, 'remote-chat-2'),
          waitingViewKey('tailnet:pair2', 'remote-chat-4'),
          waitingViewKey('tailnet:has space', 'remote-chat-5'),
          addr(OWN, 'in-no-window'),
        ],
        // Its active chat's view is held by the window focused last: it takes its first.
        addr(OWN, 'local-1'),
      ],
      [
        'w2',
        [addr(WSL, 'wsl-term'), addr(PAIRED, 'remote-chat-1'), addr(PAIRED, 'remote-chat-3')],
        addr(PAIRED, 'remote-chat-1'),
      ],
    ],
  )
  // Placement and the rest of the head are as they were; the old keys are gone.
  assert.deepEqual(windows[1].bounds, { x: 10, y: 10, width: 900, height: 700 })
  assert.equal(windows[1].lastFocusedAt, 20)
  assert.ok(!('workspaceIds' in windows[0]) && !('activeWorkspaceId' in windows[0]))
  assert.ok(!('activeWorkspaceId' in plan.head!))
  // The registry's active chat is still open, in the window that holds its view.
  assert.equal(plan.head!.activeChat, addr(PAIRED, 'remote-chat-3'))
  assert.deepEqual(plan.head!.tombstones, [{ id: 'gone', removedAt: 1, revision: 2 }])
  assert.deepEqual(plan.report, { views: 13, waiting: 2, unreadableRoutes: 1, merged: 1, skipped: 1 })
})

test('a view carries its layout, panes and modules unchanged, and the record keeps everything else', () => {
  const records = profileRecords()
  const plan = planChatViews(planInput(records))!
  const view = plan.views.find((entry) => entry.body.fromRecord === 'local-1')!.body
  const local = records[0]
  assert.deepEqual(view.layoutModel, local.layoutModel)
  assert.deepEqual(view.paneState, local.paneState)
  assert.deepEqual(view.moduleState, local.moduleState)
  assert.equal(view.layoutEditedAt, 7)
  assert.equal(view.route, null)
  assert.equal(view.environmentId, OWN)

  for (const original of records.filter((entry) => entry.id !== 'retired')) {
    const written = plan.records.find((entry) => entry.id === original.id)!
    const after = JSON.parse(written.to) as Record<string, unknown>
    const expected: Record<string, unknown> = { ...original }
    for (const field of ARRANGEMENT_FIELDS) delete expected[field]
    const { layoutModel: _layout, ...stamps } = original.fieldEditedAt as Record<string, unknown>
    expected.fieldEditedAt = stamps
    assert.deepEqual(after, expected, original.id as string)
  }
  // A retired row is left as it was, with no view.
  assert.ok(!plan.records.some((entry) => entry.id === 'retired'))
})

test('a WSL terminal chat keeps every field its resume reads, and its view stays at the distribution', () => {
  const plan = planChatViews(planInput())!
  const after = JSON.parse(plan.records.find((entry) => entry.id === 'wsl-term')!.to) as {
    agents: Record<string, Record<string, unknown>>
    hostId: string
  }
  assert.deepEqual(after.agents['wt-a'], terminalAgent)
  assert.equal(after.hostId, 'wsl:Ubuntu')
  assert.equal(plan.views.find((entry) => entry.body.fromRecord === 'wsl-term')!.key, addr(WSL, 'wsl-term'))
})

test('of two records of one chat, the view is the one in the window focused last', () => {
  const plan = planChatViews(planInput())!
  const view = plan.views.find((entry) => entry.key === addr(PAIRED, 'remote-chat-3'))!
  assert.equal(view.body.fromRecord, 'dup-detached')
  // Ties go to the record that is its window's active chat.
  const head = profileHead()
  ;(head.workspaceWindows as Array<Record<string, unknown>>)[1].lastFocusedAt = 10
  const tied = planChatViews(planInput(profileRecords(), head))!
  assert.equal(tied.views.find((entry) => entry.key === addr(PAIRED, 'remote-chat-3'))!.body.fromRecord, 'dup-primary')
})

test("with no environments.json answer, every other machine's view waits and none is guessed", () => {
  const plan = planChatViews({ ...planInput(), environmentOfRoute: () => null })!
  const others = plan.views.filter((view) => view.body.route !== null)
  assert.ok(others.length > 0)
  for (const view of others) {
    assert.equal(view.body.environmentId, null)
    assert.ok(view.key.startsWith('waiting:'))
  }
})

test("this Studio's id is not asked for when there is nothing of its own to convert", () => {
  const plan = planChatViews({
    ...planInput([], profileHead()),
    ownEnvironmentId: () => {
      throw new Error('asked')
    },
  })!
  assert.equal(plan.views.length, 0)
})

test('a row format 8 did not read (no layout) is left as it was and gets no view', () => {
  const { layoutModel: _layout, ...noLayout } = record('no-layout')
  const plan = planChatViews(planInput([record('local-1'), noLayout]))!
  assert.deepEqual(
    plan.views.map((view) => view.key),
    [addr(OWN, 'local-1')],
  )
  assert.deepEqual(
    plan.records.map((entry) => entry.id),
    ['local-1'],
  )
  assert.equal(plan.report.skipped, 1)
})

test('a converted registry is left alone', () => {
  const plan = planChatViews(planInput())!
  assert.equal(planChatViews(planInput(profileRecords(), plan.head)), null)
})

// --- Through the format framework, on a data folder ---

const folders: string[] = []
afterEach(() => {
  for (const dir of folders.splice(0)) {
    try {
      chmodSync(join(dir, STUDIO_ENVIRONMENT_FILENAME), 0o600)
    } catch {
      // Not every test locks it.
    }
    rmSync(dir, { recursive: true, force: true })
  }
})

/** A data folder at format 8 holding the profile. */
function profileFolder(): string {
  const dir = mkdtempSync(join(tmpdir(), 'se-views-'))
  folders.push(dir)
  assert.equal(prepareDataFormat(dir, { version: '1.0.0', format: 8 }).format, 8)
  writeFileSync(join(dir, STUDIO_ENVIRONMENT_FILENAME), `${JSON.stringify({ id: OWN })}\n`)
  writeFileSync(join(dir, 'environments.json'), JSON.stringify({ version: 1, routes: ROUTES, environments: {} }))
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    connection.run('INSERT INTO chat_registry (id, body) VALUES (1, ?)', [JSON.stringify(profileHead())])
    for (const [position, body] of profileRecords().entries())
      connection.run('INSERT INTO chats (id, position, body) VALUES (?, ?, ?)', [
        body.id as string,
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
    }
  } finally {
    connection.close()
  }
}

const formatOf = (dir: string) =>
  (JSON.parse(readFileSync(join(dir, DATA_FORMAT_FILENAME), 'utf8')) as { format: number }).format

test('format 9 runs once from format 8, keeps the copy before it, and a second start changes nothing', () => {
  assert.ok(CHAT_VIEWS_STEP.to <= STUDIO_DATA_FORMAT)
  const dir = profileFolder()
  const format = CHAT_VIEWS_STEP.to
  assert.deepEqual(prepareDataFormat(dir, { version: '2.0.0', format }), {
    format: CHAT_VIEWS_STEP.to,
    migrated: [CHAT_VIEWS_STEP.to],
    restored: false,
  })
  const after = dump(dir)
  assert.equal((after.views as unknown[]).length, 13)
  assert.ok(readFileSync(join(dir, databaseCopyName(CHAT_VIEWS_STEP.to))).length > 0)

  assert.deepEqual(prepareDataFormat(dir, { version: '2.0.0', format }).migrated, [])
  assert.deepEqual(dump(dir), after)

  // The step itself, run again on converted data, writes nothing.
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    assert.equal(convertToChatViews(connection, dir), null)
    assert.deepEqual(
      connection
        .all('SELECT source, records, skipped FROM imports WHERE source = ?', [CHAT_VIEWS_SOURCE])
        .map((row) => ({ ...row })),
      [{ source: CHAT_VIEWS_SOURCE, records: 13, skipped: 1 }],
    )
  } finally {
    connection.close()
  }
  assert.deepEqual(dump(dir), after)
})

test('a format 9 that fails is put back as it was, and the data stays at format 8', () => {
  const dir = profileFolder()
  const before = dump(dir)
  const failing = {
    ...CHAT_VIEWS_STEP,
    run(dataDir: string) {
      CHAT_VIEWS_STEP.run(dataDir)
      throw new Error('stopped after writing')
    },
  }
  const steps = STUDIO_DATA_FORMAT_STEPS.map((step) => (step === CHAT_VIEWS_STEP ? failing : step))
  assert.throws(() => prepareDataFormat(dir, { version: '2.0.0', steps }), StudioDataMigrationError)
  assert.deepEqual(dump(dir), before)
  assert.equal(formatOf(dir), 8)
})

test('a format 9 a crash cut short is put back at the next start', () => {
  const dir = profileFolder()
  const before = dump(dir)
  // What `runStep` leaves before running the step: the copy, the format file aside, and the marker.
  const copy = databaseCopyName(CHAT_VIEWS_STEP.to)
  copyStudioDatabase(dir, copy)
  const backup = join(dir, MIGRATION_BACKUP_DIRNAME)
  mkdirSync(join(backup, 'files'), { recursive: true })
  copyFileSync(join(dir, DATA_FORMAT_FILENAME), join(backup, 'files', DATA_FORMAT_FILENAME))
  writeFileSync(
    join(backup, 'marker.json'),
    JSON.stringify({ from: 8, to: 9, files: [{ path: DATA_FORMAT_FILENAME, existed: true }], database: { copy } }),
  )
  // The step got as far as committing, and the process died before the format was written.
  const connection = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
  try {
    convertToChatViews(connection, dir)
  } finally {
    connection.close()
  }
  assert.notDeepEqual(dump(dir), before)

  assert.equal(prepareDataFormat(dir, { version: '2.0.0', format: 8 }).restored, true)
  assert.deepEqual(dump(dir), before)
  assert.equal(formatOf(dir), 8)
})

test("a format 9 that cannot read this Studio's id changes nothing and refuses", () => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return
  const dir = profileFolder()
  const before = dump(dir)
  chmodSync(join(dir, STUDIO_ENVIRONMENT_FILENAME), 0o000)
  assert.throws(() => prepareDataFormat(dir, { version: '2.0.0' }), StudioDataMigrationError)
  assert.deepEqual(dump(dir), before)
  assert.equal(formatOf(dir), 8)
})
