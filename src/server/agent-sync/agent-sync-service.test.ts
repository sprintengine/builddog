import assert from 'node:assert/strict'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { STUDIO_AGENT_SYNC_SETUPS_CAPABILITY } from '../../../packages/studio-protocol/src/handshake'
import type { AgentSyncState, AgentSyncTaken } from '../../../packages/studio-protocol/src/agent-sync'
import { AGENT_STATE_HOOK_TAG } from '../../main/agent-state'
import { LOGINS_ENV } from '../../main/environments/container/container-logins'
import { MANAGED_END, MANAGED_START } from '../../main/mcp-config-service'
import { copy } from '../../shared/copy'
import { STUDIO_MCP_SERVER_ID } from '../../shared/product-identity'
import {
  createAgentSyncService,
  pairingMayReadSetups,
  type AgentSyncPeerClient,
  type AgentSyncPeers,
  type AgentSyncService,
} from './agent-sync-service'
import { AGENT_SYNC_STATE_FILE } from './sync-store'

// Machines, each with a home folder and a data folder of its own under a
// temporary folder, paired with each other through stand-ins for the mesh
// that call the other machine's service as its BuildDog would. Nothing here
// touches the real home folder or this machine's own agent folders.

const SETUP = 'setup:claude-code'

/** How long after serving a read each machine asks again. Off unless a test turns it on. */
let recheckMs: number | null = null

type Machine = {
  name: string
  home: string
  dataDir: string
  service: AgentSyncService
  /** What this machine's pairing to each other machine was granted there, by that machine's name. */
  scopes: Map<string, string[]>
  /** The other machines' BuildDogs say `agent-sync-setups`, unless set false here. */
  peersServeSetups: Map<string, boolean>
  asked: string[]
  /** Claude's folder in BuildDog's setup. */
  claude: string
  codex: string
  /** Move the shared clock on before the next version is made. */
  tick(ms: number): void
  /** Which setup this machine's agents use. */
  setup: 'builddog' | 'global'
  /** Called as this machine reads a setup from another, before the answer comes back. */
  whileReading?: () => void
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
      peersServeSetups: new Map(),
      asked: [],
      claude: join(home, '.builddog', 'agents', 'claude'),
      codex: join(home, '.builddog', 'agents', 'codex'),
      service: null as unknown as AgentSyncService,
      tick: (ms) => void (clock += ms),
      setup: 'builddog',
    }
    const scopesTo = (other: string) => machine.scopes.get(other) ?? ['machine:operate']
    const peers: AgentSyncPeers = {
      list: () =>
        names
          .filter((other) => other !== name)
          .map((other) => ({ id: `to-${other}`, machineName: other, scopes: scopesTo(other) })),
      ask: async (connectionId, work) => {
        const other = all[connectionId.slice('to-'.length)]!
        machine.asked.push(other.name)
        const client = {
          supports: (capability: string) =>
            capability === STUDIO_AGENT_SYNC_SETUPS_CAPABILITY
              ? (machine.peersServeSetups.get(other.name) ?? true)
              : true,
          request: async (method: string, params: { item?: string }) => {
            if (method === 'agentSync.versions') return other.service.versions()
            let answer
            if (method === 'agentSync.read') answer = await other.service.read(params.item!)
            else if (method === 'agentSync.readSetup') {
              machine.whileReading?.()
              // Only an owner's connection reads a whole setup, as the router holds it there.
              answer = pairingMayReadSetups(scopesTo(other.name))
                ? await other.service.readSetup(params.item!)
                : { ok: false as const, message: 'owner_required' }
            } else throw new Error(`unexpected ${method}`)
            if (!answer.ok) throw new Error(answer.message)
            return answer.value
          },
        } as unknown as AgentSyncPeerClient
        return work(client)
      },
    }
    machine.service = createAgentSyncService({
      dataDir: () => dataDir,
      pathContext: () => ({ home, env: {}, platform: process.platform }),
      setup: () => machine.setup,
      peers: () => peers,
      now: () => (clock += 1),
      recheckMs,
    })
    all[name] = machine
  }
  return all
}

function write(path: string, text: string | Buffer): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

const read = (path: string) => readFileSync(path, 'utf8')

function itemOf(state: AgentSyncState, item = SETUP) {
  const found = state.items.find((entry) => entry.item === item)
  assert.ok(found, item)
  return found
}

async function turnOn(...list: Machine[]): Promise<void> {
  for (const machine of list) assert.equal((await machine.service.setSettings({ enabled: true })).ok, true)
}

/** Turn sync on on two machines, the second with nothing set up, so that the first one's setup is shared. */
async function share(machine: Machine, empty: Machine): Promise<void> {
  await turnOn(machine, empty)
  await settle(machine, empty)
}

/** Each machine asks the others, in turn, a few rounds over. */
async function settle(...list: Machine[]): Promise<void> {
  for (let round = 0; round < 3; round += 1) for (const machine of list) await machine.service.checkPeers()
}

test('sync is off until a person turns it on, and a machine that is off offers nothing and asks nothing', async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), '# from a\n')
  const state = await a!.service.state()
  assert.equal(state.enabled, false)
  assert.equal(state.available, true)
  assert.equal(itemOf(state).version, null)
  // With sync off, a row still says what the setup holds.
  assert.equal(itemOf(state).holds?.instructions, 'CLAUDE.md')
  assert.deepEqual(await a!.service.versions(), { enabled: false, items: [] })
  assert.equal((await a!.service.readSetup(SETUP)).ok, false)

  await turnOn(b!)
  await b!.service.checkPeers()
  assert.equal(existsSync(join(b!.claude, 'CLAUDE.md')), false)
  await a!.service.checkPeers()
  assert.deepEqual(a!.asked, [])
  assert.throws(() => statSync(join(a!.dataDir, AGENT_SYNC_STATE_FILE)))
})

test('a change on one machine is taken by the other without asking, and the same checksum writes nothing', async () => {
  const { a, b } = machines('a', 'b')
  const picture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0xff, 0x00, 0xfe])
  write(join(a!.claude, 'CLAUDE.md'), '# rules\n')
  write(join(a!.claude, 'skills', 'review', 'SKILL.md'), '---\nname: review\n---\n')
  write(join(a!.claude, 'skills', 'review', 'logo.png'), picture)
  write(join(a!.claude, 'hooks', 'check.sh'), '#!/bin/sh\nexit 0\n')
  await turnOn(a!, b!)
  await settle(a!, b!)

  assert.equal(read(join(b!.claude, 'CLAUDE.md')), '# rules\n')
  assert.equal(read(join(b!.claude, 'skills', 'review', 'SKILL.md')), '---\nname: review\n---\n')
  assert.deepEqual(readFileSync(join(b!.claude, 'skills', 'review', 'logo.png')), picture)
  const stateA = await a!.service.state()
  const stateB = await b!.service.state()
  assert.equal(itemOf(stateA).version?.checksum, itemOf(stateB).version?.checksum)
  assert.deepEqual(itemOf(stateB).peers, [{ machineName: 'a', same: true, newer: false }])
  assert.equal(itemOf(stateB).holds?.skills, 1)

  // An edit on B, later, goes back to A.
  b!.tick(10_000)
  write(join(b!.claude, 'CLAUDE.md'), '# rules, edited on b\n')
  await b!.service.snapshot()
  await settle(a!, b!)
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), '# rules, edited on b\n')

  // Nothing changed since: nothing is written.
  const before = statSync(join(a!.claude, 'CLAUDE.md')).mtimeMs
  await settle(a!, b!)
  assert.equal(statSync(join(a!.claude, 'CLAUDE.md')).mtimeMs, before)
})

test('a take says once which files it changed here and where they came from, and a take that changes nothing says nothing', async () => {
  const { a, b } = machines('a', 'b')
  const heardOnA: AgentSyncTaken[] = []
  const heardOnB: AgentSyncTaken[] = []
  a!.service.onTaken((taken) => heardOnA.push(taken))
  b!.service.onTaken((taken) => heardOnB.push(taken))
  const names = (taken: AgentSyncTaken | undefined) => taken?.files.map((file) => file.name).sort()
  write(join(a!.claude, 'CLAUDE.md'), '# rules\n')
  write(join(a!.claude, 'skills', 'review', 'SKILL.md'), 'Review well.\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  assert.equal(heardOnB.length, 1)
  assert.equal(heardOnB[0]!.machineName, 'a')
  assert.deepEqual(names(heardOnB[0]), ['claude/CLAUDE.md', 'claude/skills/review/SKILL.md'])
  assert.deepEqual(heardOnB[0]!.files.map((file) => file.path).sort(), [
    join(b!.claude, 'CLAUDE.md'),
    join(b!.claude, 'skills', 'review', 'SKILL.md'),
  ])
  assert.deepEqual(heardOnA, [])

  // Only the file that differs is named; the skill that is already the same is not.
  a!.tick(10_000)
  write(join(a!.claude, 'CLAUDE.md'), '# rules, edited\n')
  await a!.service.snapshot()
  await settle(a!, b!)
  assert.equal(heardOnB.length, 2)
  assert.deepEqual(names(heardOnB[1]), ['claude/CLAUDE.md'])

  // Nothing changed since: nothing is said.
  await settle(a!, b!)
  assert.equal(heardOnB.length, 2)
  assert.deepEqual(heardOnA, [])
})

test('a file deleted on one machine goes on the other', async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'x\n')
  write(join(a!.claude, 'commands', 'ship.md'), 'ship it\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  assert.ok(existsSync(join(b!.claude, 'commands', 'ship.md')))
  a!.tick(10_000)
  rmSync(join(a!.claude, 'commands', 'ship.md'))
  await a!.service.snapshot()
  await settle(a!, b!)
  assert.equal(existsSync(join(b!.claude, 'commands', 'ship.md')), false)
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'x\n')
})

test('a machine that joins machines that already sync takes their setup, keeps its own copy, and says so', async () => {
  const { a, b, c } = machines('a', 'b', 'c')
  const heardOnB: AgentSyncTaken[] = []
  b!.service.onTaken((taken) => heardOnB.push(taken))
  write(join(a!.claude, 'CLAUDE.md'), 'the shared text\n')
  await share(a!, c!)
  a!.tick(10_000)
  write(join(a!.claude, 'CLAUDE.md'), 'the shared text, edited\n')
  await a!.service.snapshot()
  // B edits after it turns sync on, and before it meets the others: still a machine that joins.
  write(join(b!.claude, 'CLAUDE.md'), "b's own text\n")
  await turnOn(b!)
  b!.tick(60_000)
  write(join(b!.claude, 'CLAUDE.md'), "b's own text, written later\n")
  await b!.service.snapshot()
  await settle(a!, b!, c!)
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'the shared text, edited\n')
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'the shared text, edited\n')
  const kept = join(b!.dataDir, 'agent-sync-replaced', 'claude')
  const [take] = readdirSync(kept)
  assert.equal(read(join(kept, take!, 'CLAUDE.md')), "b's own text, written later\n")
  assert.equal(read(join(c!.claude, 'CLAUDE.md')), 'the shared text, edited\n')
  assert.equal(heardOnB.length, 1)
  assert.equal(heardOnB[0]!.kept, true)
})

test('two machines that first meet with different setups change nothing until the person chooses the source', async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  write(join(b!.claude, 'CLAUDE.md'), 'from b\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from a\n')
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from b\n')
  assert.deepEqual(itemOf(await a!.service.state()).peers, [
    { machineName: 'b', same: false, newer: false, waiting: 'source' },
  ])
  assert.deepEqual(itemOf(await b!.service.state()).peers, [
    { machineName: 'a', same: false, newer: false, waiting: 'source' },
  ])

  // The person, at B, keeps B's. What A loses is kept on B, where they chose.
  const answer = await b!.service.settle({ item: SETUP, machineName: 'a', keep: 'mine' })
  assert.equal(answer.ok, true)
  await settle(a!, b!)
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from b\n')
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from b\n')
  const kept = join(b!.dataDir, 'agent-sync-replaced', 'claude')
  const [take] = readdirSync(kept)
  assert.equal(read(join(kept, take!, 'CLAUDE.md')), 'from a\n')
  for (const machine of [a!, b!])
    assert.ok(itemOf(await machine.service.state()).peers.every((peer) => peer.same && !peer.waiting))

  // A second answer, from the other machine, finds nothing to settle and changes nothing.
  assert.equal((await a!.service.settle({ item: SETUP, machineName: 'b', keep: 'mine' })).ok, true)
  await settle(a!, b!)
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from b\n')
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from b\n')
})

test('an edit on either machine while the choice waits leaves it waiting, and changes nothing on the other', async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  write(join(b!.claude, 'CLAUDE.md'), 'from b\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  a!.tick(10_000)
  write(join(a!.claude, 'CLAUDE.md'), 'from a, edited while it waits\n')
  await a!.service.snapshot()
  await settle(a!, b!)
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from a, edited while it waits\n')
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from b\n')
  for (const machine of [a!, b!]) assert.equal(itemOf(await machine.service.state()).peers[0]!.waiting, 'source')
})

test("taking the other machine's setup as the source keeps this machine's own copy, and says nothing of it", async () => {
  const { a, b } = machines('a', 'b')
  const heardOnA: AgentSyncTaken[] = []
  a!.service.onTaken((taken) => heardOnA.push(taken))
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  write(join(b!.claude, 'CLAUDE.md'), 'from b\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  assert.equal((await a!.service.settle({ item: SETUP, machineName: 'b', keep: 'theirs' })).ok, true)
  // The person just chose it here, so no toast says so.
  assert.deepEqual(heardOnA, [])
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from b\n')
  const kept = join(a!.dataDir, 'agent-sync-replaced', 'claude')
  const [take] = readdirSync(kept)
  assert.equal(read(join(kept, take!, 'CLAUDE.md')), 'from a\n')
  await settle(a!, b!)
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from b\n')
  assert.equal(existsSync(join(b!.dataDir, 'agent-sync-replaced')), false)
  for (const machine of [a!, b!])
    assert.ok(itemOf(await machine.service.state()).peers.every((peer) => peer.same && !peer.waiting))
})

test("taking the other machine's setup is refused when it changed after the person compared them", async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  write(join(b!.claude, 'CLAUDE.md'), 'from b\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  const shown = await a!.service.compare({ item: SETUP, machineName: 'b' })
  assert.ok(shown.ok)
  // The setup on b is edited again while the person still looks at the first one.
  b!.tick(1000)
  write(join(b!.claude, 'CLAUDE.md'), 'from b, edited again\n')
  const refused = await a!.service.settle({
    item: SETUP,
    machineName: 'b',
    keep: 'theirs',
    compared: shown.value.theirs,
  })
  assert.equal(refused.ok, false)
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from a\n')
  assert.equal(itemOf(await a!.service.state()).peers[0]!.waiting, 'source')
  // Compared again, the answer takes what is shown now.
  const again = await a!.service.compare({ item: SETUP, machineName: 'b' })
  assert.ok(again.ok)
  assert.equal(again.value.files.find((file) => file.path === 'CLAUDE.md')?.theirs, 'from b, edited again\n')
  const taken = await a!.service.settle({ item: SETUP, machineName: 'b', keep: 'theirs', compared: again.value.theirs })
  assert.equal(taken.ok, true)
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from b, edited again\n')
})

test('a setup changed on both machines apart is a conflict: nothing changes until the person keeps one side', async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'start\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  await a!.service.snapshot()
  b!.tick(5_000)
  write(join(b!.claude, 'CLAUDE.md'), 'from b, later\n')
  await b!.service.snapshot()
  await settle(a!, b!)
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from a\n')
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from b, later\n')
  assert.equal(itemOf(await a!.service.state()).peers[0]!.waiting, 'conflict')
  assert.equal(itemOf(await b!.service.state()).peers[0]!.waiting, 'conflict')

  // The person keeps A's, the earlier edit, at A.
  assert.equal((await a!.service.settle({ item: SETUP, machineName: 'b', keep: 'mine' })).ok, true)
  await settle(a!, b!)
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from a\n')
  const kept = join(a!.dataDir, 'agent-sync-replaced', 'claude')
  assert.equal(read(join(kept, readdirSync(kept)[0]!, 'CLAUDE.md')), 'from b, later\n')
  assert.equal(itemOf(await b!.service.state()).peers[0]!.waiting, undefined)
})

test('a setup past the limits waits on no one, and an answer for it is refused and changes nothing', async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  write(join(b!.claude, 'CLAUDE.md'), 'from b\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  assert.equal(itemOf(await b!.service.state()).peers[0]!.waiting, 'source')
  // B's setup grows past the limits while it waits.
  const big = Buffer.alloc(9 * 1024 * 1024, 1)
  write(join(b!.claude, 'commands', 'big.bin'), big)
  await b!.service.snapshot()
  assert.equal(itemOf(await b!.service.state()).peers[0]?.waiting, undefined)
  for (const keep of ['theirs', 'mine'] as const) {
    const answer = await b!.service.settle({ item: SETUP, machineName: 'a', keep })
    assert.equal(answer.ok ? null : answer.code, 'unavailable', keep)
  }
  await settle(a!, b!)
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from b\n')
  assert.deepEqual(readFileSync(join(b!.claude, 'commands', 'big.bin')), big)
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from a\n')
})

test("after a take that stopped part way, keeping this machine's side is refused until the take is done", async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  // A's review skill is a link to a folder outside its setup, which sync never writes through.
  const elsewhere = join(a!.home, 'my-review')
  write(join(elsewhere, 'SKILL.md'), "a's own review\n")
  mkdirSync(join(a!.claude, 'skills'), { recursive: true })
  symlinkSync(elsewhere, join(a!.claude, 'skills', 'review'), 'dir')
  write(join(b!.claude, 'CLAUDE.md'), 'from b\n')
  write(join(b!.claude, 'skills', 'review', 'SKILL.md'), "b's review\n")
  await turnOn(a!, b!)
  await settle(a!, b!)

  // Taking B's stops at the link, part way.
  const take = await a!.service.settle({ item: SETUP, machineName: 'b', keep: 'theirs' })
  assert.equal(take.ok, false)
  assert.equal(read(join(elsewhere, 'SKILL.md')), "a's own review\n")
  // Keeping A's mix of both sides is refused, and records nothing.
  const before = itemOf(await a!.service.state()).version
  const keep = await a!.service.settle({ item: SETUP, machineName: 'b', keep: 'mine' })
  assert.equal(keep.ok ? null : keep.message, copy.server.agentSync.takeStoppedPartWay)
  assert.deepEqual(itemOf(await a!.service.state()).version, before)

  // Once the link is gone, taking B's again finishes, and both are in sync.
  rmSync(join(a!.claude, 'skills', 'review'))
  assert.equal((await a!.service.settle({ item: SETUP, machineName: 'b', keep: 'theirs' })).ok, true)
  await settle(a!, b!)
  assert.equal(read(join(a!.claude, 'skills', 'review', 'SKILL.md')), "b's review\n")
  for (const machine of [a!, b!])
    assert.ok(itemOf(await machine.service.state()).peers.every((peer) => peer.same && !peer.waiting))
})

test('an answer names a setup and a machine that this machine syncs with', async () => {
  const { a } = machines('a')
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  await turnOn(a!)
  const unknown = await a!.service.settle({ item: SETUP, machineName: 'nobody', keep: 'mine' })
  assert.equal(unknown.ok ? null : unknown.code, 'not_found')
})

test("Claude's download of the account's skills stays on each machine, and does not stop CLAUDE.md from syncing", async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'review every change\n')
  write(join(a!.claude, 'skills', 'mine', 'SKILL.md'), 'mine\n')
  // Past the limit of a whole setup by itself.
  write(join(a!.claude, 'skills', 'synced', 'account', 'pdf', 'big.bin'), Buffer.alloc(9 * 1024 * 1024, 1))
  write(join(a!.claude, 'skills', '.trash', 'old', 'SKILL.md'), 'deleted\n')
  write(join(b!.claude, 'skills', 'synced', 'account', 'own.md'), "b's own download\n")
  await turnOn(a!)
  b!.tick(60_000)
  await turnOn(b!)
  await settle(a!, b!)
  assert.equal(itemOf(await a!.service.state()).tooLarge, undefined)
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'review every change\n')
  assert.equal(read(join(b!.claude, 'skills', 'mine', 'SKILL.md')), 'mine\n')
  assert.equal(existsSync(join(b!.claude, 'skills', 'synced', 'account', 'pdf')), false)
  assert.equal(existsSync(join(b!.claude, 'skills', '.trash')), false)
  assert.equal(read(join(b!.claude, 'skills', 'synced', 'account', 'own.md')), "b's own download\n")
  assert.equal(itemOf(await b!.service.state()).holds?.skills, 1)
})

test('what a machine loses to a setup that was changed apart from its own is kept, and a plain update keeps nothing', async () => {
  const { a, b, c } = machines('a', 'b', 'c')
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  await share(a!, c!)
  b!.tick(60_000)
  write(join(b!.claude, 'CLAUDE.md'), 'review every change\n')
  write(join(b!.claude, 'commands', 'only-here.md'), 'only here\n')
  // The same text on both, which names a's home: the take writes b's home in its place.
  const run = `work in ${a!.home}/project\n`
  write(join(a!.claude, 'commands', 'run.md'), run)
  write(join(b!.claude, 'commands', 'run.md'), run)
  await turnOn(b!)
  await settle(a!, b!)
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from a\n')
  const kept = join(b!.dataDir, 'agent-sync-replaced', 'claude')
  const [take, ...more] = readdirSync(kept)
  assert.deepEqual(more, [])
  assert.equal(read(join(kept, take!, 'CLAUDE.md')), 'review every change\n')
  assert.equal(read(join(kept, take!, 'commands', 'only-here.md')), 'only here\n')
  assert.equal(read(join(b!.claude, 'commands', 'run.md')), `work in ${b!.home}/project\n`)
  assert.equal(read(join(kept, take!, 'commands', 'run.md')), run)
  assert.equal(existsSync(join(a!.dataDir, 'agent-sync-replaced')), false)

  write(join(a!.claude, 'CLAUDE.md'), 'from a, again\n')
  await a!.service.snapshot()
  await settle(a!, b!)
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from a, again\n')
  assert.equal(readdirSync(kept).length, 1)
})

test('only the MCP servers of .claude.json go, and each machine keeps its own login and BuildDog server', async () => {
  const { a, b } = machines('a', 'b')
  write(
    join(a!.claude, '.claude.json'),
    JSON.stringify({
      oauthAccount: { emailAddress: 'dev@example.com' },
      projects: { '/Users/dev/app': {} },
      mcpServers: { docs: { command: 'docs-mcp' }, [STUDIO_MCP_SERVER_ID]: { url: 'http://127.0.0.1:1/a' } },
    }),
  )
  write(
    join(b!.claude, '.claude.json'),
    JSON.stringify({
      oauthAccount: { emailAddress: 'me@example.com' },
      mcpServers: { [STUDIO_MCP_SERVER_ID]: { url: 'b' } },
    }),
  )
  await turnOn(a!)
  b!.tick(60_000)
  await turnOn(b!)
  await settle(a!, b!)
  const onB = JSON.parse(read(join(b!.claude, '.claude.json')))
  assert.deepEqual(onB.oauthAccount, { emailAddress: 'me@example.com' })
  assert.equal(onB.projects, undefined)
  assert.deepEqual(onB.mcpServers, { docs: { command: 'docs-mcp' }, [STUDIO_MCP_SERVER_ID]: { url: 'b' } })
  assert.equal(itemOf(await b!.service.state()).holds?.mcpServers, 1)
})

test("a path in the sending machine's home is written with the receiving machine's, and does not come back as a change", async () => {
  const { a, b } = machines('a', 'b')
  const hooks = { Stop: [{ hooks: [{ type: 'command', command: `${a!.home}/bin/check.sh` }] }] }
  write(join(a!.claude, 'settings.json'), `${JSON.stringify({ hooks }, null, 2)}\n`)
  await turnOn(a!, b!)
  await settle(a!, b!)
  const onB = read(join(b!.claude, 'settings.json'))
  assert.ok(onB.includes(`${b!.home}/bin/check.sh`), onB)
  assert.ok(!onB.includes(a!.home))
  const versionA = itemOf(await a!.service.state()).version
  const versionB = itemOf(await b!.service.state()).version
  assert.equal(versionA?.checksum, versionB?.checksum)
  assert.equal(versionA?.id, versionB?.id)
})

test("BuildDog's own hooks, MCP server and skills, and the trusted projects, stay on each machine", async () => {
  const { a, b } = machines('a', 'b')
  const own = { type: 'command', command: 'x', _builddog: AGENT_STATE_HOOK_TAG }
  write(
    join(a!.claude, 'settings.json'),
    JSON.stringify({ model: 'opus', hooks: { Stop: [{ hooks: [{ type: 'command', command: 'mine.sh' }, own] }] } }),
  )
  // A skill that a launch copied in carries BuildDog's manifest.
  write(join(a!.claude, 'skills', 'builddog', 'SKILL.md'), 'ours\n')
  write(
    join(a!.claude, 'skills', 'builddog', '.builddog-skill.json'),
    JSON.stringify({ id: 'builddog', source: 'builddog-builtin' }),
  )
  write(
    join(a!.codex, 'config.toml'),
    [
      'model = "gpt"',
      '',
      '[projects."/Users/dev/app"]',
      'trust_level = "trusted"',
      '',
      '[mcp_servers.docs]',
      'command = "docs"',
      '',
      MANAGED_START,
      `[mcp_servers.${STUDIO_MCP_SERVER_ID}]`,
      'command = "a"',
      MANAGED_END,
      '',
    ].join('\n'),
  )
  write(join(b!.codex, 'config.toml'), '[projects."/Users/me/b"]\ntrust_level = "trusted"\n')
  await turnOn(a!)
  b!.tick(60_000)
  await turnOn(b!)
  await settle(a!, b!)

  const settings = JSON.parse(read(join(b!.claude, 'settings.json')))
  assert.equal(settings.model, 'opus')
  assert.deepEqual(settings.hooks, { Stop: [{ hooks: [{ type: 'command', command: 'mine.sh' }] }] })
  assert.equal(existsSync(join(b!.claude, 'skills', 'builddog')), false)
  const toml = read(join(b!.codex, 'config.toml'))
  assert.ok(toml.includes('model = "gpt"'), toml)
  assert.ok(toml.includes('[mcp_servers.docs]'), toml)
  assert.ok(toml.includes('[projects."/Users/me/b"]'), toml)
  assert.ok(!toml.includes('/Users/dev/app'), toml)
  assert.ok(!toml.includes(MANAGED_START), toml)
  // The two machines agree that this is one setup.
  assert.equal(
    itemOf(await a!.service.state(), 'setup:codex').version?.checksum,
    itemOf(await b!.service.state(), 'setup:codex').version?.checksum,
  )
})

test('sync writes only into BuildDog folders, never the global ones', async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'synced\n')
  write(join(b!.home, '.claude', 'CLAUDE.md'), 'global, untouched\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  assert.equal(read(join(b!.home, '.claude', 'CLAUDE.md')), 'global, untouched\n')
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'synced\n')
  // Gemini CLI and Antigravity keep their global folders, so they are not synced at all.
  assert.deepEqual(
    (await b!.service.state()).items.map((item) => item.runtime),
    ['claude-code', 'codex', 'opencode', 'grok'],
  )
})

test('an older machine keeps the single instructions files, with that machine alone', async () => {
  const { a, b } = machines('a', 'b')
  a!.peersServeSetups.set('b', false)
  write(join(b!.claude, 'CLAUDE.md'), 'from the older machine\n')
  write(join(b!.claude, 'skills', 'x', 'SKILL.md'), 'not for a\n')
  await turnOn(b!)
  a!.tick(60_000)
  await turnOn(a!)
  const heard: AgentSyncTaken[] = []
  a!.service.onTaken((taken) => heard.push(taken))
  await a!.service.checkPeers()
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from the older machine\n')
  assert.equal(existsSync(join(a!.claude, 'skills', 'x')), false)
  assert.deepEqual(heard, [
    { machineName: 'b', files: [{ path: join(a!.claude, 'CLAUDE.md'), name: 'claude/CLAUDE.md' }] },
  ])
  // A row counts only the machines that sync whole setups.
  assert.deepEqual(itemOf(await a!.service.state()).peers, [])
})

test("a pairing that is not the owner's own reads no setup", async () => {
  const { a, b } = machines('a', 'b')
  a!.scopes.set('b', ['workspace:read', 'conversation:operate'])
  write(join(b!.claude, 'CLAUDE.md'), 'b\n')
  await turnOn(b!, a!)
  await a!.service.checkPeers()
  assert.equal(existsSync(join(a!.claude, 'CLAUDE.md')), false)
})

test('a machine whose agents do not use their BuildDog folders cannot turn sync on', async () => {
  const root = mkdtempSync(join(tmpdir(), 'agent-sync-'))
  const service = createAgentSyncService({
    dataDir: () => join(root, 'data'),
    // A container's runtimes keep their folders in its volume of sign-ins.
    pathContext: () => ({ home: join(root, 'home'), env: { ...LOGINS_ENV }, platform: process.platform }),
  })
  assert.equal(service.available(), false)
  assert.equal((await service.setSettings({ enabled: true })).ok, false)
  assert.equal((await service.state()).available, false)
})

test('a record from an earlier build is read without its retired settings', async () => {
  const { a } = machines('a')
  write(
    join(a!.dataDir, AGENT_SYNC_STATE_FILE),
    JSON.stringify({ version: 1, enabled: true, autoApply: true, paths: { codex: '/x' }, versions: {} }),
  )
  const state = await a!.service.state()
  assert.equal(state.enabled, true)
  assert.ok(!('autoApply' in state))
})

test('a symbolic link is never followed: what it points at is neither offered nor written, and a take that meets one waits', async () => {
  const { a, b, c } = machines('a', 'b', 'c')
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  write(join(a!.claude, 'skills', 'review', 'SKILL.md'), "a's review\n")
  // B's skills folder is a link to the person's own skills elsewhere, and B has an agent that A does not.
  const elsewhere = join(b!.home, 'my-skills')
  write(join(elsewhere, 'mine', 'SKILL.md'), 'my own skill\n')
  mkdirSync(b!.claude, { recursive: true })
  symlinkSync(elsewhere, join(b!.claude, 'skills'), 'dir')
  symlinkSync(join(elsewhere, 'mine', 'SKILL.md'), join(b!.claude, 'linked.md'))
  write(join(b!.claude, 'agents', 'b.md'), "b's agent\n")
  // A already shares its setup with C, so B, which joins, takes A's setup.
  await share(a!, c!)
  b!.tick(60_000)
  await turnOn(b!)
  await settle(a!, b!)

  // Nothing was written or removed through the link, and the take stopped part way.
  assert.equal(read(join(elsewhere, 'mine', 'SKILL.md')), 'my own skill\n')
  assert.equal(existsSync(join(elsewhere, 'review')), false)
  assert.ok(itemOf(await b!.service.state()).problem)
  // The half-written folder on B is not an edit there, so nothing of it reaches A.
  assert.equal(existsSync(join(a!.claude, 'agents', 'b.md')), false)
  assert.equal(existsSync(join(a!.claude, 'linked.md')), false)
  assert.equal(read(join(a!.claude, 'CLAUDE.md')), 'from a\n')

  // Once the link is gone, the next check takes the setup.
  rmSync(join(b!.claude, 'skills'))
  await settle(a!, b!)
  assert.equal(read(join(b!.claude, 'skills', 'review', 'SKILL.md')), "a's review\n")
  assert.equal(existsSync(join(b!.claude, 'agents', 'b.md')), false)
  assert.equal(itemOf(await b!.service.state()).problem, undefined)
  assert.equal(itemOf(await b!.service.state()).version?.checksum, itemOf(await a!.service.state()).version?.checksum)
})

test.skipIf(process.platform === 'win32')(
  'the executable bit is not part of a setup: a machine without it changes nothing, and never clears it',
  async () => {
    const { a, b } = machines('a', 'b')
    // A stands in for a Windows machine, which reports no file as executable.
    write(join(a!.claude, 'hooks', 'check.sh'), '#!/bin/sh\nexit 0\n')
    chmodSync(join(a!.claude, 'hooks', 'check.sh'), 0o644)
    await turnOn(a!, b!)
    await settle(a!, b!)
    chmodSync(join(b!.claude, 'hooks', 'check.sh'), 0o755)
    await b!.service.snapshot()
    assert.equal(itemOf(await b!.service.state()).version?.checksum, itemOf(await a!.service.state()).version?.checksum)

    a!.tick(10_000)
    write(join(a!.claude, 'hooks', 'check.sh'), '#!/bin/sh\nexit 1\n')
    await a!.service.snapshot()
    await settle(a!, b!)
    assert.equal(read(join(b!.claude, 'hooks', 'check.sh')), '#!/bin/sh\nexit 1\n')
    assert.equal(statSync(join(b!.claude, 'hooks', 'check.sh')).mode & 0o111, 0o111)
  },
)

test("Claude's plugins travel in settings.json, and the plugin records stay on each machine", async () => {
  const { a, b } = machines('a', 'b')
  write(
    join(a!.claude, 'settings.json'),
    JSON.stringify({ enabledPlugins: { 'review@tools': true }, extraKnownMarketplaces: { tools: {} } }),
  )
  write(join(a!.claude, 'plugins', 'installed_plugins.json'), '{"plugins":{}}')
  write(join(a!.claude, 'plugins', 'known_marketplaces.json'), '{}')
  await turnOn(a!, b!)
  await settle(a!, b!)
  assert.deepEqual(JSON.parse(read(join(b!.claude, 'settings.json'))).enabledPlugins, { 'review@tools': true })
  assert.equal(existsSync(join(b!.claude, 'plugins')), false)
  assert.equal(itemOf(await b!.service.state()).holds?.plugins, 1)
})

test("a machine in the person's global setup does not sync: it offers nothing, takes nothing, and a switch during a read writes nothing", async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
  await turnOn(a!)
  b!.setup = 'global'
  const state = await b!.service.state()
  assert.equal(state.available, false)
  assert.deepEqual(state.items, [])
  assert.equal((await b!.service.setSettings({ enabled: true })).ok, false)

  // Turned on before the switch, it still neither offers nor takes.
  b!.setup = 'builddog'
  write(join(b!.claude, 'agents', 'b.md'), "b's agent\n")
  await turnOn(b!)
  b!.setup = 'global'
  await settle(a!, b!)
  assert.equal(existsSync(join(b!.claude, 'CLAUDE.md')), false)
  assert.deepEqual(await b!.service.versions(), { enabled: false, items: [] })
  assert.equal((await b!.service.readSetup(SETUP)).ok, false)
  assert.equal(existsSync(join(a!.claude, 'agents', 'b.md')), false)

  // A switch to the global setup while a setup is being read stops the write.
  b!.setup = 'builddog'
  b!.whileReading = () => void (b!.setup = 'global')
  await b!.service.checkPeers()
  assert.equal(existsSync(join(b!.claude, 'CLAUDE.md')), false)
})

test("a folder that is a link on the sending machine is not read as empty: the receiving machine's files under it stay", async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'start\n')
  write(join(a!.claude, 'skills', 'review', 'SKILL.md'), 'review\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  assert.equal(read(join(b!.claude, 'skills', 'review', 'SKILL.md')), 'review\n')

  // A's skills move into a folder of its own that a link points at, and A edits its instructions later.
  const dotfiles = join(a!.home, 'dotfiles', 'skills')
  write(join(dotfiles, 'review', 'SKILL.md'), 'review\n')
  rmSync(join(a!.claude, 'skills'), { recursive: true })
  symlinkSync(dotfiles, join(a!.claude, 'skills'), 'dir')
  a!.tick(10_000)
  write(join(a!.claude, 'CLAUDE.md'), 'edited on a\n')
  await a!.service.snapshot()
  await settle(a!, b!)

  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'edited on a\n')
  assert.equal(read(join(b!.claude, 'skills', 'review', 'SKILL.md')), 'review\n')
  assert.equal(read(join(dotfiles, 'review', 'SKILL.md')), 'review\n')
})

test("a take keeps this machine's own agent-state hooks and status line in Claude's settings", async () => {
  const { a, b } = machines('a', 'b')
  // Claude writes its settings with two spaces, as sync does.
  const pretty = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
  write(join(a!.claude, 'CLAUDE.md'), 'start\n')
  write(join(a!.claude, 'settings.json'), pretty({ model: 'opus', statusLine: { type: 'command', command: 'mine' } }))
  await turnOn(a!, b!)
  await settle(a!, b!)

  // B's BuildDog installed its own hooks and wrapped the status line, as it does once per run.
  const hook = { type: 'command', command: 'b-reporter', _builddog: AGENT_STATE_HOOK_TAG }
  const forwarder = {
    type: 'command',
    command: 'b-forwarder',
    _builddog: true,
    _builddogWrapped: { type: 'command', command: 'mine' },
  }
  write(
    join(b!.claude, 'settings.json'),
    JSON.stringify({ model: 'opus', statusLine: forwarder, hooks: { Stop: [{ hooks: [hook] }] } }),
  )
  await b!.service.snapshot()

  a!.tick(10_000)
  write(join(a!.claude, 'settings.json'), pretty({ model: 'sonnet', statusLine: { type: 'command', command: 'mine' } }))
  await a!.service.snapshot()
  await settle(a!, b!)

  const settings = JSON.parse(read(join(b!.claude, 'settings.json')))
  assert.equal(settings.model, 'sonnet')
  assert.deepEqual(settings.hooks, { Stop: [{ hooks: [hook] }] })
  assert.deepEqual(settings.statusLine, forwarder)
  // B's own entries are not part of its setup, so the two machines agree.
  assert.equal(itemOf(await a!.service.state()).version?.checksum, itemOf(await b!.service.state()).version?.checksum)
})

test('deleting the last file of a synced setup sticks, and the other machine deletes its copy', async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'skills', 'only', 'SKILL.md'), 'the only skill\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  assert.ok(existsSync(join(b!.claude, 'skills', 'only', 'SKILL.md')))

  a!.tick(10_000)
  rmSync(join(a!.claude, 'skills', 'only'), { recursive: true })
  await a!.service.snapshot()
  await settle(a!, b!)
  assert.equal(existsSync(join(a!.claude, 'skills', 'only', 'SKILL.md')), false)
  assert.equal(existsSync(join(b!.claude, 'skills', 'only', 'SKILL.md')), false)
  assert.equal(itemOf(await a!.service.state()).version?.checksum, itemOf(await b!.service.state()).version?.checksum)
})

test("a paired machine's check notices an edit here without anything else reading the folder first", async () => {
  const { a, b } = machines('a', 'b')
  write(join(a!.claude, 'CLAUDE.md'), 'start\n')
  await turnOn(a!, b!)
  await settle(a!, b!)
  a!.tick(10_000)
  write(join(a!.claude, 'CLAUDE.md'), 'edited on a\n')
  // Only B asks: A neither starts an agent nor opens its Settings.
  await b!.service.checkPeers()
  assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'edited on a\n')
})

test('once a paired machine takes the setup from here, this machine says so without waiting for its own check', async () => {
  recheckMs = 0
  try {
    const { a, b } = machines('a', 'b')
    write(join(a!.claude, 'CLAUDE.md'), 'from a\n')
    await turnOn(a!, b!)
    await a!.service.checkPeers()
    assert.deepEqual(itemOf(await a!.service.state()).peers, [])
    await b!.service.checkPeers()
    assert.equal(read(join(b!.claude, 'CLAUDE.md')), 'from a\n')
    let peers = itemOf(await a!.service.state()).peers
    for (let tries = 0; tries < 100 && peers.length === 0; tries += 1) {
      await new Promise((resolve) => setTimeout(resolve, 10))
      peers = itemOf(await a!.service.state()).peers
    }
    assert.deepEqual(peers, [{ machineName: 'b', same: true, newer: false }])
  } finally {
    recheckMs = null
  }
})
