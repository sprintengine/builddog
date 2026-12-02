import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test } from 'vitest'
import { testDatabaseAt } from '../../../tests/studio-database'

import { scheduledAgentsSwitchModule } from '../../main/modules/scheduled-agents-switch'
import type { StudioPlatform } from '../platform/platform'
import { createStudioScheduledAgents } from './studio-scheduled-agents'

// The desktop starts the scheduler through the Scheduled agents switch, with
// no arguments: it runs once the store is read.

const folders: string[] = []
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true })
})

function scheduledAgents() {
  const dataDir = mkdtempSync(join(tmpdir(), 'scheduled-agents-'))
  folders.push(dataDir)
  return createStudioScheduledAgents({
    platform: { paths: { dataDir: () => dataDir } } as unknown as Pick<StudioPlatform, 'paths'>,
    database: testDatabaseAt(dataDir),
    conversations: { listSessions: () => ({ ok: true, sessions: [] }) },
    launch: async () => ({ ok: false, message: 'not in this test' }) as never,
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
