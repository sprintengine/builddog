import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test } from 'vitest'
import { removeTestFolder, testDatabaseAt } from '../../../tests/studio-database'

import { scheduledAgentsSwitchModule } from '../../main/modules/scheduled-agents-switch'
import type { ConversationLaunchRequest } from '../../main/conversation-launch-service'
import type { StudioPlatform } from '../platform/platform'
import { createStudioSchedulesDomain } from '../schedules/schedules-domain'
import { createStudioScheduledAgents, type StudioScheduledAgentsDeps } from './studio-scheduled-agents'

// The desktop starts the scheduler through the Scheduled agents switch, with
// no arguments: it runs once the store is read.

const notLaunched: StudioScheduledAgentsDeps['launch'] = async () =>
  ({ ok: false, message: 'not in this test' }) as never

const folders: string[] = []
afterEach(async () => {
  for (const folder of folders.splice(0)) await removeTestFolder(folder)
})

function scheduledAgents(launch: StudioScheduledAgentsDeps['launch'] = notLaunched) {
  const dataDir = mkdtempSync(join(tmpdir(), 'scheduled-agents-'))
  folders.push(dataDir)
  return createStudioScheduledAgents({
    platform: { paths: { dataDir: () => dataDir } } as unknown as Pick<StudioPlatform, 'paths'>,
    database: testDatabaseAt(dataDir),
    conversations: { listSessions: () => ({ ok: true, sessions: [] }) },
    launch,
    createConversationHost: () => ({ resolveKey: () => null, command: async () => ({ ok: false }) }) as never,
    workspaceRecords: () => [],
    gitHost: () => null as never,
  })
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
  for (let i = 0; i < 10 && !agents.running(); i++) await new Promise((resolve) => setTimeout(resolve, 5))
  assert.equal(agents.running(), true)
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
