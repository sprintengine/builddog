import assert from 'node:assert/strict'
import { access, mkdtemp, readFile, rm, utimes } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, beforeEach, test } from 'vitest'

import { schedulesAt } from '../../../tests/studio-database'
import type { ConversationLaunchRequest } from '../conversation-launch-service'
import type { ScheduledAgent, ScheduledAgentDraft } from '../../shared/scheduled-agents'
import { createScheduledAttachments, keptFileName, SCHEDULED_AGENTS_DIRNAME } from './attachments'
import { runScheduledAgent } from './runner'
import { schedulerWithRunRecords } from './scheduled-runs.test-helper'
import { createScheduledAgentsService } from './service'
import { createScheduledAgentsStore } from './store'

// Wednesday 30 September 2026, 12:10 UTC.
const NOW = Date.UTC(2026, 8, 30, 12, 10)
const WEEK = 7 * 24 * 60 * 60 * 1000

let dataDir = ''
beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'scheduled-attachments-'))
})
afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

const exists = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  )

function draft(overrides: Partial<ScheduledAgentDraft> = {}): ScheduledAgentDraft {
  return {
    prompt: 'Compare the screenshot with the spec and file what differs.',
    schedule: { cron: '0 13 * * *', timezone: 'UTC' },
    folderPath: '/Users/dev/acme',
    hostId: null,
    cli: 'claude-code',
    cliModel: null,
    permissionPreset: null,
    skills: [],
    mcpServers: [],
    worktree: null,
    ...overrides,
  }
}

const picture = { kind: 'picture' as const, name: 'screen.png', mediaType: 'image/png', bytes: Buffer.from('png') }
const spec = { kind: 'file' as const, name: 'spec.md', mediaType: 'text/markdown', bytes: Buffer.from('# Spec') }

async function setUp(now = () => NOW) {
  let id = 0
  const store = createScheduledAgentsStore({
    storage: schedulesAt(join(dataDir, 'schedules.json')),
    now,
    newId: () => `sa-${++id}`,
  })
  await store.load()
  const scheduler = schedulerWithRunRecords({
    list: () => store.list(),
    run: async () => ({ at: NOW, ok: true, workspaceId: 'w' }),
    recordRun: (entry, run) => store.recordRun(entry, run),
    now,
    setTimer: () => null,
    clearTimer: () => undefined,
  })
  const attachments = createScheduledAttachments({ dataDir, now })
  const service = createScheduledAgentsService({ store, scheduler, now, attachments })
  return { store, service, attachments }
}

test('a schedule keeps its picture and its file in its own folder, and its record names them', async () => {
  const { service, attachments } = await setUp()
  const made = await service.create(draft(), { files: [picture, spec] })
  assert.ok(made.ok, made.ok ? '' : made.message)
  const kept = made.agent.attachments ?? []
  assert.deepEqual(
    kept.map(({ name, kind, mediaType, byteLength }) => ({ name, kind, mediaType, byteLength })),
    [
      { name: 'screen.png', kind: 'picture', mediaType: 'image/png', byteLength: 3 },
      { name: 'spec.md', kind: 'file', mediaType: 'text/markdown', byteLength: 6 },
    ],
  )
  assert.equal(made.agent.prompt, draft().prompt, 'nothing is typed into the prompt')
  for (const file of kept) {
    const path: string = attachments.pathOf(made.agent.id, file) ?? ''
    assert.ok(path.startsWith(join(dataDir, SCHEDULED_AGENTS_DIRNAME, made.agent.id, 'attachments')), path)
    assert.ok(await exists(path), path)
  }

  // Read back by a store that starts afresh, as after a restart.
  const reread = createScheduledAgentsStore({ storage: schedulesAt(join(dataDir, 'schedules.json')) })
  await reread.load()
  assert.deepEqual(reread.get(made.agent.id)?.attachments, kept)
})

test('an edit keeps what it names, adds what it sends, and deletes the rest; one that names none keeps them all', async () => {
  const { service, attachments } = await setUp()
  const made = await service.create(draft(), { files: [picture, spec] })
  assert.ok(made.ok)
  const [shot, notes] = made.agent.attachments!
  const notesPath = attachments.pathOf(made.agent.id, notes!)!

  const untouched = await service.update(made.agent.id, draft({ prompt: 'Only the words change.' }))
  assert.ok(untouched.ok)
  assert.deepEqual(untouched.agent.attachments, made.agent.attachments)

  const extra = { kind: 'file' as const, name: 'notes.txt', mediaType: 'text/plain', bytes: Buffer.from('notes') }
  const edited = await service.update(made.agent.id, draft(), { files: { keep: [shot!.id], add: [extra] } })
  assert.ok(edited.ok)
  assert.deepEqual(
    edited.agent.attachments?.map((file) => file.name),
    ['screen.png', 'notes.txt'],
  )
  assert.equal(await exists(notesPath), false, 'the dropped file is deleted')
  assert.ok(await exists(attachments.pathOf(made.agent.id, edited.agent.attachments![1]!)!))

  const cleared = await service.update(made.agent.id, draft(), { files: { keep: [], add: [] } })
  assert.ok(cleared.ok)
  assert.equal(cleared.agent.attachments, undefined, 'a record with none says none')
})

test('deleting a schedule deletes what it keeps', async () => {
  const { service } = await setUp()
  const made = await service.create(draft(), { files: [picture] })
  assert.ok(made.ok)
  const folder = join(dataDir, SCHEDULED_AGENTS_DIRNAME, made.agent.id)
  assert.ok(await exists(folder))
  assert.deepEqual(await service.remove(made.agent.id), { ok: true })
  assert.equal(await exists(folder), false)
})

test('a run sends the picture as an image and the file by the path of its kept copy', async () => {
  const { service, attachments } = await setUp()
  const made = await service.create(draft(), { files: [picture, spec] })
  assert.ok(made.ok)
  const requests: ConversationLaunchRequest[] = []
  const run = await runScheduledAgent(made.agent as ScheduledAgent, 'scheduled-run:test', {
    launchConversation: async (request) => {
      requests.push(request)
      return {
        ok: true,
        workspaceId: 'w',
        agentId: 'a',
        name: 'n',
        cli: 'claude-code',
        providerId: 'p',
        modelId: 'm',
        sessionId: 's',
      }
    },
    getRepoRoot: async () => null,
    createWorktree: async () => ({ ok: false, message: 'unused' }),
    readAttachments: (agent) => attachments.forRun(agent.id, agent.attachments ?? []),
    now: () => NOW,
  })
  assert.equal(run.ok, true)
  const [request] = requests
  assert.equal(request?.prompt, draft().prompt)
  assert.deepEqual(
    request?.attachments?.map(({ name, mediaType, dataBase64 }) => ({ name, mediaType, dataBase64 })),
    [{ name: 'screen.png', mediaType: 'image/png', dataBase64: Buffer.from('png').toString('base64') }],
  )
  assert.equal(request?.files?.length, 1)
  assert.equal(await readFile(request!.files![0]!, 'utf8'), '# Spec')
})

test('a run whose kept file has gone does not start, and says which one', async () => {
  const { service, attachments } = await setUp()
  const made = await service.create(draft(), { files: [spec] })
  assert.ok(made.ok)
  await rm(attachments.pathOf(made.agent.id, made.agent.attachments![0]!)!)
  let launched = false
  const run = await runScheduledAgent(made.agent as ScheduledAgent, 'scheduled-run:test', {
    launchConversation: async () => {
      launched = true
      return { ok: false, code: 'x', message: 'unused' }
    },
    getRepoRoot: async () => null,
    createWorktree: async () => ({ ok: false, message: 'unused' }),
    readAttachments: (agent) => attachments.forRun(agent.id, agent.attachments ?? []),
    now: () => NOW,
  })
  assert.equal(launched, false)
  assert.equal(run.ok, false)
  assert.match(run.ok ? '' : run.message, /spec\.md/)
})

test('a folder no schedule names goes once nothing has used it for a week', async () => {
  let clock = NOW
  const attachments = createScheduledAttachments({ dataDir, now: () => clock })
  const file = { id: 'f-1', name: 'spec.md', kind: 'file' as const, mediaType: 'text/plain', byteLength: 1 }
  await attachments.write('sa-old', [{ ...file, bytes: Buffer.from('x') }])
  await attachments.write('sa-kept', [{ ...file, bytes: Buffer.from('x') }])
  const old = join(dataDir, SCHEDULED_AGENTS_DIRNAME, 'sa-old')
  const stale = new Date(NOW - WEEK - 1)
  await utimes(old, stale, stale)
  await attachments.prune(new Set(['sa-kept']))
  assert.equal(await exists(old), false)
  assert.ok(await exists(join(dataDir, SCHEDULED_AGENTS_DIRNAME, 'sa-kept')))
  clock = NOW + 2 * WEEK
  await attachments.prune(new Set(['sa-kept']))
  assert.ok(await exists(join(dataDir, SCHEDULED_AGENTS_DIRNAME, 'sa-kept')), 'a schedule that names it keeps it')
})

test('a kept file is named as it was attached, and never outside its own folder', () => {
  assert.equal(keptFileName('spec.md'), 'spec.md')
  assert.equal(keptFileName('../../etc/passwd'), 'passwd')
  assert.equal(keptFileName('C:\\Users\\dev\\report.pdf'), 'report.pdf')
  assert.equal(keptFileName('..'), 'file')
  assert.equal(keptFileName('.env'), 'env')
  const attachments = createScheduledAttachments({ dataDir })
  assert.equal(attachments.pathOf('../escape', { id: 'f-1', name: 'a' }), null)
  assert.equal(attachments.pathOf('sa-1', { id: '../f', name: 'a' }), null)
})
