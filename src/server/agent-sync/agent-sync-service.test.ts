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
  existsSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { AGENT_SYNC_MAX_BYTES, type AgentSyncState } from '../../../packages/studio-protocol/src/agent-sync'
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
const OPENCODE = 'instructions:opencode'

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
  /** Runs on this machine while another machine reads a file from it, before the answer goes back. */
  whileRead?: () => void
  /** Changes what this machine answers a read with, as a misbehaving machine might. */
  readReply?: (side: { text: string; version: unknown }) => unknown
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
      claudeFile: join(home, '.builddog', 'agents', 'claude', 'CLAUDE.md'),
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
              // The read happens on that machine while this one waits for it.
              machine.whileRead?.()
              return other.readReply ? other.readReply(read.value) : read.value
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

function itemOf(state: AgentSyncState, name: string) {
  const item = state.items.find((entry) => entry.item === name)
  assert.ok(item)
  return item
}

function claudeOf(state: AgentSyncState) {
  return itemOf(state, CLAUDE)
}

/** The one offer a machine has for an item now. */
async function offerOn(machine: Machine, name = CLAUDE) {
  const offer = itemOf(await machine.service.state(), name).incoming[0]
  assert.ok(offer, `${machine.name} has an offer for ${name}`)
  return offer
}

/** Take an offer as the diff window does: having shown this machine's file as it is. */
/** Open an offer as the diff window does; the answer settles it as the window's buttons do. */
async function openAsPerson(machine: Machine, name = CLAUDE) {
  const offer = await offerOn(machine, name)
  const compared = await machine.service.compare({
    item: name,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
  })
  assert.ok(compared.ok, !compared.ok ? compared.message : '')
  return (keep: 'incoming' | 'local') =>
    machine.service.apply({
      item: name,
      connectionId: offer.connectionId,
      checksum: compared.value.incoming.version.checksum,
      keep,
      localChecksum: compared.value.local?.version.checksum ?? null,
    })
}

async function syncAsPerson(machine: Machine, keep: 'incoming' | 'local', name = CLAUDE) {
  return (await openAsPerson(machine, name))(keep)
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
  assert.deepEqual(first.lineage, [])
  // A version names no machine: nothing about this computer goes to the others.
  assert.deepEqual(Object.keys(first).sort(), ['aliases', 'at', 'checksum', 'id', 'lineage'])

  write(a!.claudeFile, 'one, edited by hand\n')
  // Nothing watches the file: the version moves when the file is read again,
  // before a launch, or when Settings reads the state.
  a!.service.beforeAgentLaunch()
  await a!.service.snapshot()
  const second = claudeOf(await a!.service.state()).version
  assert.equal(second?.checksum, checksumOf('one, edited by hand\n'))
  assert.deepEqual(second?.lineage[0], { id: first.id, checksum: first.checksum })

  // The same text again is the same version.
  await a!.service.snapshot()
  assert.deepEqual(claudeOf(await a!.service.state()).version, second)

  // Settings reading the state reads the file too.
  write(a!.claudeFile, 'two\n')
  assert.equal(claudeOf(await a!.service.state()).version?.checksum, checksumOf('two\n'))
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

  // The person keeps B's own text: a new version that descends from A's.
  const kept = await b!.service.apply({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
    keep: 'local',
  })
  assert.ok(kept.ok)
  assert.ok(claudeOf(kept.value).version?.lineage.some((past) => past.id === offer.version.id))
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
  // Not without the person having seen this machine's file.
  const unseen = await b!.service.apply({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
    keep: 'incoming',
  })
  assert.equal(!unseen.ok && unseen.code, 'conflict')
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'from b\n')
  const taken = await b!.service.apply({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
    keep: 'incoming',
    localChecksum: checksumOf('from b\n'),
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
  assert.equal(pairingMayReadInstructions(['conversation:operate']), false)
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
  mkdirSync(join(b!.home, '.builddog', 'agents', 'claude'), { recursive: true })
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

test('auto-apply never writes over a hand edit made since the last checksum: it is a conflict', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'shared\n')
  write(b!.claudeFile, 'shared\n')
  await turnOn(a!)
  await turnOn(b!, true)
  await b!.service.checkPeers()
  write(a!.claudeFile, 'changed on a\n')
  await a!.service.snapshot()
  // Edited by hand on B after its last checksum, and before it asks A.
  write(b!.claudeFile, 'edited by hand on b\n')
  await b!.service.checkPeers()
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'edited by hand on b\n')
  const offer = await offerOn(b!)
  assert.equal(offer.conflict, true)
})

test('two runtimes pointed at one file: taking one update does not let the other write over it', async () => {
  const { a, b } = machines('a', 'b')
  const codexOnA = join(a!.home, '.builddog', 'agents', 'codex', 'AGENTS.md')
  const opencodeOnA = join(a!.home, '.builddog', 'agents', 'opencode', 'AGENTS.md')
  const shared = join(b!.home, '.builddog', 'agents', 'codex', 'AGENTS.md')
  write(codexOnA, 'shared\n')
  write(opencodeOnA, 'shared\n')
  write(shared, 'shared\n')
  await turnOn(a!)
  await turnOn(b!)
  assert.ok((await b!.service.setSettings({ paths: { opencode: shared } })).ok)
  write(codexOnA, 'codex on a\n')
  write(opencodeOnA, 'opencode on a\n')
  await a!.service.snapshot()
  assert.ok((await b!.service.setSettings({ autoApply: true })).ok)
  await b!.service.checkPeers()
  // Codex's update was taken; OpenCode's now meets a file that changed under it, and waits.
  assert.equal(readFileSync(shared, 'utf8'), 'codex on a\n')
  assert.equal((await offerOn(b!, OPENCODE)).conflict, true)
})

test('a file that goes back to an earlier text reaches the other machine', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'x\n')
  write(b!.claudeFile, 'x\n')
  await turnOn(a!)
  await turnOn(b!)
  await b!.service.checkPeers()
  write(a!.claudeFile, 'y\n')
  await a!.service.snapshot()
  await b!.service.checkPeers()
  assert.ok((await syncAsPerson(b!, 'incoming')).ok)
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'y\n')

  write(a!.claudeFile, 'x\n')
  await a!.service.snapshot()
  await b!.service.checkPeers()
  assert.equal((await offerOn(b!)).conflict, false)
  assert.ok((await syncAsPerson(b!, 'incoming')).ok)
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'x\n')
  await a!.service.checkPeers()
  assert.deepEqual(claudeOf(await a!.service.state()).incoming, [])
})

test('one conflict settled on both machines at once ends with one text, or with a conflict for the person', async () => {
  // Each machine's person has the conflict open before either settles it.
  // Both taking the other's text cannot swap the files: the second one reads
  // the other machine's file as it is now, finds it changed, and stops.
  for (const [onA, onB, agree, secondRefused] of [
    ['incoming', 'incoming', true, true],
    ['local', 'local', false, false],
    ['local', 'incoming', true, false],
    ['incoming', 'local', true, false],
  ] as const) {
    const { a, b } = machines('a', 'b')
    write(a!.claudeFile, 'shared\n')
    write(b!.claudeFile, 'shared\n')
    await turnOn(a!)
    await turnOn(b!)
    await a!.service.checkPeers()
    await b!.service.checkPeers()
    write(a!.claudeFile, 'a\n')
    write(b!.claudeFile, 'b\n')
    await a!.service.snapshot()
    await b!.service.snapshot()
    await a!.service.checkPeers()
    await b!.service.checkPeers()
    const settleOnA = await openAsPerson(a!)
    const settleOnB = await openAsPerson(b!)
    assert.ok((await settleOnA(onA)).ok)
    assert.equal((await settleOnB(onB)).ok, !secondRefused, `${onA} on a, ${onB} on b`)
    await a!.service.checkPeers()
    await b!.service.checkPeers()
    const left = [claudeOf(await a!.service.state()).incoming, claudeOf(await b!.service.state()).incoming]
    const label = `${onA} on a, ${onB} on b`
    if (agree) {
      assert.equal(readFileSync(a!.claudeFile, 'utf8'), readFileSync(b!.claudeFile, 'utf8'), label)
      assert.deepEqual(left, [[], []], label)
    } else {
      assert.notEqual(readFileSync(a!.claudeFile, 'utf8'), readFileSync(b!.claudeFile, 'utf8'), label)
      assert.equal(left[0]![0]?.conflict, true, label)
      assert.equal(left[1]![0]?.conflict, true, label)
    }
  }
})

test('two machines taking from each other at once do not wait on each other', async () => {
  const { a, b } = machines('a', 'b')
  const codexOf = (machine: Machine) => join(machine.home, '.builddog', 'agents', 'codex', 'AGENTS.md')
  for (const machine of [a!, b!]) {
    write(machine.claudeFile, 'shared\n')
    write(codexOf(machine), 'shared\n')
  }
  await turnOn(a!)
  await turnOn(b!)
  write(a!.claudeFile, 'claude from a\n')
  write(codexOf(b!), 'codex from b\n')
  await a!.service.snapshot()
  await b!.service.snapshot()
  assert.ok((await a!.service.setSettings({ autoApply: true })).ok)
  assert.ok((await b!.service.setSettings({ autoApply: true })).ok)
  let timer: ReturnType<typeof setTimeout> | undefined
  const stuck = new Promise((resolve) => {
    timer = setTimeout(() => resolve('stuck'), 5_000)
  })
  const done = Promise.all([a!.service.checkPeers(), b!.service.checkPeers()]).then(() => 'done')
  assert.equal(await Promise.race([done, stuck]), 'done')
  clearTimeout(timer)
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'claude from a\n')
  assert.equal(readFileSync(codexOf(a!), 'utf8'), 'codex from b\n')
})

test('a save here while the other machine’s file is being read is not written over', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'shared\n')
  write(b!.claudeFile, 'shared\n')
  await turnOn(a!)
  await turnOn(b!)
  write(a!.claudeFile, 'a\n')
  await a!.service.snapshot()
  await b!.service.checkPeers()
  const offer = await offerOn(b!)
  b!.whileRead = () => write(b!.claudeFile, 'saved on b meanwhile\n')
  const refused = await b!.service.apply({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
    keep: 'incoming',
    localChecksum: checksumOf('shared\n'),
  })
  assert.equal(!refused.ok && refused.code, 'conflict')
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'saved on b meanwhile\n')
})

test('a runtime pointed at a file that is not there takes the other machine’s, and the file is made', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'same\n')
  write(b!.claudeFile, 'same\n')
  await turnOn(a!)
  await turnOn(b!)
  await b!.service.checkPeers()
  assert.deepEqual(claudeOf(await b!.service.state()).incoming, [])
  const elsewhere = join(b!.home, 'notes', 'CLAUDE.md')
  const moved = await b!.service.setSettings({ paths: { 'claude-code': elsewhere } })
  assert.ok(moved.ok)
  // The old file's version went with it.
  assert.equal(claudeOf(moved.value).version, null)
  await b!.service.checkPeers()
  assert.equal((await offerOn(b!)).conflict, false)
  assert.ok((await b!.service.setSettings({ autoApply: true })).ok)
  await b!.service.checkPeers()
  assert.equal(readFileSync(elsewhere, 'utf8'), 'same\n')
})

test('a link to a file that is not there yet is written through, and stays a link', async () => {
  const { a, b } = machines('a', 'b')
  const real = join(b!.home, 'dotfiles', 'CLAUDE.md')
  mkdirSync(join(b!.home, 'dotfiles'), { recursive: true })
  mkdirSync(join(b!.home, '.builddog', 'agents', 'claude'), { recursive: true })
  symlinkSync(real, b!.claudeFile)
  write(a!.claudeFile, 'from a\n')
  await turnOn(a!)
  await turnOn(b!)
  assert.ok((await b!.service.setSettings({ autoApply: true })).ok)
  await b!.service.checkPeers()
  assert.equal(lstatSync(b!.claudeFile).isSymbolicLink(), true)
  assert.equal(readFileSync(real, 'utf8'), 'from a\n')
})

test('a link into a folder that is not there yet is not written, and the folder is not made', async () => {
  const { a, b } = machines('a', 'b')
  // A dotfiles repository that is not cloned yet: making its folder would stop the clone.
  const repository = join(b!.home, 'dotfiles')
  mkdirSync(join(b!.home, '.builddog', 'agents', 'claude'), { recursive: true })
  symlinkSync(join(repository, 'CLAUDE.md'), b!.claudeFile)
  write(a!.claudeFile, 'from a\n')
  await turnOn(a!)
  await turnOn(b!)
  await b!.service.checkPeers()
  const offer = await offerOn(b!)
  const refused = await b!.service.apply({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
    keep: 'incoming',
    localChecksum: null,
  })
  assert.equal(refused.ok, false)
  assert.match(!refused.ok ? refused.message : '', /not there yet/)
  assert.equal(existsSync(repository), false)
  assert.equal(lstatSync(b!.claudeFile).isSymbolicLink(), true)
})

test('a file that is not UTF-8 text is not synced, and is said so', async () => {
  const { a } = machines('a')
  mkdirSync(join(a!.home, '.builddog', 'agents', 'claude'), { recursive: true })
  writeFileSync(a!.claudeFile, Buffer.from([0xff, 0xfe, 0x00, 0x41]))
  await turnOn(a!)
  const item = claudeOf(await a!.service.state())
  assert.equal(item.notText, true)
  assert.deepEqual(
    (await a!.service.versions()).items.map((entry) => entry.item),
    [],
  )
  const read = await a!.service.read(CLAUDE)
  assert.equal(!read.ok && read.code, 'not_found')
})

test('a file from another machine past the size that is synced is refused', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'shared\n')
  write(b!.claudeFile, 'shared\n')
  await turnOn(a!)
  await turnOn(b!)
  write(a!.claudeFile, 'a\n')
  await a!.service.snapshot()
  await b!.service.checkPeers()
  a!.readReply = (side) => ({ ...side, text: 'x'.repeat(AGENT_SYNC_MAX_BYTES + 1) })
  const offer = await offerOn(b!)
  const refused = await b!.service.apply({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
    keep: 'incoming',
    localChecksum: checksumOf('shared\n'),
  })
  assert.equal(refused.ok, false)
  assert.equal(readFileSync(b!.claudeFile, 'utf8'), 'shared\n')
})

test('comparing an offer the other machine has since gone back on is refused, not shown as a sync', async () => {
  const { a, b } = machines('a', 'b')
  write(a!.claudeFile, 'shared\n')
  write(b!.claudeFile, 'shared\n')
  await turnOn(a!)
  await turnOn(b!)
  write(a!.claudeFile, 'a\n')
  await a!.service.snapshot()
  await b!.service.checkPeers()
  const offer = await offerOn(b!)
  // A goes back to what B has.
  write(a!.claudeFile, 'shared\n')
  const compared = await b!.service.compare({
    item: CLAUDE,
    connectionId: offer.connectionId,
    checksum: offer.version.checksum,
  })
  assert.equal(!compared.ok && compared.code, 'not_found')
})

test('a revert on one machine reaches the others, however far behind each one was', async () => {
  // Every machine starts on A's first version of the file, under one id.
  async function threeOnOneVersion() {
    const { a, b, c } = machines('a', 'b', 'c')
    write(a!.claudeFile, 'x\n')
    await turnOn(a!)
    await turnOn(b!, true)
    await turnOn(c!, true)
    await b!.service.checkPeers()
    await c!.service.checkPeers()
    for (const machine of [b!, c!]) assert.equal(readFileSync(machine.claudeFile, 'utf8'), 'x\n')
    return { a: a!, b: b!, c: c! }
  }
  async function settled(all: Machine[]) {
    for (let round = 0; round < 2; round += 1) for (const machine of all) await machine.service.checkPeers()
    for (const machine of all) {
      assert.equal(readFileSync(machine.claudeFile, 'utf8'), 'x\n', machine.name)
      assert.deepEqual(claudeOf(await machine.service.state()).incoming, [], machine.name)
    }
  }

  // C takes A's edit while B sleeps; A then goes back to the first text.
  // B, still on the first text, wakes with C's edit and A's revert both on offer.
  {
    const { a, b, c } = await threeOnOneVersion()
    write(a.claudeFile, 'y\n')
    await a.service.snapshot()
    await c.service.checkPeers()
    assert.equal(readFileSync(c.claudeFile, 'utf8'), 'y\n')
    write(a.claudeFile, 'x\n')
    await a.service.snapshot()
    await b.service.checkPeers()
    assert.equal(readFileSync(b.claudeFile, 'utf8'), 'x\n')
    await settled([a, b, c])
  }

  // B takes A's edit; A goes back; C, which slept through both, has the first text again.
  {
    const { a, b, c } = await threeOnOneVersion()
    write(a.claudeFile, 'y\n')
    await a.service.snapshot()
    await b.service.checkPeers()
    write(a.claudeFile, 'x\n')
    await a.service.snapshot()
    await c.service.checkPeers()
    await settled([c, b, a])
  }
})

test('an offer and a later one of the same text from another machine still leave one to sync', async () => {
  // `old` is still on the first version; `moved` changed it and went back.
  const { old, moved, here } = machines('old', 'moved', 'here')
  write(moved!.claudeFile, 'x\n')
  await turnOn(moved!)
  await turnOn(old!, true)
  await old!.service.checkPeers()
  write(moved!.claudeFile, 'y\n')
  await moved!.service.snapshot()
  write(moved!.claudeFile, 'x\n')
  await moved!.service.snapshot()
  write(here!.claudeFile, 'here\n')
  await turnOn(here!)
  await here!.service.checkPeers()
  const incoming = claudeOf(await here!.service.state()).incoming
  assert.equal(incoming.length, 1)
  assert.equal(incoming[0]!.machineName, 'moved')
  assert.equal(incoming[0]!.version.checksum, checksumOf('x\n'))
})
