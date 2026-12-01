import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { machineSchedulesOf } from '../../shared/machine-schedules'
import { knownMachineRoutes } from './known-machines'

// The machines whose schedules the agents' tools list: every SSH machine the
// person saved and every WSL distribution that has answered, whether or not
// this desktop ever kept a record of a chat there.

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function dataDir(files: Record<string, unknown>): string {
  const dir = mkdtempSync(join(tmpdir(), 'known-machines-'))
  dirs.push(dir)
  for (const [name, body] of Object.entries(files)) writeFileSync(join(dir, name), JSON.stringify(body))
  return dir
}

test("a saved SSH machine and an answered WSL distribution are known; a paired desktop's route is not one", () => {
  const dir = dataDir({
    'ssh-environments.json': { v: 1, environments: [{ id: 'box-new', label: 'dev@build-box' }] },
    'environments.json': {
      version: 1,
      routes: { 'wsl:Ubuntu': 'env-ubuntu', 'tailnet:pair-1': 'env-desk', 'ssh:box-old': 'env-old' },
      environments: {},
    },
  })
  assert.deepEqual(knownMachineRoutes(dir).sort(), ['ssh:box-new', 'wsl:Ubuntu'])
  assert.deepEqual(knownMachineRoutes(dataDir({ 'ssh-environments.json': 'torn' })), [])
})

test('a machine added after format 10, with no chat this desktop ever kept a record of, has its schedules listed', async () => {
  const asked: string[] = []
  const schedules = machineSchedulesOf({
    environmentClients: {
      clientFor: async (route) => {
        asked.push(route)
        return { ok: false, code: 'unavailable', message: 'away' }
      },
      onConnected: () => () => undefined,
    },
    machineRoutes: () => ['ssh:box-new', 'tailnet:pair-1', 'wsl:Ubuntu'],
  })!
  const listed = await schedules.list()
  assert.deepEqual(asked.sort(), ['ssh:box-new', 'wsl:Ubuntu'])
  assert.equal(listed.unreachable.length, 2)
})
