import assert from 'node:assert/strict'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test, vi } from 'vitest'

import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import type { AgentConfigContext } from '../platform/agent-config-dirs'
import {
  AGENT_SETUP_IMPORT_FILE,
  createAgentSetupImportService,
  type RecentChatSession,
} from './agent-setup-import-service'

// A machine under a temporary folder: a home with the person's global
// folders, and a data folder. Nothing here touches the real home folder.

const ID = '6f1d2c3b-0000-4000-8000-1234567890ab'

function write(path: string, text: string): void {
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, text)
}

function machine(options: {
  earlierUse: boolean
  setup?: AgentSetupMode
  hostKind?: 'local' | 'wsl' | 'ssh'
  sessions?: RecentChatSession[] | (() => Promise<RecentChatSession[]>)
}) {
  const root = mkdtempSync(join(tmpdir(), 'setup-import-service-'))
  const homeDir = join(root, 'home')
  const dataDir = join(root, 'data')
  write(join(homeDir, '.claude', 'CLAUDE.md'), 'Be brief.\n')
  const own = join(homeDir, '.builddog', 'agents', 'claude')
  let setup: AgentSetupMode = options.setup ?? 'builddog'
  const start = () => {
    const service = createAgentSetupImportService({
      dataDir: () => dataDir,
      earlierUse: () => options.earlierUse,
      ...(options.hostKind ? { hostKind: options.hostKind } : {}),
      recentSessions: async () =>
        typeof options.sessions === 'function' ? options.sessions() : (options.sessions ?? []),
      context: (chosen?: AgentSetupMode): AgentConfigContext => ({
        home: homeDir,
        env: {},
        platform: process.platform,
        setup: chosen ?? setup,
      }),
    })
    service.start()
    return service
  }
  const record = () =>
    JSON.parse(readFileSync(join(dataDir, AGENT_SETUP_IMPORT_FILE), 'utf8')) as Record<string, unknown>
  return { homeDir, dataDir, own, start, record, setSetup: (next: AgentSetupMode) => (setup = next) }
}

test('an upgrade imports by itself, with the last week of chats, and only once', async () => {
  const m = machine({ earlierUse: true, sessions: [{ cli: 'claude-code', sessionId: ID }] })
  write(join(m.homeDir, '.claude', 'projects', 'p', `${ID}.jsonl`), '{}\n')
  const first = m.start()
  await first.whenReady()
  assert.equal(readFileSync(join(m.own, 'CLAUDE.md'), 'utf8'), 'Be brief.\n')
  await vi.waitFor(() => assert.ok(existsSync(join(m.own, 'projects', 'p', `${ID}.jsonl`))))
  assert.equal(m.record().state, 'done')
  assert.deepEqual(m.record().runtimes, ['claude'])
  assert.deepEqual(await first.offer(), { state: 'done', runtimes: [] })

  // A later start imports nothing again, and the offer cannot be taken.
  writeFileSync(join(m.homeDir, '.claude', 'CLAUDE.md'), 'Changed.\n')
  const second = m.start()
  await second.whenReady()
  assert.equal(readFileSync(join(m.own, 'CLAUDE.md'), 'utf8'), 'Be brief.\n')
  const refused = await second.bringOver(['claude'])
  assert.equal(refused.ok, false)
  assert.equal(readFileSync(join(m.own, 'CLAUDE.md'), 'utf8'), 'Be brief.\n')
})

test('a new install waits for the first-run answer, which is final even when it picks nothing', async () => {
  const m = machine({ earlierUse: false })
  const service = m.start()
  await service.whenReady()
  assert.equal(m.record().state, 'offered')
  assert.equal(existsSync(m.own), false)

  const offer = await service.offer()
  assert.equal(offer.state, 'offered')
  assert.deepEqual(
    offer.runtimes.map((entry) => [entry.runtime, entry.folder, entry.holds.instructions]),
    [['claude', '~/.claude', 'CLAUDE.md']],
  )

  assert.deepEqual(await service.bringOver([]), { ok: true, imported: [] })
  assert.equal(m.record().state, 'done')
  assert.equal(existsSync(join(m.own, 'CLAUDE.md')), false)
  assert.equal((await service.bringOver(['claude'])).ok, false)

  // A restart with chats by then is still not an upgrade: the answer stands.
  const again = machine({ earlierUse: true })
  write(join(again.dataDir, AGENT_SETUP_IMPORT_FILE), JSON.stringify({ version: 1, state: 'offered', at: 1 }))
  await again.start().whenReady()
  assert.equal(existsSync(join(again.own, 'CLAUDE.md')), false)
})

test('a new WSL or SSH machine imports by itself, since no first-run screen asks it', async () => {
  for (const hostKind of ['wsl', 'ssh'] as const) {
    const m = machine({ earlierUse: false, hostKind })
    const service = m.start()
    await service.whenReady()
    assert.equal(readFileSync(join(m.own, 'CLAUDE.md'), 'utf8'), 'Be brief.\n', hostKind)
    assert.equal(m.record().state, 'done')
    assert.deepEqual(await service.offer(), { state: 'done', runtimes: [] })
  }
})

test('a WSL or SSH machine that an earlier build left waiting on the offer imports at its next start', async () => {
  const m = machine({ earlierUse: false, hostKind: 'ssh' })
  write(join(m.dataDir, AGENT_SETUP_IMPORT_FILE), JSON.stringify({ version: 1, state: 'offered', at: 1 }))
  write(join(m.own, 'CLAUDE.md'), 'Written here since.\n')
  write(join(m.homeDir, '.claude', 'agents', 'helper.md'), 'Help.\n')
  await m.start().whenReady()
  assert.equal(m.record().state, 'done')
  // Nothing that BuildDog's folder holds is overwritten; the rest comes over.
  assert.equal(readFileSync(join(m.own, 'CLAUDE.md'), 'utf8'), 'Written here since.\n')
  assert.equal(readFileSync(join(m.own, 'agents', 'helper.md'), 'utf8'), 'Help.\n')

  // This machine's own new install still waits for its first-run screen.
  const local = machine({ earlierUse: false, hostKind: 'local' })
  await local.start().whenReady()
  assert.equal(local.record().state, 'offered')
  assert.equal(existsSync(local.own), false)
})

test('the first-run answer imports the runtimes picked', async () => {
  const m = machine({ earlierUse: false })
  const service = m.start()
  assert.deepEqual(await service.bringOver(['claude', 'not-a-runtime']), { ok: true, imported: ['claude'] })
  assert.equal(readFileSync(join(m.own, 'CLAUDE.md'), 'utf8'), 'Be brief.\n')
})

test('a machine in global mode imports nothing, on an upgrade or when asked, and still offers what a switch would bring', async () => {
  const upgraded = machine({ earlierUse: true, setup: 'global' })
  await upgraded.start().whenReady()
  assert.equal(upgraded.record().state, 'done')
  assert.equal(existsSync(upgraded.own), false)

  const fresh = machine({ earlierUse: false, setup: 'global' })
  const service = fresh.start()
  assert.deepEqual(
    (await service.offer()).runtimes.map((row) => row.runtime),
    ['claude'],
  )
  assert.equal((await service.bringOver(['claude'])).ok, false)
})

test('an older chat’s session is copied the first time that it resumes, in its own setup only', async () => {
  const m = machine({ earlierUse: false })
  const service = m.start()
  write(join(m.homeDir, '.claude', 'projects', 'p', `${ID}.jsonl`), '{}\n')
  await service.beforeAgentStart({ cli: 'claude-code', sessionId: ID, setup: 'global' })
  assert.equal(existsSync(join(m.own, 'projects')), false)
  await service.beforeAgentStart({ cli: 'claude-agent', sessionId: ID, setup: 'builddog' })
  assert.ok(existsSync(join(m.own, 'projects', 'p', `${ID}.jsonl`)))
  // A plain start, or a CLI with no folder, has nothing to copy.
  await service.beforeAgentStart({ cli: 'generic-shell', sessionId: ID, setup: 'builddog' })
  await service.beforeAgentStart({ cli: 'codex', setup: 'builddog' })
})

test('agents wait for the setup, not for the week of transcripts', async () => {
  let release: (sessions: RecentChatSession[]) => void = () => undefined
  const listed = new Promise<RecentChatSession[]>((resolve) => (release = resolve))
  const m = machine({ earlierUse: true, sessions: () => listed })
  write(join(m.homeDir, '.claude', 'projects', 'p', `${ID}.jsonl`), '{}\n')
  const service = m.start()
  await service.whenReady()
  assert.equal(m.record().state, 'done')
  assert.equal(existsSync(join(m.own, 'projects')), false)
  release([{ cli: 'claude-code', sessionId: ID }])
  await vi.waitFor(() => assert.ok(existsSync(join(m.own, 'projects', 'p', `${ID}.jsonl`))))
})

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'an upgrade that fails part way is tried again at the next start, and never offers the first-run screen',
  async () => {
    const m = machine({ earlierUse: true })
    const locked = join(m.homeDir, '.claude', 'agents', 'helper.md')
    write(locked, 'Help.\n')
    chmodSync(locked, 0o000)
    const first = m.start()
    await first.whenReady()
    assert.equal(m.record().state, 'retry')
    assert.deepEqual(await first.offer(), { state: 'done', runtimes: [] })
    assert.equal(readFileSync(join(m.own, 'CLAUDE.md'), 'utf8'), 'Be brief.\n')

    // The next start fills in the gap and keeps what came over the first time.
    chmodSync(locked, 0o644)
    writeFileSync(join(m.own, 'CLAUDE.md'), 'Edited in BuildDog.\n')
    await m.start().whenReady()
    assert.equal(m.record().state, 'done')
    assert.equal(readFileSync(join(m.own, 'agents', 'helper.md'), 'utf8'), 'Help.\n')
    assert.equal(readFileSync(join(m.own, 'CLAUDE.md'), 'utf8'), 'Edited in BuildDog.\n')
  },
)

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a first-run answer that fails part way is tried again at the next start',
  async () => {
    const m = machine({ earlierUse: false })
    const locked = join(m.homeDir, '.claude', 'agents', 'helper.md')
    write(locked, 'Help.\n')
    chmodSync(locked, 0o000)
    const service = m.start()
    assert.deepEqual(await service.bringOver(['claude']), { ok: true, imported: ['claude'] })
    assert.deepEqual(m.record().state, 'retry')
    assert.deepEqual(await service.offer(), { state: 'done', runtimes: [] })
    assert.equal((await service.bringOver(['claude'])).ok, false)

    chmodSync(locked, 0o644)
    await m.start().whenReady()
    assert.equal(m.record().state, 'done')
    assert.equal(readFileSync(join(m.own, 'agents', 'helper.md'), 'utf8'), 'Help.\n')
  },
)

test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a failure that never goes away is tried once more, and then left',
  async () => {
    const m = machine({ earlierUse: true })
    const locked = join(m.homeDir, '.claude', 'agents', 'helper.md')
    write(locked, 'Help.\n')
    chmodSync(locked, 0o000)
    await m.start().whenReady()
    await m.start().whenReady()
    assert.equal(m.record().state, 'done')

    // What the person removes from BuildDog's folder afterwards stays removed.
    rmSync(join(m.own, 'CLAUDE.md'))
    await m.start().whenReady()
    assert.equal(existsSync(join(m.own, 'CLAUDE.md')), false)
  },
)
