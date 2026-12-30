import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test, vi } from 'vitest'
import { removeTestFolder, testDatabaseAt } from '../../../tests/studio-database'

import { scheduledAgentsSwitchModule } from '../../main/modules/scheduled-agents-switch'
import type { ConversationLaunchRequest } from '../../main/conversation-launch-service'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import type { StudioPlatform } from '../platform/platform'
import { createStudioSchedulesDomain } from '../schedules/schedules-domain'
import { createStudioSchedulesHandlers } from '../rpc/studio-schedules'
import { createStudioScheduledAgents, type StudioScheduledAgentsDeps } from './studio-scheduled-agents'

// The desktop starts the scheduler through the Scheduled agents switch, with
// no arguments: it runs once the store is read.

const notLaunched: StudioScheduledAgentsDeps['launch'] = async () =>
  ({ ok: false, message: 'not in this test' }) as never

const folders: string[] = []
afterEach(async () => {
  for (const folder of folders.splice(0)) await removeTestFolder(folder)
})

const dataDirs = new WeakMap<object, string>()
const agentsDataDir = (agents: object) => dataDirs.get(agents)!

function scheduledAgents(launch: StudioScheduledAgentsDeps['launch'] = notLaunched, kept?: string) {
  const dataDir = kept ?? mkdtempSync(join(tmpdir(), 'scheduled-agents-'))
  if (!kept) folders.push(dataDir)
  const agents = createStudioScheduledAgents({
    platform: { paths: { dataDir: () => dataDir } } as unknown as Pick<StudioPlatform, 'paths'>,
    database: testDatabaseAt(dataDir),
    conversations: { listSessions: () => ({ ok: true, sessions: [] }) },
    launch,
    createConversationHost: () => ({ resolveKey: () => null, command: async () => ({ ok: false }) }) as never,
    workspaceRecords: () => [],
    gitHost: () => null as never,
  })
  dataDirs.set(agents, dataDir)
  return agents
}

/** Start it as the desktop's module kernel does: the switch's sidecar, with no arguments. */
async function startBySwitch(agents: ReturnType<typeof scheduledAgents>): Promise<void> {
  let sidecar: { start: () => Promise<void> | void } | null = null
  scheduledAgentsSwitchModule(agents, () => undefined).registerMain!({
    provideService: () => undefined,
    registerSidecar: (_spec: unknown, handlers: { start: () => Promise<void> | void }) => {
      sidecar = handlers
    },
  } as never)
  assert.ok(sidecar, 'the switch registers the scheduler')
  void (sidecar as { start: () => Promise<void> | void }).start()
  // The store is read and the runs a stop cut off settled first.
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setTimeout(resolve, 5))
}

test('the switch starts the scheduler once the store is read', async () => {
  const agents = scheduledAgents()
  await startBySwitch(agents)
  await vi.waitFor(() => assert.equal(agents.running(), true))
  await agents.stop()
})

// A WSL distribution's own server, with no extensions, turns its scheduler on
// at start. The desktop's New chat makes a schedule there by the folder as the
// distribution spells it, because only an owner names a folder, and the
// desktop is its owner. The run starts a chat on that server, in that folder,
// on that machine itself: no other machine is named.
test('a schedule made on a server by its folder runs there, in that folder', async () => {
  const launched: ConversationLaunchRequest[] = []
  const agents = scheduledAgents(async (request) => {
    launched.push(request)
    return {
      ok: true,
      workspaceId: 'ws-run',
      agentId: 'agent-run',
      name: 'Triage',
      cli: 'claude-code',
      providerId: 'claude-code',
      modelId: 'default',
      sessionId: 'session-run',
    }
  })
  const schedules = createStudioSchedulesDomain({
    service: agents.service,
    findWorkspace: () => null,
    defaultCli: () => null,
  })
  await agents.start()
  const made = await schedules.create(
    {
      workspaceRoot: '/home/dev/repo',
      prompt: 'Triage the new issues.',
      cron: '0 9 * * *',
      timezone: 'UTC',
      once: Date.now() + 100,
      cli: 'claude-code',
    },
    'bypass',
  )
  assert.ok(made.ok, 'the server keeps it')
  assert.equal(made.value.folderPath, '/home/dev/repo')
  assert.equal(made.value.hostId, null, 'on this server’s own machine')
  for (let i = 0; i < 100 && launched.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(launched.length, 1, 'its scheduler runs it at its time')
  assert.deepEqual(launched[0]!.newChatIn, { folderPath: '/home/dev/repo', hostId: null, worktree: null })
  assert.equal(launched[0]!.cli, 'claude-code')
  assert.equal(launched[0]!.prompt, 'Triage the new issues.')
  await agents.stop()
})

// A schedule's pictures and files are sent up to the server that owns it
// (`uploads.*`) and kept in its data folder. Each run's first message carries
// the picture as an image and the file by the path of the kept copy, and
// deleting the schedule deletes them.
test('a schedule keeps the pictures and files sent up with it, and each run carries them', async () => {
  const launched: ConversationLaunchRequest[] = []
  const agents = scheduledAgents(async (request) => {
    launched.push(request)
    return {
      ok: true,
      workspaceId: 'ws-run',
      agentId: 'agent-run',
      name: 'Review',
      cli: 'claude-code',
      providerId: 'claude-code',
      modelId: 'default',
      sessionId: 'session-run',
    }
  })
  const domain = createStudioSchedulesDomain({
    service: agents.service,
    findWorkspace: () => null,
    defaultCli: () => null,
  })
  // The router's part: uploads spent under the command id, then settled.
  const settled: Array<{ commandId: string; kept: boolean }> = []
  const handlers = createStudioSchedulesHandlers({
    schedules: domain,
    kept: (_method, _asking, _commandId, work) => work(),
    mayName: async () => true,
    uploads: {
      spend: (_asking, uploadIds) => ({
        ok: true,
        files: uploadIds.map((id) =>
          id === 'up-picture'
            ? { kind: 'picture' as const, name: 'screen.png', mediaType: 'image/png', bytes: Buffer.from('png') }
            : { kind: 'file' as const, name: 'spec.md', mediaType: 'text/markdown', bytes: Buffer.from('# Spec') },
        ),
      }),
      settle: (_asking, commandId, kept) => settled.push({ commandId, kept }),
      discard: () => undefined,
    },
  })
  await agents.start()
  const asking = { grant: { ceiling: 'bypass', clientId: 'window' }, context: {} } as never
  const made = (await handlers['schedules.create'](
    {
      commandId: 'make-1',
      workspaceRoot: '/home/dev/repo',
      prompt: 'Check the page against the spec.',
      cron: '0 9 * * *',
      timezone: 'UTC',
      once: Date.now() + 100,
      cli: 'claude-code',
      attachments: [{ uploadId: 'up-picture' }, { uploadId: 'up-file' }],
    },
    asking,
  )) as { ok: true; result: { schedule: { id: string; attachments?: Array<{ name: string; kind: string }> } } }
  assert.ok(made.ok)
  assert.deepEqual(
    made.result.schedule.attachments?.map(({ name, kind }) => ({ name, kind })),
    [
      { name: 'screen.png', kind: 'picture' },
      { name: 'spec.md', kind: 'file' },
    ],
  )
  assert.deepEqual(settled, [{ commandId: 'make-1', kept: true }])

  for (let i = 0; i < 100 && launched.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 10))
  assert.equal(launched.length, 1, 'its scheduler runs it at its time')
  assert.equal(launched[0]!.prompt, 'Check the page against the spec.', 'no path is typed into the words')
  assert.deepEqual(
    launched[0]!.attachments?.map(({ name, dataBase64 }) => ({ name, dataBase64 })),
    [{ name: 'screen.png', dataBase64: Buffer.from('png').toString('base64') }],
  )
  const [filePath] = launched[0]!.files ?? []
  assert.ok(filePath && existsSync(filePath))
  assert.equal(readFileSync(filePath, 'utf8'), '# Spec')
  await agents.stop()
})

test('deleting a schedule on a server deletes the pictures and files it kept', async () => {
  const agents = scheduledAgents()
  const domain = createStudioSchedulesDomain({
    service: agents.service,
    findWorkspace: () => null,
    defaultCli: () => null,
  })
  const made = await domain.create(
    { workspaceRoot: '/home/dev/repo', prompt: 'Review it.', cron: '0 9 * * *', timezone: 'UTC', cli: 'claude-code' },
    'bypass',
    [{ kind: 'file', name: 'spec.md', mediaType: 'text/markdown', bytes: Buffer.from('# Spec') }],
  )
  assert.ok(made.ok)
  const folder = join(agentsDataDir(agents), 'scheduled-agents', made.value.id)
  assert.ok(existsSync(folder))
  assert.ok((await domain.remove(made.value.id)).ok)
  assert.equal(existsSync(folder), false)
})

/** The machine's policy lets nothing run at a set time, or says nothing about it. */
const schedulesOff = (off: boolean) =>
  setMachinePolicyForTests(
    off
      ? {
          state: 'managed',
          policy: { version: 1, organization: 'Acme', limits: { schedules: { enabled: false } } },
          source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
          fingerprint: '0123456789abcdef',
        }
      : { state: 'unmanaged' },
  )
afterEach(() => schedulesOff(false))

// The three starts are three runs of BuildDog on one data folder: before the
// policy, under it, and after it was lifted.
test('under a policy that lets nothing run at a set time, schedules are kept, and none of them runs late after', async () => {
  const launched: ConversationLaunchRequest[] = []
  const launch: StudioScheduledAgentsDeps['launch'] = async (request) => {
    launched.push(request)
    return { ok: false, message: 'not in this test' } as never
  }
  const draft = { folderPath: '/home/dev/repo', hostId: null, prompt: 'Triage.', cli: 'claude-code' }
  const daily = { cron: '0 9 * * *', timezone: 'UTC' }
  const before = scheduledAgents(launch)
  await before.service.loaded()
  const make = async (schedule: Record<string, unknown>) => {
    const made = await before.service.create({ ...draft, schedule })
    assert.ok(made.ok, JSON.stringify(made))
    return made.agent.id
  }
  const soon = [await make({ ...daily, once: Date.now() + 300 }), await make({ ...daily, once: Date.now() + 300 })]
  const later = await make({ ...daily, once: Date.now() + 60 * 60_000 })
  const repeating = await make(daily)

  schedulesOff(true)
  const reason = 'On this machine, Acme doesn’t let agents start work at a set time'
  const held = scheduledAgents(launch, agentsDataDir(before))
  await held.start()
  assert.equal(held.running(), false)
  assert.deepEqual(held.upcoming(), [])
  assert.deepEqual(
    held.service.list().map(({ waiting, nextRunAt }) => [waiting, nextRunAt]),
    [1, 2, 3, 4].map(() => [reason, null]),
  )
  const refused = { ok: false, message: `${reason}.` }
  assert.deepEqual(await held.service.runNow(repeating), refused)
  assert.deepEqual(await held.service.create({ ...draft, schedule: daily }), refused)
  assert.deepEqual(await held.service.update(repeating, { ...draft, schedule: daily }), refused)
  assert.equal((await held.service.pause(repeating)).ok, true)
  assert.deepEqual(await held.service.resume(repeating), refused)
  await new Promise((resolve) => setTimeout(resolve, 400))
  await held.stop()
  assert.equal(launched.length, 0)

  schedulesOff(false)
  const after = scheduledAgents(launch, agentsDataDir(before))
  await after.start()
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.equal(launched.length, 0, 'the two that came due meanwhile do not run late')
  for (const id of soon) {
    const agent = after.service.get(id)!
    assert.ok(agent.lastRun && !agent.lastRun.ok)
    assert.match(agent.lastRun.message, /^Its time passed/u)
    assert.equal(agent.nextRunAt, null)
  }
  assert.equal(typeof after.service.get(later)!.nextRunAt, 'number')
  assert.equal((await after.service.resume(repeating)).ok, true)
  assert.equal((await after.service.runNow(soon[0]!)).ok, true, 'the person may still run one')
  assert.equal(launched.length, 1)
  await after.stop()
})
