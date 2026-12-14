import assert from 'node:assert/strict'
import { chmod, mkdir, mkdtemp, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import type { ConversationImportTranscriptInput } from '../../shared/conversation-runtime'
import { emptyAgentLaunchSettings } from '../../shared/launch-settings'
import type { AgentConfigContext } from '../../server/platform/agent-config-dirs'
import type { WorkspaceCreateRequest } from '../workspace-registry-service'
import { createConversationImportService, type ConversationImportWorkspace } from './conversation-import-service'

const roots = new Set<string>()
afterEach(async () => {
  await Promise.all(Array.from(roots, (root) => rm(root, { recursive: true, force: true })))
  roots.clear()
})

const NOW = Date.parse('2026-09-10T12:00:00Z')

const jsonl = (records: Array<Record<string, unknown>>) =>
  `${records.map((record) => JSON.stringify(record)).join('\n')}\n`

function claudeSession(id: string, cwd: string, prompt: string, day = '2026-09-01'): Array<Record<string, unknown>> {
  const common = { sessionId: id, cwd, entrypoint: 'cli' }
  return [
    { ...common, type: 'user', timestamp: `${day}T10:00:00Z`, message: { role: 'user', content: prompt } },
    {
      ...common,
      type: 'assistant',
      timestamp: `${day}T10:00:05Z`,
      message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
    },
  ]
}

async function fixture() {
  const home = await mkdtemp(join(tmpdir(), 'sprintengine-import-service-'))
  roots.add(home)
  const app = join(home, 'code', 'app')
  const site = join(home, 'code', 'site')
  await mkdir(app, { recursive: true })
  await mkdir(site, { recursive: true })
  const projects = join(home, '.claude', 'projects', 'any')
  await mkdir(projects, { recursive: true })
  const write = async (path: string, records: Array<Record<string, unknown>>, at: string) => {
    await writeFile(path, jsonl(records))
    await utimes(path, new Date(at), new Date(at))
  }
  await write(
    join(projects, 'claude-1.jsonl'),
    claudeSession('claude-1', app, 'Fix the login bug'),
    '2026-09-01T10:00:05Z',
  )
  await write(
    join(projects, 'claude-2.jsonl'),
    claudeSession('claude-2', site, 'Write the docs', '2026-09-03'),
    '2026-09-03T10:00:05Z',
  )
  // A session a terminal agent here already runs, and one in a folder that is gone.
  await write(
    join(projects, 'claude-3.jsonl'),
    claudeSession('claude-3', app, 'Resumed already', '2026-09-04'),
    '2026-09-04T10:00:05Z',
  )
  await write(
    join(projects, 'claude-4.jsonl'),
    claudeSession('claude-4', join(home, 'gone'), 'Deleted folder', '2026-09-05'),
    '2026-09-05T10:00:05Z',
  )
  const day = join(home, '.codex', 'sessions', '2026', '09', '02')
  await mkdir(day, { recursive: true })
  await write(
    join(day, 'rollout-2026-09-02T09-00-00-codex-1.jsonl'),
    [
      { timestamp: '2026-09-02T09:00:00Z', type: 'session_meta', payload: { id: 'codex-1', cwd: app, source: 'cli' } },
      {
        timestamp: '2026-09-02T09:00:01Z',
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add caching' }] },
      },
    ],
    '2026-09-02T09:00:01Z',
  )
  return { home, app, site }
}

function harness(
  home: string,
  workspaces: ConversationImportWorkspace[] = [],
  agentContext?: AgentConfigContext,
  chatSessionIds?: () => Promise<string[]>,
) {
  const created: WorkspaceCreateRequest[] = []
  const removed: string[] = []
  const transcripts: ConversationImportTranscriptInput[] = []
  let failTranscript = false
  const service = createConversationImportService({
    listWorkspaces: () => [
      ...workspaces,
      ...created.map((request, index) => ({ id: `ws-${index + 1}`, agents: request.agents })),
    ],
    createWorkspace: (request) => {
      created.push(request)
      return { ok: true, workspaceId: `ws-${created.length}` }
    },
    removeWorkspace: (workspaceId) => removed.push(workspaceId),
    importTranscript: async (input) => {
      transcripts.push(input)
      return failTranscript ? { ok: false, message: 'Disk full.' } : { ok: true }
    },
    getLaunchSettings: () => emptyAgentLaunchSettings(),
    homeDir: () => home,
    env: () => ({}),
    now: () => NOW,
    newAgentSuffix: () => `n${created.length + 1}`,
    ...(agentContext ? { agentContext: () => agentContext } : {}),
    ...(chatSessionIds ? { chatSessionIds } : {}),
  })
  return {
    service,
    created,
    removed,
    transcripts,
    failNext: () => {
      failTranscript = true
    },
  }
}

test('the scan groups both CLIs’ sessions by folder, newest first, leaving out what the app already runs', async () => {
  const { home, app, site } = await fixture()
  const terminal: ConversationImportWorkspace = { id: 'terminal', agents: { a: { cliSessionId: 'claude-3' } } }
  const scan = await harness(home, [terminal]).service.scan()
  assert.ok(scan.ok)
  assert.deepEqual(scan.sources, ['claude-code', 'codex'])
  assert.deepEqual(
    scan.folders.map((folder) => [folder.folderPath, folder.name, folder.sessions.map((session) => session.sessionId)]),
    [
      [site, 'site', ['claude-2']],
      [app, 'app', ['codex-1', 'claude-1']],
    ],
  )
  assert.equal(scan.folders[1]?.sessions[1]?.title, 'Fix the login bug')
})

test('a session is dated by its records, not by a file a copy or a backup touched since', async () => {
  const { home } = await fixture()
  // Copied to this machine today: every file's modified time is now.
  const projects = join(home, '.claude', 'projects', 'any')
  for (const name of ['claude-1.jsonl', 'claude-2.jsonl'])
    await utimes(join(projects, name), new Date(NOW), new Date(NOW))
  const day = join(home, '.codex', 'sessions', '2026', '09', '02')
  await utimes(join(day, 'rollout-2026-09-02T09-00-00-codex-1.jsonl'), new Date(NOW), new Date(NOW))

  const t = harness(home)
  const scan = await t.service.scan()
  assert.ok(scan.ok)
  const updated = Object.fromEntries(
    scan.folders.flatMap((folder) => folder.sessions).map((session) => [session.sessionId, session.updatedAt]),
  )
  assert.deepEqual(updated, {
    'claude-1': Date.parse('2026-09-01T10:00:05Z'),
    'claude-2': Date.parse('2026-09-03T10:00:05Z'),
    'claude-3': Date.parse('2026-09-04T10:00:05Z'),
    'codex-1': Date.parse('2026-09-02T09:00:01Z'),
  })
  await t.service.importSessions({ sessions: [{ source: 'claude-code', sessionId: 'claude-1' }] })
  assert.equal(t.created[0]?.imported?.lastActiveAt, Date.parse('2026-09-01T10:00:05Z'))
})

test('an import makes each session a chat in its folder that resumes the session', async () => {
  const { home, app } = await fixture()
  const t = harness(home)
  const result = await t.service.importSessions({
    sessions: [
      { source: 'claude-code', sessionId: 'claude-1' },
      { source: 'codex', sessionId: 'codex-1' },
    ],
  })
  assert.deepEqual(result, {
    ok: true,
    imported: [
      { source: 'claude-code', sessionId: 'claude-1', workspaceId: 'ws-1', agentId: 'agent-claude-code-n1' },
      { source: 'codex', sessionId: 'codex-1', workspaceId: 'ws-2', agentId: 'agent-codex-n2' },
    ],
    skipped: 0,
    failed: [],
  })
  const [claude, codex] = t.created
  assert.equal(claude?.folderPath, app)
  assert.equal(claude?.name, 'Fix the login bug')
  assert.equal(claude?.background, true)
  assert.deepEqual(claude?.imported, {
    startedAt: Date.parse('2026-09-01T10:00:00Z'),
    lastActiveAt: Date.parse('2026-09-01T10:00:05Z'),
  })
  const agent = claude?.agents?.['agent-claude-code-n1']
  assert.equal(agent?.runtimeKind, 'conversation')
  assert.deepEqual(agent?.conversation, { providerId: 'claude-agent', modelId: 'default' })
  assert.deepEqual(agent?.importedFrom, { source: 'claude-code', sessionId: 'claude-1' })
  assert.deepEqual(codex?.agents?.['agent-codex-n2']?.conversation, { providerId: 'codex-agent', modelId: 'default' })

  assert.deepEqual(
    t.transcripts.map((input) => [input.key, input.providerSessionId, input.events.map((entry) => entry.type)]),
    [
      [
        { workspaceRoot: app, workspaceId: 'ws-1', agentId: 'agent-claude-code-n1' },
        'claude-1',
        ['user_message', 'turn_started', 'content_delta', 'turn_completed'],
      ],
      [
        { workspaceRoot: app, workspaceId: 'ws-2', agentId: 'agent-codex-n2' },
        'codex-1',
        ['user_message', 'turn_started', 'turn_completed'],
      ],
    ],
  )
})

test('a session that is already a chat is skipped, and the scan says so', async () => {
  const { home } = await fixture()
  const t = harness(home)
  await t.service.importSessions({ sessions: [{ source: 'claude-code', sessionId: 'claude-1' }] })
  const again = await t.service.importSessions({
    sessions: [
      { source: 'claude-code', sessionId: 'claude-1' },
      { source: 'claude-code', sessionId: 'claude-1' },
    ],
  })
  assert.ok(again.ok)
  assert.deepEqual([again.imported.length, again.skipped], [0, 2])
  assert.equal(t.created.length, 1)
  const scan = await t.service.scan()
  assert.ok(scan.ok)
  const sessions = scan.folders.flatMap((folder) => folder.sessions)
  assert.equal(sessions.find((session) => session.sessionId === 'claude-1')?.imported, true)
  assert.equal(sessions.find((session) => session.sessionId === 'codex-1')?.imported, false)
})

test('two imports racing for one session make one chat of it', async () => {
  const { home } = await fixture()
  const t = harness(home)
  const asked = { sessions: [{ source: 'claude-code' as const, sessionId: 'claude-1' }] }
  const [first, second] = await Promise.all([t.service.importSessions(asked), t.service.importSessions(asked)])
  assert.ok(first.ok && second.ok)
  assert.equal(first.imported.length + second.imported.length, 1)
  assert.equal(first.skipped + second.skipped, 1)
  assert.equal(t.created.length, 1)
})

test('a chat whose history could not be written is taken back out', async () => {
  const { home } = await fixture()
  const t = harness(home)
  t.failNext()
  const result = await t.service.importSessions({ sessions: [{ source: 'claude-code', sessionId: 'claude-1' }] })
  assert.ok(result.ok)
  assert.deepEqual(result.failed, [
    { source: 'claude-code', sessionId: 'claude-1', title: 'Fix the login bug', message: 'Disk full.' },
  ])
  assert.deepEqual(t.removed, ['ws-1'])
})

test('a session that is not on disk any more fails on its own', async () => {
  const { home } = await fixture()
  const result = await harness(home).service.importSessions({
    sessions: [
      { source: 'codex', sessionId: 'missing' },
      { source: 'claude-code', sessionId: 'claude-4' },
    ],
  })
  assert.ok(result.ok)
  assert.deepEqual(
    result.failed.map((entry) => entry.sessionId),
    ['missing', 'claude-4'],
  )
})

test('a machine with neither CLI has nothing to import', async () => {
  const home = await mkdtemp(join(tmpdir(), 'sprintengine-import-empty-'))
  roots.add(home)
  assert.deepEqual(await harness(home).service.scan(), { ok: true, folders: [], sources: [] })
})

test('a CLI home that is there but cannot be read says so, rather than offering nothing', async () => {
  // Root reads any folder; the permission this stands in for is not one it lacks.
  if (process.platform === 'win32' || process.getuid?.() === 0) return
  const home = await mkdtemp(join(tmpdir(), 'sprintengine-import-locked-'))
  roots.add(home)
  const projects = join(home, '.claude', 'projects')
  await mkdir(projects, { recursive: true })
  await chmod(projects, 0o000)
  try {
    const scan = await harness(home).service.scan()
    assert.equal(scan.ok, false)
    assert.match(!scan.ok ? scan.message : '', /Claude Code's sessions in .*projects/u)
  } finally {
    await chmod(projects, 0o755)
  }
})

test('an import of sessions the scan just listed reads their files, not both CLI homes again', async () => {
  if (process.platform === 'win32' || process.getuid?.() === 0) return
  const { home, app } = await fixture()
  const t = harness(home)
  const scan = await t.service.scan()
  assert.ok(scan.ok)
  // The home can no longer be listed, but its files can still be read by name.
  const projects = join(home, '.claude', 'projects')
  await chmod(projects, 0o300)
  try {
    const result = await t.service.importSessions({ sessions: [{ source: 'claude-code', sessionId: 'claude-1' }] })
    assert.ok(result.ok, 'no second scan, which would have found the home unreadable')
    assert.equal(result.imported.length, 1)
  } finally {
    await chmod(projects, 0o755)
  }

  // A session the scan did not list sends the import back to a full scan.
  const day = join(home, '.codex', 'sessions', '2026', '09', '06')
  await mkdir(day, { recursive: true })
  await writeFile(
    join(day, 'rollout-2026-09-06T09-00-00-codex-2.jsonl'),
    jsonl([
      { timestamp: '2026-09-06T09:00:00Z', type: 'session_meta', payload: { id: 'codex-2', cwd: app, source: 'cli' } },
      {
        timestamp: '2026-09-06T09:00:01Z',
        type: 'response_item',
        payload: { type: 'message', role: 'user', content: [{ type: 'input_text', text: 'Add search' }] },
      },
    ]),
  )
  const later = await t.service.importSessions({ sessions: [{ source: 'codex', sessionId: 'codex-2' }] })
  assert.ok(later.ok)
  assert.equal(later.imported.length, 1)
})

/** An OpenCode database with one session a person typed into, one a probe opened and left, and one spawned agent's. */
async function opencodeFixture(home: string, folder: string): Promise<void> {
  const data = join(home, '.local', 'share', 'opencode')
  await mkdir(data, { recursive: true })
  const { DatabaseSync } = await import('node:sqlite')
  const db = new DatabaseSync(join(data, 'opencode.db'))
  db.exec(`
    CREATE TABLE session (id TEXT PRIMARY KEY, parent_id TEXT, directory TEXT NOT NULL, title TEXT NOT NULL,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, time_archived INTEGER);
    CREATE TABLE message (id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL, data TEXT NOT NULL);
    CREATE TABLE part (id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL,
      time_created INTEGER NOT NULL, data TEXT NOT NULL);
  `)
  const at = Date.parse('2026-09-06T08:00:00Z')
  const session = db.prepare('INSERT INTO session VALUES (?, ?, ?, ?, ?, ?, NULL)')
  session.run('ses_person', null, folder, 'New session - 2026-09-06T08:00:00.000Z', at, at + 9000)
  session.run('ses_probe', null, folder, 'New session - 2026-09-06T08:30:00.000Z', at, at)
  session.run('ses_child', 'ses_person', folder, 'Child session - 2026-09-06T08:00:02.000Z', at, at)
  const message = db.prepare('INSERT INTO message VALUES (?, ?, ?, ?)')
  const part = db.prepare('INSERT INTO part VALUES (?, ?, ?, ?, ?)')
  message.run('msg_1', 'ses_person', at, JSON.stringify({ role: 'user' }))
  part.run('prt_1', 'msg_1', 'ses_person', at, JSON.stringify({ type: 'text', text: 'List the files' }))
  message.run('msg_2', 'ses_person', at + 1000, JSON.stringify({ role: 'assistant' }))
  part.run('prt_2', 'msg_2', 'ses_person', at + 1000, JSON.stringify({ type: 'reasoning', text: 'Run ls.' }))
  part.run(
    'prt_3',
    'msg_2',
    'ses_person',
    at + 2000,
    JSON.stringify({
      type: 'tool',
      tool: 'bash',
      callID: 'call_1',
      state: { status: 'completed', input: { command: 'ls' }, output: 'a.txt\n' },
    }),
  )
  part.run('prt_4', 'msg_2', 'ses_person', at + 3000, JSON.stringify({ type: 'text', text: 'There is one file.' }))
  message.run('msg_3', 'ses_child', at, JSON.stringify({ role: 'user' }))
  part.run('prt_5', 'msg_3', 'ses_child', at, JSON.stringify({ type: 'text', text: 'Look around' }))
  db.close()
}

/** A Grok session a person typed into, and one that BuildDog opened and nobody wrote in. */
async function grokFixture(home: string, folder: string): Promise<void> {
  const group = join(home, '.grok', 'sessions', encodeURIComponent(folder))
  const person = join(group, '01a0-person')
  const empty = join(group, '01a0-empty')
  await mkdir(person, { recursive: true })
  await mkdir(empty, { recursive: true })
  const summary = (id: string, messages: number) =>
    JSON.stringify({
      info: { id, cwd: folder },
      session_summary: messages ? 'Tidy the tests' : '',
      created_at: '2026-09-07T08:00:00Z',
      updated_at: '2026-09-07T08:05:00Z',
      num_chat_messages: messages,
    })
  await writeFile(join(person, 'summary.json'), summary('01a0-person', 2))
  await writeFile(join(empty, 'summary.json'), summary('01a0-empty', 0))
  const update = (value: Record<string, unknown>) => ({
    jsonrpc: '2.0',
    method: 'session/update',
    params: {
      sessionId: '01a0-person',
      update: value,
      _meta: { agentTimestampMs: Date.parse('2026-09-07T08:01:00Z') },
    },
  })
  await writeFile(
    join(person, 'updates.jsonl'),
    jsonl([
      update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'Tidy ' } }),
      update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text: 'the tests' } }),
      update({ sessionUpdate: 'tool_call', toolCallId: 't1', title: 'Read', kind: 'read', status: 'pending' }),
      update({ sessionUpdate: 'tool_call_update', toolCallId: 't1', status: 'completed', rawOutput: 'ok' }),
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'Tidied ' } }),
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'them.' } }),
    ]),
  )
}

test('the scan lists OpenCode and Grok sessions beside the others, each with its size', async () => {
  const { home, app, site } = await fixture()
  await opencodeFixture(home, app)
  await grokFixture(home, site)
  const scan = await harness(home).service.scan()
  assert.ok(scan.ok)
  assert.deepEqual(scan.sources, ['claude-code', 'codex', 'opencode', 'grok'])
  const sessions = scan.folders.flatMap((folder) => folder.sessions)
  const ids = sessions.map((session) => `${session.source}:${session.sessionId}`)
  assert.ok(ids.includes('opencode:ses_person'))
  assert.ok(ids.includes('grok:01a0-person'))
  assert.ok(!ids.some((id) => /ses_probe|ses_child|01a0-empty/.test(id)), 'no empty session and no spawned agent')
  const opencode = sessions.find((session) => session.sessionId === 'ses_person')!
  assert.equal(opencode.title, 'List the files', 'a placeholder title gives way to the first message')
  assert.ok(sessions.every((session) => typeof session.size === 'number' && session.size > 0))
})

test('an OpenCode session that a chat here has run is left out', async () => {
  const { home, app } = await fixture()
  await opencodeFixture(home, app)
  const scan = await harness(home, [], undefined, async () => ['ses_person']).service.scan()
  assert.ok(scan.ok)
  assert.ok(!scan.folders.some((folder) => folder.sessions.some((session) => session.source === 'opencode')))
})

test('an OpenCode or Grok session comes in with its history', async () => {
  const { home, app, site } = await fixture()
  await opencodeFixture(home, app)
  await grokFixture(home, site)
  const t = harness(home)
  const result = await t.service.importSessions({
    sessions: [
      { source: 'opencode', sessionId: 'ses_person' },
      { source: 'grok', sessionId: '01a0-person' },
    ],
  })
  assert.ok(result.ok)
  assert.deepEqual(result.failed, [])
  assert.deepEqual(
    t.created.map((request) => Object.values(request.agents ?? {})[0]?.conversation?.providerId),
    ['opencode-agent', 'grok-agent'],
  )
  assert.deepEqual(
    t.transcripts.map((input) => input.events.map((entry) => entry.type)),
    [
      [
        'user_message',
        'turn_started',
        'reasoning_delta',
        'tool_started',
        'tool_output',
        'content_delta',
        'turn_completed',
      ],
      ['user_message', 'turn_started', 'tool_started', 'tool_output', 'content_delta', 'turn_completed'],
    ],
  )
  assert.equal(t.transcripts[1]?.events[0]?.payload.text, 'Tidy the tests')
  // A reply streamed in chunks reads back as the one sentence that it was.
  const reply = t.transcripts[1]?.events.filter((entry) => entry.type === 'content_delta')
  assert.equal(reply?.map((entry) => entry.payload.text).join(''), 'Tidied them.')
})

test('an imported session is copied into BuildDog’s folder for its agent, and the chat keeps that setup', async () => {
  const { home } = await fixture()
  await grokFixture(home, join(home, 'code', 'site'))
  const t = harness(home)
  await t.service.importSessions({
    sessions: [
      { source: 'claude-code', sessionId: 'claude-1' },
      { source: 'grok', sessionId: '01a0-person' },
    ],
  })
  const builddog = join(home, '.builddog', 'agents')
  await stat(join(builddog, 'claude', 'projects', 'any', 'claude-1.jsonl'))
  await stat(join(builddog, 'grok', 'sessions', encodeURIComponent(join(home, 'code', 'site')), '01a0-person'))
  assert.deepEqual(
    t.created.map((request) => Object.values(request.agents ?? {})[0]?.agentSetup),
    ['builddog', 'builddog'],
  )
})

test('a machine that uses the global folders imports without copying', async () => {
  const { home } = await fixture()
  const t = harness(home, [], { home, env: {}, platform: process.platform, setup: 'global' })
  const result = await t.service.importSessions({ sessions: [{ source: 'claude-code', sessionId: 'claude-1' }] })
  assert.ok(result.ok)
  assert.equal(result.imported.length, 1)
  await assert.rejects(stat(join(home, '.builddog', 'agents', 'claude')))
  assert.equal(Object.values(t.created[0]?.agents ?? {})[0]?.agentSetup, 'global')
})
