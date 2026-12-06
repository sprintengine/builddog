import assert from 'node:assert/strict'
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  lstatSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import type { AgentSyncState } from '../../../packages/studio-protocol/src/agent-sync'
import {
  createAgentSyncService,
  pairingMayReadInstructions,
  type AgentSyncPeerClient,
  type AgentSyncPeers,
  type AgentSyncService,
} from './agent-sync-service'
import { AGENT_SYNC_STATE_FILE } from './sync-store'
import { checksumOf } from './sync-versions'

// Two machines, each with a home folder and a data folder of its own under a
// temporary folder, paired with each other through stand-ins for the mesh
// that call the other machine's service as its BuildDog would. Nothing here
// touches the real home folder or this machine's own instructions files.

const CLAUDE = 'instructions:claude-code'

type Machine = {
  name: string
  home: string
  dataDir: string
  service: AgentSyncService
  /** What this machine's pairing to each other machine was granted there, by that machine's name. */
  scopes: Map<string, string[]>
  /** The other machines' BuildDogs say `agent-sync`. */
  peersServeSync: Map<string, boolean>
  asked: string[]
  claudeFile: string
}

function machines(...names: string[]): Record<string, Machine> {
  const root = mkdtempSync(join(tmpdir(), 'agent-sync-'))
  const all: Record<string, Machine> = {}
  let clock = 1_000
  for (const name of names) {
    const home = join(root, name, 'home')
    const dataDir = join(root, name, 'data')
    mkdirSync(home, { recursive: true })
    const machine: Machine = {
      name,
      home,
      dataDir,
      scopes: new Map(),
      peersServeSync: new Map(),
      asked: [],
      claudeFile: join(home, '.claude', 'CLAUDE.md'),
      service: null as unknown as AgentSyncService,
    }
    const peers: AgentSyncPeers = {
      list: () =>
        names
          .filter((other) => other !== name)
          .map((other) => ({
            id: `to-${other}`,
            machineName: other,
            scopes: machine.scopes.get(other) ?? ['workspace:read'],
          })),
      ask: async (connectionId, work) => {
        const other = all[connectionId.slice('to-'.length)]!
        machine.asked.push(other.name)
        const client = {
          supports: () => machine.peersServeSync.get(other.name) ?? true,
          request: async (method: string, params: { item?: string }) => {
            if (method === 'agentSync.versions') return other.service.versions()
            if (method === 'agentSync.read') {
              const read = await other.service.read(params.item!)
              if (!read.ok) throw new Error(read.message)
              return read.value
            }
            throw new Error(`unexpected ${method}`)
          },
        } as unknown as AgentSyncPeerClient
        return work(client)
      },
    }
    machine.service = createAgentSyncService({
      dataDir: () => dataDir,
      pathContext: () => ({ home, env: {}, platform: process.platform }),
      machineName: () => name,
      peers: () => peers,
      now: () => (clock += 1),
    })
    all[name] = machine
  }
  return all
}

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

function claudeOf(state: AgentSyncState) {
  const item = state.items.find((entry) => entry.item === CLAUDE)
  assert.ok(item)
  return item
}

async function turnOn(machine: Machine, autoApply = false): Promise<void> {
  const answer = await machine.service.setSettings({ enabled: true, autoApply })
  assert.equal(answer.ok, true)
}

test('sync is off until a person turns it on, and a machine that is off offers nothing and asks nothing', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, '# from a\n')
  const state = await a!.service.state()
  assert.equal(state.enabled, false)
  assert.equal(state.autoApply, false)
  assert.equal(claudeOf(state).version, null)

  assert.deepEqual(await a!.service.versions(), { enabled: false, items: [] })
  const read = await a!.service.read(CLAUDE)
  assert.equal(read.ok, false)

  // B is on, A is off: B hears nothing from A.
  await turnOn(b!)
  await b!.service.checkPeers()
  assert.deepEqual(claudeOf(await b!.service.state()).incoming, [])
  // A is off: it does not ask at all.
  await a!.service.checkPeers()
  assert.deepEqual(a!.asked, [])
  // Nothing was written for A until it was turned on.
  assert.throws(() => statSync(join(a!.dataDir, AGENT_SYNC_STATE_FILE)))
})

test('the state is kept in the data folder it is given, and read back by a new service', async () => {
  const { a } = machines('a')
  write(a!.claudeFile, 'one\n')
  await turnOn(a!)
  const record = JSON.parse(readFileSync(join(a!.dataDir, AGENT_SYNC_STATE_FILE), 'utf8'))
  assert.equal(record.enabled, true)
  assert.equal(record.versions[CLAUDE].checksum, checksumOf('one\n'))
  const again = createAgentSyncService({
    dataDir: () => a!.dataDir,
    pathContext: () => ({ home: a!.home, env: {}, platform: process.platform }),
  })
  assert.equal(claudeOf(await again.state()).version?.checksum, checksumOf('one\n'))
})

test('a hand edit is found by its checksum and becomes a new version whose parent is the last one', async () => {
  const { a } = machines('a')
  write(a!.claudeFile, 'one\n')
  await turnOn(a!)
  const first = claudeOf(await a!.service.state()).version
  assert.ok(first)
  assert.equal(first.parent, null)
  assert.equal(first.machine, 'a')

  write(a!.claudeFile, 'one, edited by hand\n')
  // Nothing watches the file: the version moves only when the file is read again.
  assert.equal(claudeOf(await a!.service.state()).version?.checksum, first.checksum)
  a!.service.beforeAgentLaunch()
  await a!.service.snapshot()
  const second = claudeOf(await a!.service.state()).version
  assert.equal(second?.checksum, checksumOf('one, edited by hand\n'))
  assert.equal(second?.parent, first.checksum)

  // The same text again is the same version.
  await a!.service.snapshot()
  assert.deepEqual(claudeOf(await a!.service.state()).version, second)
})

test('a newer version on a paired machine is an update, applied only when the person syncs it', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'shared\n')
  write(b!.claudeFile, 'shared\n')
  await turnOn(a!)
  await turnOn(b!)
  write(a!.claudeFile, 'shared, then changed on a\n')
  await a!.service.snapshot()

  await b!.service.checkPeers()
  const incoming = claudeOf(await b!.service.state()).incoming
  assert.equal(incoming.length, 1)
  assert.equal(incoming[0]!.machineName, 'a')
  assert.equal(incoming[0]!.conflict, false)
  // Auto-apply is off: nothing was written.
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'shared\n')

  const compared = await b!.service.compare({
    item: CLAUDE,
    connectionId: incoming[0]!.connectionId,
    checksum: incoming[0]!.version.checksum,
  })
  assert.ok(compared.ok)
  assert.equal(compared.value.local?.text, 'shared\n')
  assert.equal(compared.value.incoming.text, 'shared, then changed on a\n')
  assert.equal(compared.value.fileName, 'CLAUDE.md')

  const applied = await b!.service.apply({
    item: CLAUDE,
    connectionId: incoming[0]!.connectionId,
    checksum: incoming[0]!.version.checksum,
    keep: 'incoming',
    localChecksum: compared.value.local!.version.checksum,
  })
  assert.ok(applied.ok)
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'shared, then changed on a\n')
  assert.deepEqual(claudeOf(applied.value).incoming, [])
  assert.equal(claudeOf(applied.value).version?.checksum, claudeOf(await a!.service.state()).version?.checksum)

  // A now sees B as equal: nothing to take back.
  await a!.service.checkPeers()
  assert.deepEqual(claudeOf(await a!.service.state()).incoming, [])
})

test('an older version on a paired machine is not an update', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'shared\n')
  write(b!.claudeFile, 'shared\n')
  await turnOn(a!)
  await turnOn(b!)
  write(b!.claudeFile, 'b moved on\n')
  await b!.service.snapshot()
  await b!.service.checkPeers()
  assert.deepEqual(claudeOf(await b!.service.state()).incoming, [])
})

test('a machine that has no file takes the other machine’s as an update, and the file is made', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'only on a\n')
  await turnOn(a!)
  await turnOn(b!, true)
  await b!.service.checkPeers()
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'only on a\n')
})

test('with auto-apply on, a plain update is written without asking', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'shared\n')
  write(b!.claudeFile, 'shared\n')
  await turnOn(a!)
  await turnOn(b!, true)
  write(a!.claudeFile, 'shared, then a\n')
  await a!.service.snapshot()
  await b!.service.checkPeers()
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'shared, then a\n')
  assert.deepEqual(claudeOf(await b!.service.state()).incoming, [])
})

test('a conflict is never applied by itself, and settling it makes an update the other machine takes', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'shared\n')
  write(b!.claudeFile, 'shared\n')
  await turnOn(a!, true)
  await turnOn(b!, true)
  write(a!.claudeFile, 'changed on a\n')
  write(b!.claudeFile, 'changed on b\n')
  await a!.service.snapshot()
  await b!.service.snapshot()

  await b!.service.checkPeers()
  const offer = claudeOf(await b!.service.state()).incoming[0]
  assert.ok(offer)
  assert.equal(offer.conflict, true)
  // Auto-apply is on, and still nothing was written.
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'changed on b\n')

  // The person keeps B's own text: a new version, whose parent is A's.
  const kept = await b!.service.apply({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
    keep: 'local',
  })
  assert.ok(kept.ok)
  assert.equal(claudeOf(kept.value).version?.parent, checksumOf('changed on a\n'))
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'changed on b\n')

  // A receives it as a normal update, which its auto-apply takes.
  await a!.service.checkPeers()
  assert.equal(readFileSync(a!.claudeFile, 'utf8'), 'changed on b\n')
  assert.deepEqual(claudeOf(await a!.service.state()).incoming, [])
})

test('taking the other side of a conflict writes it, and neither machine has anything left to take', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'from a\n')
  write(b!.claudeFile, 'from b\n')
  await turnOn(a!)
  await turnOn(b!)
  await b!.service.checkPeers()
  const offer = claudeOf(await b!.service.state()).incoming[0]!
  assert.equal(offer.conflict, true)
  const taken = await b!.service.apply({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
    keep: 'incoming',
  })
  assert.ok(taken.ok)
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'from a\n')
  await a!.service.checkPeers()
  assert.deepEqual(claudeOf(await a!.service.state()).incoming, [])
})

test('a file changed after the person looked at it is not overwritten', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'shared\n')
  write(b!.claudeFile, 'shared\n')
  await turnOn(a!)
  await turnOn(b!)
  write(a!.claudeFile, 'a\n')
  await a!.service.snapshot()
  await b!.service.checkPeers()
  const offer = claudeOf(await b!.service.state()).incoming[0]!
  const seen = claudeOf(await b!.service.state()).version!.checksum
  write(b!.claudeFile, 'b edited meanwhile\n')
  const refused = await b!.service.apply({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
    keep: 'incoming',
    localChecksum: seen,
  })
  assert.equal(refused.ok, false)
  assert.equal(!refused.ok && refused.code, 'conflict')
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'b edited meanwhile\n')
})

test('a machine is asked only when its pairing may read its workspaces', async () => {
  assert.equal(pairingMayReadInstructions(['workspace:read']), true)
  assert.equal(pairingMayReadInstructions(['workspace:operate']), true)
  assert.equal(pairingMayReadInstructions(['conversation:operate', 'backlog:read']), false)
  assert.equal(pairingMayReadInstructions([]), false)

  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'only on a\n')
  b!.scopes.set('a', ['conversation:read'])
  await turnOn(a!)
  await turnOn(b!, true)
  await b!.service.checkPeers()
  assert.deepEqual(b!.asked, [])
  assert.throws(() => statSync(b!.claudeFile))
})

test('a paired machine on a BuildDog from before sync is skipped without a word', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'only on a\n')
  b!.peersServeSync.set('a', false)
  await turnOn(a!)
  await turnOn(b!, true)
  await b!.service.checkPeers()
  assert.ok(b!.asked.includes('a'))
  assert.deepEqual(claudeOf(await b!.service.state()).incoming, [])
  assert.throws(() => statSync(b!.claudeFile))
})

test('applying writes a new file and renames it into place, through a link to the real file', async () => {
  const { a, b } = machines('a', 'b')
  // B keeps its CLAUDE.md in a dotfiles folder and links to it.
  const real = join(b!.home, 'dotfiles', 'CLAUDE.md')
  write(real, 'shared\n')
  mkdirSync(join(b!.home, '.claude'), { recursive: true })
  symlinkSync(real, b!.claudeFile)
  write(a!.claudeFile, 'shared\n')
  await turnOn(a!)
  await turnOn(b!)
  write(a!.claudeFile, 'shared, then a\n')
  await a!.service.snapshot()
  await b!.service.checkPeers()
  const offer = claudeOf(await b!.service.state()).incoming[0]!
  const before = statSync(real).ino

  const applied = await b!.service.apply({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
    keep: 'incoming',
  })
  assert.ok(applied.ok)
  // The link is still a link, and the file it points at has the new text.
  assert.equal(lstatSync(b!.claudeFile).isSymbolicLink(), true)
  assert.equal(readFileSync(real, 'utf8'), 'shared, then a\n')
  // A new file took the old one's name, rather than the old one being written over.
  assert.notEqual(statSync(real).ino, before)
  // Nothing was left beside it.
  assert.deepEqual(readdirSync(join(b!.home, 'dotfiles')), ['CLAUDE.md'])
})

test('a runtime pointed at another file in Settings syncs that file', async () => {
  const { a } = machines('a')
  const custom = join(a!.home, 'notes', 'claude.md')
  write(custom, 'custom\n')
  await turnOn(a!)
  const answer = await a!.service.setSettings({ paths: { 'claude-code': custom } })
  assert.ok(answer.ok)
  const item = claudeOf(answer.value)
  assert.equal(item.path, custom)
  assert.equal(item.customPath, custom)
  assert.equal(item.defaultPath, a!.claudeFile)
  assert.equal(item.version?.checksum, checksumOf('custom\n'))

  const refused = await a!.service.setSettings({ paths: { 'claude-code': 'relative/claude.md' } })
  assert.equal(refused.ok, false)
  const back = await a!.service.setSettings({ paths: { 'claude-code': null } })
  assert.ok(back.ok)
  assert.equal(claudeOf(back.value).path, a!.claudeFile)
})
