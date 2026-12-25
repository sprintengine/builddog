import assert from 'node:assert/strict'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import {
  chmodSync,
  existsSync,
  readdirSync,
  readFileSync,
  renameSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { dirname, join } from 'node:path'

import { test } from 'vitest'

import { stableJson } from '../../shared/stable-json'
import { AGENT_STATE_HOOK_TAG } from '../../main/agent-state'
import { MANAGED_END, MANAGED_START } from '../../main/mcp-config-service'
import { MANAGED_SKILL_MANIFEST_FILE } from '../../main/builtin-skills'
import { STUDIO_MCP_SERVER_ID } from '../../shared/product-identity'
import { HOME_MACHINE_FILE } from './home-store'
import { isKnownItem } from './items'
import { HOME_MACHINE_REPLACED_FOLDER } from './replaced-items'
import { desktops, makeHome, synced, until } from './home-machine.test-helper'

const CLAUDE = 'claude/CLAUDE.md'
const CODEX = 'codex/AGENTS.md'

const idsOf = async (desktop: { items: { snapshot(): Promise<{ items: Map<string, unknown> }> } }) => [
  ...(await desktop.items.snapshot()).items.keys(),
]

// ── Edits ───────────────────────────────────────────────────────────────────

test('nothing syncs until a home machine is chosen, and then every desktop hears of it', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  b.write(CLAUDE, 'from b\n')
  await b.look()
  assert.deepEqual(b.asked, [])
  assert.equal((await b.service.state()).home, null)
  assert.equal((await b.service.state()).candidates.length, 3)

  assert.ok(await c.service.choose(a.environmentId))
  await until(async () => (await b.service.state()).home?.environmentId === a.environmentId)
  await until(async () => (await a.service.state()).home?.here === true)
  await synced(b)
  assert.equal(a.read(CLAUDE), 'from b\n')
})

test('an edit on one desktop reaches a third through the home machine', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  await makeHome(a, b, c)
  b.write(CLAUDE, 'from b\n')
  await synced(b)
  assert.equal(a.read(CLAUDE), 'from b\n')
  // The home machine tells the third that something changed, and it asks for what did.
  await until(() => c.read(CLAUDE) === 'from b\n')
  assert.deepEqual(b.backups(), {})
  assert.deepEqual(c.replaced, [])
})

test('edits to different files on two desktops both survive', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  a.write(CLAUDE, 'start\n')
  a.write(CODEX, 'start\n')
  await makeHome(a, b, c)
  b.write(CLAUDE, 'from b\n')
  c.write(CODEX, 'from c\n')
  await Promise.all([b.look(), c.look()])
  await synced(b, c, b)
  for (const desktop of [a, b, c]) {
    assert.equal(desktop.read(CLAUDE), 'from b\n')
    assert.equal(desktop.read(CODEX), 'from c\n')
    assert.deepEqual(desktop.backups(), {})
  }
})

test('when both changed the same file, the home machine wins and the other copy is kept', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b)
  a.write(CLAUDE, 'from home\n')
  b.write(CLAUDE, 'from b\n')
  await synced(b)
  assert.equal(a.read(CLAUDE), 'from home\n')
  assert.equal(b.read(CLAUDE), 'from home\n')
  assert.deepEqual(b.backups(), { [CLAUDE]: 'from b\n' })
  assert.equal(b.replaced.length, 1)
  assert.equal(b.replaced[0]!.homeName, 'a')
  assert.deepEqual(b.replaced[0]!.items, [{ id: 'setup/claude-code/CLAUDE.md', name: CLAUDE }])
  assert.equal(readFileSync(join(b.replaced[0]!.backupFolder, CLAUDE), 'utf8'), 'from b\n')
  // A second sync has nothing more to say.
  await synced(b)
  assert.equal(b.replaced.length, 1)
})

test('a delete travels both ways, and brings nothing back', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  a.write('claude/commands/one.md', 'one\n')
  a.write('claude/commands/two.md', 'two\n')
  // A setup that lost its last file reads as one that was emptied, so one file stays.
  a.write(CLAUDE, 'stays\n')
  await makeHome(a, b, c)
  b.remove('claude/commands/one.md')
  a.remove('claude/commands/two.md')
  await synced(b, c, b, c)
  for (const desktop of [a, b, c]) {
    assert.equal(desktop.read('claude/commands/one.md'), null)
    assert.equal(desktop.read('claude/commands/two.md'), null)
    // Nobody disagreed, so nothing is said.
    assert.deepEqual(desktop.replaced, [])
  }
  // Each desktop that a sync deleted a file on kept it first, the home machine too.
  assert.deepEqual(a.backups(), { 'claude/commands/one.md': 'one\n' })
  assert.deepEqual(b.backups(), { 'claude/commands/two.md': 'two\n' })
  assert.deepEqual(c.backups(), { 'claude/commands/one.md': 'one\n', 'claude/commands/two.md': 'two\n' })
})

test('a layout, a name and a preference that a sync deletes are kept on the desktop that it deletes them on', async () => {
  const { a, b } = desktops('a', 'b')
  a.launch.update({ machineMarks: { 'tailnet:b': { name: 'Laptop' } }, worktreeBranchPrefix: 'dev' }, 'ui')
  await makeHome(a, b)
  b.launch.update({ machineMarks: { local: null }, worktreeBranchPrefix: null }, 'ui')
  await synced(b)
  assert.deepEqual(a.launch.get().machineMarks, {})
  assert.deepEqual(JSON.parse(a.backups()['settings.json']!), {
    'name/tailnet:b': { name: 'Laptop' },
    'preference/worktreeBranchPrefix': 'dev',
  })
  assert.deepEqual(b.backups(), {})
})

test('everyday deletes push out only older deletes, and never the backup of an edit that was replaced', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  a.write('claude/commands/gone.md', 'gone\n')
  await makeHome(a, b)
  // One sync that both replaces and deletes counts as a replacement.
  a.write(CLAUDE, 'from home\n')
  a.remove('claude/commands/gone.md')
  b.write(CLAUDE, 'precious\n')
  await synced(b)
  for (let i = 0; i < 12; i += 1) {
    a.write(`claude/commands/${i}.md`, 'c\n')
    await synced(b)
    a.remove(`claude/commands/${i}.md`)
    await synced(b)
  }
  const kept = b.backups()
  assert.equal(kept[CLAUDE], 'precious\n')
  assert.equal(kept['claude/commands/gone.md'], 'gone\n')
  assert.equal(readFileSync(join(b.replaced[0]!.backupFolder, CLAUDE), 'utf8'), 'precious\n')
  assert.equal(kept['claude/commands/1.md'], undefined)
  assert.equal(kept['claude/commands/2.md'], 'c\n')
  const folders = readdirSync(join(b.dataDir, HOME_MACHINE_REPLACED_FOLDER))
  assert.equal(folders.filter((name) => name.endsWith('-deleted')).length, 10)
  assert.equal(folders.length, 11)
})

test('a delete that cannot be kept first is not made', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  a.write('claude/commands/one.md', 'one\n')
  await makeHome(a, b)
  // A file stands where the folder of backups would be made.
  writeFileSync(join(a.dataDir, HOME_MACHINE_REPLACED_FOLDER), '')
  b.remove('claude/commands/one.md')
  b.write(CLAUDE, 'from b\n')
  await b.look()
  const [waiting] = (await b.service.state()).waiting
  assert.equal(waiting?.reason, 'cannot_write')
  assert.equal(waiting?.onHome, true)
  assert.equal(a.read('claude/commands/one.md'), 'one\n')
  assert.equal(a.read(CLAUDE), 'from b\n')
})

// ── A setup that was emptied ────────────────────────────────────────────────

for (const emptied of ['the home machine', 'another desktop'] as const)
  test(`a setup folder that is emptied on ${emptied} is filled again, and deletes nothing`, async () => {
    const { a, b, c } = desktops('a', 'b', 'c')
    b.write(CLAUDE, 'mine\n')
    b.write('claude/skills/x/SKILL.md', 'skill\n')
    a.write(CODEX, 'codex\n')
    await makeHome(a, b, c)
    const one = emptied === 'the home machine' ? a : b
    one.remove('claude')
    // An edit made elsewhere meanwhile counts.
    c.write(CLAUDE, 'edited on c\n')
    await synced(...(one === a ? [c, b] : [b, c, b]))
    for (const desktop of [a, b, c]) {
      assert.equal(desktop.read(CLAUDE), 'edited on c\n')
      assert.equal(desktop.read('claude/skills/x/SKILL.md'), 'skill\n')
      assert.equal(desktop.read(CODEX), 'codex\n')
      assert.deepEqual(desktop.backups(), {})
      assert.deepEqual(desktop.replaced, [])
    }
  })

for (const switched of ['the home machine', 'another desktop'] as const)
  test(`${switched} deletes its unused folder while in the global setup, and gets it back`, async () => {
    const { a, b } = desktops('a', 'b')
    a.write(CLAUDE, 'mine\n')
    b.write('claude/commands/b.md', 'only b\n')
    await makeHome(a, b)
    const one = switched === 'the home machine' ? a : b
    one.setup = 'global'
    await a.look()
    await synced(b)
    one.remove('claude')
    one.setup = 'builddog'
    await a.look()
    await synced(b)
    for (const desktop of [a, b]) {
      assert.equal(desktop.read(CLAUDE), 'mine\n')
      assert.equal(desktop.read('claude/commands/b.md'), 'only b\n')
    }
  })

// ── Names that differ only in case ──────────────────────────────────────────

test('two files whose names differ only in case never write over each other, on either side', async () => {
  const { a, b } = desktops('a', 'b')
  const [Upper, lower] = ['claude/skills/Review/SKILL.md', 'claude/skills/review/SKILL.md']
  a.write(Upper, 'from home\n')
  b.write(lower, 'from b\n')
  await a.service.choose(a.environmentId)
  await until(async () => (await b.service.state()).home !== null)
  await b.look()
  assert.equal(a.read(Upper), 'from home\n')
  assert.equal(b.read(lower), 'from b\n')
  const { waiting, upToDate } = await b.service.state()
  assert.equal(upToDate, false)
  assert.deepEqual(
    waiting.map(({ reason, onHome, items }) => ({ reason, onHome, names: items.map((item) => item.name) })),
    [
      { reason: 'cannot_write', onHome: undefined, names: [Upper] },
      { reason: 'cannot_write', onHome: true, names: [lower] },
    ],
  )
  for (const each of waiting) for (const name of [Upper, lower]) assert.ok(each.message?.includes(name), each.message)
  // The person renames one of them, and both desktops hold both.
  renameSync(dirname(b.file(lower)), b.file('claude/skills/review-2'))
  await synced(b)
  for (const desktop of [a, b]) {
    assert.equal(desktop.read(Upper), 'from home\n')
    assert.equal(desktop.read('claude/skills/review-2/SKILL.md'), 'from b\n')
  }
})

for (const renames of ['the home machine', 'another desktop'] as const)
  test(`a file that is renamed only in case on ${renames} is renamed on the other`, async () => {
    const { a, b } = desktops('a', 'b')
    a.write('claude/skills/Review/SKILL.md', 'the skill\n')
    await makeHome(a, b)
    const [one, other] = renames === 'the home machine' ? [a, b] : [b, a]
    renameSync(one.file('claude/skills/Review'), one.file('claude/skills/review'))
    await synced(b)
    assert.deepEqual(readdirSync(other.file('claude/skills')), ['review'])
    assert.equal(other.read('claude/skills/review/SKILL.md'), 'the skill\n')
    await synced(b)
    assert.deepEqual(readdirSync(one.file('claude/skills')), ['review'])
  })

test('two new files that differ only in case are not both written', async () => {
  const { a } = desktops('a')
  await a.service.choose(a.environmentId)
  const send = (path: string, text: string) => ({
    id: `setup/claude-code/${path}`,
    base: null,
    content: { data: Buffer.from(text).toString('base64') },
  })
  const answers = await a.service.receive({
    home: a.home,
    items: [send('commands/Go.md', 'one\n'), send('commands/go.md', 'two\n')],
  })
  assert.deepEqual(
    answers!.map((answer) => answer.result),
    ['taken', 'failed'],
  )
  assert.equal(a.read('claude/commands/Go.md'), 'one\n')
})

// ── Telling the person ──────────────────────────────────────────────────────

test('what was replaced while no window was open is told once, to the first that opens', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  a.write(CODEX, 'start\n')
  await makeHome(a, b)
  b.closeWindow()
  for (const path of [CLAUDE, CODEX]) {
    a.write(path, 'from home\n')
    b.write(path, 'from b\n')
    await synced(b)
  }
  assert.equal(b.replaced.length, 0)
  const log = b.logged.filter((line) => line.includes(HOME_MACHINE_REPLACED_FOLDER))
  assert.equal(log.length, 2)
  assert.ok(log[0]!.includes(CLAUDE) && log[1]!.includes(CODEX))

  b.openWindow()
  assert.equal(b.replaced.length, 1)
  assert.equal(b.replaced[0]!.count, 2)
  assert.deepEqual(
    b.replaced[0]!.items.map((item) => item.name),
    [CLAUDE, CODEX],
  )
  // Two syncs kept a backup each, so what opens is the folder that holds both.
  assert.equal(b.replaced[0]!.backupFolder, join(b.dataDir, HOME_MACHINE_REPLACED_FOLDER))
  b.closeWindow()
  b.openWindow()
  assert.equal(b.replaced.length, 1)
})

test('edits made while the home machine is away wait, say so, and go when it is back', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b, c)
  a.away = true
  b.write(CLAUDE, 'from b\n')
  await b.look()
  const state = await b.service.state()
  assert.equal(state.upToDate, false)
  assert.equal(state.waiting[0]?.reason, 'away')
  // The screens say what to do. The words of the connection's error are for the log.
  assert.equal('message' in state.waiting[0]!, false)
  assert.deepEqual(state.waiting[0]?.items, [{ id: 'setup/claude-code/CLAUDE.md', name: CLAUDE }])
  assert.equal(c.read(CLAUDE), 'start\n')

  a.away = false
  b.service.start()
  b.reach(a)
  await until(() => a.read(CLAUDE) === 'from b\n')
  await until(() => c.read(CLAUDE) === 'from b\n')
  b.service.stop()
})

test('a home machine that answers with an older BuildDog needs an update, and is not away', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b)
  a.old = true
  b.write(CLAUDE, 'from b\n')
  await b.look()
  const state = await b.service.state()
  assert.equal(state.upToDate, false)
  assert.deepEqual(state.waiting, [
    { reason: 'needs_update', count: 1, items: [{ id: 'setup/claude-code/CLAUDE.md', name: CLAUDE }] },
  ])
  a.old = false
  await synced(b)
  assert.equal(a.read(CLAUDE), 'from b\n')
})

// ── The home machine changes ────────────────────────────────────────────────

test('another home machine is chosen, and nothing that differs is lost without a backup', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b, c)
  // The home machine breaks, and the two that are left are edited apart.
  a.away = true
  b.write(CLAUDE, 'from b\n')
  b.write('claude/commands/b.md', 'only on b\n')
  c.write(CLAUDE, 'from c\n')
  c.write('claude/commands/c.md', 'only on c\n')
  await makeHome(b, c)
  assert.equal(c.read(CLAUDE), 'from b\n')
  assert.deepEqual(c.backups(), { [CLAUDE]: 'from c\n' })
  // The old home machine comes back with an edit of its own. It hears the later choice, and follows.
  a.write(CLAUDE, 'from a\n')
  a.away = false
  a.service.start()
  a.reach(b)
  await until(async () => (await a.service.state()).home?.environmentId === b.environmentId)
  await synced(a)
  a.service.stop()
  assert.deepEqual(a.backups(), { [CLAUDE]: 'from a\n' })
  await synced(c)
  for (const desktop of [a, b, c]) {
    assert.equal(desktop.read(CLAUDE), 'from b\n')
    assert.equal(desktop.read('claude/commands/b.md'), 'only on b\n')
    assert.equal(desktop.read('claude/commands/c.md'), 'only on c\n')
  }
})

test('a choice made here is later than the one it replaces, even when that one came from a clock ahead', async () => {
  const { a, b } = desktops('a', 'b')
  const ahead = { environmentId: b.environmentId, name: 'b', chosenAt: Date.now() + 1_000_000_000 }
  assert.deepEqual(await a.service.trade(ahead), ahead)
  await a.service.choose(a.environmentId)
  await until(async () => (await b.service.state()).home?.environmentId === a.environmentId)
  assert.deepEqual((await b.service.trade(ahead))?.environmentId, a.environmentId)
})

test('a desktop that keeps its own settings neither sends nor takes, and the home machine cannot be one', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b)
  assert.equal(await a.service.setTakesPart(false), null)
  assert.equal((await b.service.setTakesPart(false))?.takesPart, false)
  b.write(CLAUDE, 'from b\n')
  a.write(CODEX, 'from home\n')
  await b.look()
  b.service.poked()
  await b.look()
  assert.equal(a.read(CLAUDE), 'start\n')
  assert.equal(b.read(CODEX), null)
  await b.service.setTakesPart(true)
  await synced(b)
  assert.equal(a.read(CLAUDE), 'from b\n')
  assert.equal(b.read(CODEX), 'from home\n')
})

// ── Going wrong part way ────────────────────────────────────────────────────

test('a take that is cut off part way is finished by the next sync, and is never taken for an edit', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b)
  // Two large files make two batches, and the connection is lost before the second.
  const big = (fill: string) => fill.repeat(5 * 1024 * 1024)
  a.write('claude/commands/one.md', big('1'))
  a.write('codex/prompts/two.md', big('2'))
  a.write(CLAUDE, 'from home\n')
  let reads = 0
  b.onAsk = (method) => {
    if (method === 'homeMachine.read' && ++reads === 2) throw new Error('the connection was lost')
  }
  await b.look()
  assert.equal((await b.service.state()).waiting[0]?.reason, 'away')
  const wrote = ['claude/commands/one.md', 'codex/prompts/two.md'].filter((path) => b.read(path) !== null)
  assert.equal(wrote.length, 1)

  b.onAsk = null
  b.asked.length = 0
  await synced(b)
  assert.equal(b.asked.includes('homeMachine.send'), false)
  assert.equal(b.read(CLAUDE), 'from home\n')
  assert.equal(b.read('claude/commands/one.md'), big('1'))
  assert.equal(b.read('codex/prompts/two.md'), big('2'))
  assert.deepEqual(b.backups(), {})
})

test('a sync that wrote the content and not the base needs no work the next time', async () => {
  const { a, b } = desktops('a', 'b')
  await makeHome(a, b)
  a.write(CLAUDE, 'from home\n')
  // As if the desktop had stopped between the two.
  b.write(CLAUDE, 'from home\n')
  b.asked.length = 0
  await synced(b)
  assert.equal(b.asked.includes('homeMachine.read'), false)
  assert.equal(b.asked.includes('homeMachine.send'), false)
})

test('an edit made here while the sync runs is not written over', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b)
  a.write(CLAUDE, 'from home\n')
  b.onAsk = (method) => {
    if (method !== 'homeMachine.read') return
    b.onAsk = null
    b.write(CLAUDE, 'from b, just now\n')
  }
  await synced(b)
  assert.equal(b.read(CLAUDE), 'from home\n')
  assert.deepEqual(b.backups(), { [CLAUDE]: 'from b, just now\n' })
})

for (const during of ['uploads.begin', 'homeMachine.read'] as const)
  test(`a setting that is changed here during ${during} is sent as well`, async () => {
    const { a, b } = desktops('a', 'b')
    await makeHome(a, b)
    // The home machine cannot reach this desktop, so nothing else tells it to sync again.
    a.scopes.set('b', [])
    a.launch.update({ cliPermissionPresets: { codex: 'bypass' } }, 'ui')
    b.launch.update({ worktreeBranchPrefix: 'dev' }, 'ui')
    b.onAsk = (method) => {
      if (method !== during) return
      b.onAsk = null
      b.launch.update({ autoCompactChats: true }, 'ui')
    }
    await synced(b)
    assert.equal(b.onAsk, null)
    assert.equal(a.launch.get().worktreeBranchPrefix, 'dev')
    assert.equal(a.launch.get().autoCompactChats, true)
    assert.deepEqual(b.launch.get().cliPermissionPresets, { codex: 'bypass' })
  })

test('two desktops that send the same file at once: one is taken, and the other keeps a backup', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b, c)
  b.write(CLAUDE, 'from b\n')
  c.write(CLAUDE, 'from c\n')
  // Both have read the home machine's list before either of them sends.
  let listed = 0
  let go: () => void = () => undefined
  const both = new Promise<void>((resolve) => (go = resolve))
  for (const desktop of [b, c])
    desktop.onAsk = async (method) => {
      if (method !== 'uploads.begin') return
      if (++listed === 2) go()
      await both
    }
  await Promise.all([b.look(), c.look()])
  await synced(b, c)
  const won = a.read(CLAUDE)!
  assert.ok(won === 'from b\n' || won === 'from c\n')
  const [winner, loser] = won === 'from b\n' ? [b, c] : [c, b]
  assert.equal(winner.read(CLAUDE), won)
  assert.equal(loser.read(CLAUDE), won)
  assert.deepEqual(winner.backups(), {})
  assert.deepEqual(loser.backups(), { [CLAUDE]: loser === b ? 'from b\n' : 'from c\n' })
})

// Root writes into a read-only folder all the same.
test.skipIf(process.platform === 'win32' || process.getuid?.() === 0)(
  'a file that cannot be written waits, and stops no other',
  async () => {
    const { a, b } = desktops('a', 'b')
    b.write('claude/commands/keep.md', 'keep\n')
    await makeHome(a, b)
    a.write('claude/commands/new.md', 'new\n')
    a.write(CLAUDE, 'from home\n')
    chmodSync(b.file('claude/commands'), 0o500)
    try {
      await b.look()
      const [waiting] = (await b.service.state()).waiting
      assert.equal(waiting?.reason, 'cannot_write')
      assert.deepEqual(waiting?.items, [{ id: 'setup/claude-code/commands/new.md', name: 'claude/commands/new.md' }])
      assert.equal(b.read(CLAUDE), 'from home\n')
    } finally {
      chmodSync(b.file('claude/commands'), 0o700)
    }
    await synced(b)
    assert.equal(b.read('claude/commands/new.md'), 'new\n')
  },
)

test.skipIf(process.platform === 'win32')('a file that cannot be read just now is not a deleted one', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  a.write('claude/commands/one.md', 'one\n')
  await makeHome(a, b)
  chmodSync(b.file(CLAUDE), 0)
  chmodSync(b.file('claude/commands'), 0)
  await synced(b)
  chmodSync(b.file(CLAUDE), 0o600)
  chmodSync(b.file('claude/commands'), 0o700)
  assert.equal(a.read(CLAUDE), 'start\n')
  assert.equal(a.read('claude/commands/one.md'), 'one\n')
  await synced(b)
  assert.equal(b.read(CLAUDE), 'start\n')
})

// ── Who may, and what may never travel ──────────────────────────────────────

test('a pairing that is not the owner’s own is never asked, and is refused when it asks', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'from home\n')
  b.scopes.set('a', ['workspace:read', 'conversation:write'])
  assert.deepEqual(
    (await b.service.state()).candidates.map((each) => each.name),
    ['b'],
  )
  assert.equal(await b.service.choose(a.environmentId), null)
  // Even when it hears the choice another way, it cannot sync.
  await a.service.choose(a.environmentId)
  await until(async () => (await b.service.state()).home !== null)
  await b.look()
  assert.equal((await b.service.state()).waiting[0]?.reason, 'not_paired')
  assert.equal(b.read(CLAUDE), null)
  assert.equal(b.asked.length, 0)
})

test('no login file, token or history can be an item, or be written as one', async () => {
  const { a, b } = desktops('a', 'b')
  const secrets = [
    'claude/.credentials.json',
    'claude/history.jsonl',
    'claude/projects/x/chat.jsonl',
    'codex/auth.json',
    'codex/sessions/one.jsonl',
    'opencode/auth.json',
    'grok/auth.json',
    'claude/skills/synced/account/SKILL.md',
  ]
  for (const path of secrets) a.write(path, `secret in ${path}`)
  a.write(
    'claude/.claude.json',
    JSON.stringify({
      oauthAccount: { token: 'a secret' },
      projects: { '/Users/dev/repo': {} },
      mcpServers: { search: { command: 'search' }, [STUDIO_MCP_SERVER_ID]: { command: 'own' } },
    }),
  )
  b.write('claude/.claude.json', JSON.stringify({ oauthAccount: { token: "b's login" } }))
  await makeHome(a, b)
  assert.deepEqual(await idsOf(a), ['setup/claude-code/.claude.json'])
  const [item] = (await a.service.read(['setup/claude-code/.claude.json']))!.items
  const sent = Buffer.from((item!.content as { data: string }).data, 'base64').toString('utf8')
  assert.deepEqual(JSON.parse(sent), { mcpServers: { search: { command: 'search' } } })
  // The other desktop keeps its own login beside the server that it took.
  assert.deepEqual(JSON.parse(b.read('claude/.claude.json')!), {
    oauthAccount: { token: "b's login" },
    mcpServers: { search: { command: 'search' } },
  })

  // Asked for by name, or sent, such a file is not one that the home machine syncs.
  const asked = ['setup/claude-code/.credentials.json', 'setup/codex/auth.json', 'setup/claude-code/skills/synced/x']
  assert.deepEqual((await a.service.read(asked))!.items, [])
  const answers = await a.service.receive({
    home: b.home,
    items: asked.map((id) => ({ id, base: null, content: { data: 'eA==' } })),
  })
  assert.deepEqual(
    answers!.map((answer) => answer.result),
    ['apart', 'apart', 'apart'],
  )
  assert.equal(a.read('codex/auth.json'), 'secret in codex/auth.json')
})

// ── One file on its own ─────────────────────────────────────────────────────

test('a setup’s paths are written with each desktop’s own home, and settle after one sync', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, `See ${a.home}/notes.md\n`)
  await makeHome(a, b)
  assert.equal(b.read(CLAUDE), `See ${b.home}/notes.md\n`)
  b.write(CLAUDE, `See ${b.home}/other.md\n`)
  await synced(b)
  assert.equal(a.read(CLAUDE), `See ${a.home}/other.md\n`)
})

test('a file that is read back differently settles after one sync, and is not sent back', async () => {
  const { a, b } = desktops('a', 'b')
  await makeHome(a, b)
  // b writes the file in its own way, so what it reads back is not what the home machine has.
  const real = b.items.apply
  b.items.apply = async (changes, from, listed) => {
    const failed = await real(changes, from, listed)
    if (changes.has('setup/claude-code/CLAUDE.md')) b.write(CLAUDE, 'from home, as b writes it\n')
    return failed
  }
  a.write(CLAUDE, 'from home\n')
  await synced(b)
  b.asked.length = 0
  await synced(b)
  await synced(b)
  assert.equal(b.asked.includes('homeMachine.send'), false)
  assert.equal(b.asked.includes('homeMachine.read'), false)
  assert.equal(a.read(CLAUDE), 'from home\n')
  // A real edit of it still travels.
  b.write(CLAUDE, 'edited on b\n')
  await synced(b)
  assert.equal(a.read(CLAUDE), 'edited on b\n')
})

test.skipIf(process.platform === 'win32')(
  'a link and a skill that BuildDog copied in stay on their desktop',
  async () => {
    const { a, b } = desktops('a', 'b')
    a.write('claude/skills/review/SKILL.md', 'from home\n')
    a.write('claude/skills/shared/SKILL.md', 'from home\n')
    a.write('claude/skills/own/SKILL.md', "the person's\n")
    b.write('dotfiles/shared/SKILL.md', "b's dotfiles\n")
    b.write('claude/skills/own/SKILL.md', "BuildDog's copy\n")
    b.write(`claude/skills/own/${MANAGED_SKILL_MANIFEST_FILE}`, JSON.stringify({ source: 'builddog-builtin' }))
    symlinkSync(b.file('dotfiles/shared'), b.file('claude/skills/shared'))
    await makeHome(a, b)
    assert.equal(b.read('claude/skills/review/SKILL.md'), 'from home\n')
    assert.equal(b.read('dotfiles/shared/SKILL.md'), "b's dotfiles\n")
    assert.equal(b.read('claude/skills/own/SKILL.md'), "BuildDog's copy\n")
    assert.equal(a.read('claude/skills/shared/SKILL.md'), 'from home\n')
    assert.equal(a.read('claude/skills/own/SKILL.md'), "the person's\n")
    // A file that becomes a link was not deleted.
    b.write('dotfiles/review/SKILL.md', "b's dotfiles\n")
    b.remove('claude/skills/review')
    symlinkSync(b.file('dotfiles/review'), b.file('claude/skills/review'))
    await synced(b)
    assert.equal(a.read('claude/skills/review/SKILL.md'), 'from home\n')
  },
)

test('deleting a shaped file takes out what is synced and leaves this machine’s own parts', async () => {
  const { a, b } = desktops('a', 'b')
  a.write('codex/config.toml', 'model = "one"\n')
  a.write(CODEX, 'stays\n')
  b.write('codex/config.toml', '[projects."/Users/dev/repo"]\ntrust_level = "trusted"\n')
  await makeHome(a, b)
  assert.match(b.read('codex/config.toml')!, /model = "one"/u)
  assert.match(b.read('codex/config.toml')!, /trust_level/u)
  a.remove('codex/config.toml')
  await synced(b)
  assert.doesNotMatch(b.read('codex/config.toml')!, /model/u)
  assert.match(b.read('codex/config.toml')!, /trust_level/u)
})

test('BuildDog’s own hooks, status line, MCP server and plugin records stay on each desktop', async () => {
  const { a, b } = desktops('a', 'b')
  const pretty = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`
  const mine = { type: 'command', command: 'mine' }
  a.write('claude/settings.json', pretty({ model: 'opus', statusLine: mine, enabledPlugins: { 'review@tools': true } }))
  a.write('claude/plugins/installed_plugins.json', '{"plugins":{}}')
  a.write(
    'codex/config.toml',
    ['model = "one"', '', MANAGED_START, `[mcp_servers.${STUDIO_MCP_SERVER_ID}]`, MANAGED_END, ''].join('\n'),
  )
  await makeHome(a, b)
  assert.equal(b.read('claude/plugins/installed_plugins.json'), null)
  assert.equal(b.read('codex/config.toml')!.includes(MANAGED_START), false)
  // b's BuildDog installs its hooks and wraps the status line, as it does once in each run.
  const hook = { type: 'command', command: 'b-reporter', _builddog: AGENT_STATE_HOOK_TAG }
  const forwarder = { type: 'command', command: 'b-forwarder', _builddog: true, _builddogWrapped: mine }
  b.write(
    'claude/settings.json',
    JSON.stringify({
      model: 'opus',
      enabledPlugins: { 'review@tools': true },
      statusLine: forwarder,
      hooks: { Stop: [{ hooks: [hook] }] },
    }),
  )
  a.write(
    'claude/settings.json',
    pretty({ model: 'sonnet', statusLine: mine, enabledPlugins: { 'review@tools': true } }),
  )
  await synced(b)
  const settings = JSON.parse(b.read('claude/settings.json')!) as Record<string, unknown>
  assert.equal(settings.model, 'sonnet')
  assert.deepEqual(settings.hooks, { Stop: [{ hooks: [hook] }] })
  assert.deepEqual(settings.statusLine, forwarder)
  assert.doesNotMatch(a.read('claude/settings.json')!, /b-reporter|b-forwarder/u)
})

test.skipIf(process.platform === 'win32')(
  'the executable bit travels, is never cleared, and is no change of its own',
  async () => {
    const { a, b } = desktops('a', 'b')
    a.write('claude/hooks/check.sh', 'one\n')
    await makeHome(a, b)
    const mode = () => statSync(b.file('claude/hooks/check.sh')).mode & 0o111
    assert.equal(mode(), 0)
    chmodSync(b.file('claude/hooks/check.sh'), 0o755)
    b.asked.length = 0
    await synced(b)
    assert.equal(b.asked.includes('homeMachine.send'), false)
    a.write('claude/hooks/check.sh', 'two\n')
    await synced(b)
    assert.equal(b.read('claude/hooks/check.sh'), 'two\n')
    assert.equal(mode(), 0o111)
  },
)

test('a temporary file that a killed server left on either desktop is no item', async () => {
  const { a, b } = desktops('a', 'b')
  const leftover = 'claude/commands/.f1165.md.4242.0b8f6c1e-7d2a-4c55-9a43-1f2e3d4c5b6a.tmp'
  a.write(CLAUDE, 'from home\n')
  a.write(leftover, 'half')
  await makeHome(a, b)
  assert.equal(b.read(CLAUDE), 'from home\n')
  assert.equal(b.read(leftover), null)
  b.write(leftover, 'other half')
  await synced(b)
  assert.equal(a.read(leftover), 'half')
  assert.equal(isKnownItem(`setup/claude-code/${leftover.slice('claude/'.length)}`), false)
})

test('Claude’s download of the account’s skills does not count towards the limit', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'from home\n')
  a.write('claude/skills/synced/account/big.bin', Buffer.alloc(9 * 1024 * 1024, 1))
  await makeHome(a, b)
  assert.equal(b.read(CLAUDE), 'from home\n')
  assert.equal(b.read('claude/skills/synced/account/big.bin'), null)
})

test('the global folders are never written', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'from home\n')
  await makeHome(a, b)
  assert.equal(existsSync(join(b.home, '.claude')), false)
  assert.deepEqual(readdirSync(b.home), ['.builddog'])
})

// ── What a desktop does not cover ───────────────────────────────────────────

for (const stops of ['the follower', 'the home machine'] as const) {
  test(`${stops} stops covering a setup and covers it again, and nothing is deleted`, async () => {
    const { a, b } = desktops('a', 'b')
    const one = stops === 'the follower' ? b : a
    const other = one === a ? b : a
    a.write(CLAUDE, 'start\n')
    a.write('claude/commands/one.md', 'one\n')
    await makeHome(a, b)
    // The setup grows past the limit.
    const big = 'claude/commands/big.md'
    one.write(big, Buffer.alloc(9 * 1024 * 1024, 65))
    await a.look()
    await b.look()
    const [waiting] = (await b.service.state()).waiting
    assert.equal(waiting?.reason, 'too_large')
    assert.equal(waiting?.onHome, stops === 'the home machine' ? true : undefined)
    assert.equal(other.read(CLAUDE), 'start\n')
    // Then the machine's agents use the global folders, and both are edited meanwhile.
    one.remove(big)
    one.setup = 'global'
    await a.look()
    await synced(b)
    other.write(CLAUDE, 'edited while apart\n')
    other.remove('claude/commands/one.md')
    one.write(CODEX, 'new while apart\n')
    await a.look()
    await synced(b)
    for (const desktop of [a, b]) assert.ok(desktop.read(CLAUDE))
    assert.equal(one.read('claude/commands/one.md'), 'one\n')
    assert.equal(other.read(CODEX), null)

    one.setup = 'builddog'
    await a.look()
    await synced(b)
    for (const desktop of [a, b]) {
      assert.equal(desktop.read(CLAUDE), 'edited while apart\n')
      assert.equal(desktop.read(CODEX), 'new while apart\n')
      // This one the person did delete.
      assert.equal(desktop.read('claude/commands/one.md'), null)
    }
    assert.deepEqual(one.backups(), { 'claude/commands/one.md': 'one\n' })
    assert.deepEqual(other.backups(), {})
  })
}

// ── Names, layouts and preferences ──────────────────────────────────────────

test('names, layouts and preferences sync, each on its own', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  await makeHome(a, b, c)
  // Each desktop calls itself `local` and the others by their tailnet names.
  a.launch.update({ machineMarks: { local: { name: 'Desk' } }, worktreeBranchPrefix: 'dev' }, 'ui')
  b.launch.update({ machineMarks: { 'tailnet:c': { name: 'Laptop' } }, autoCompactChats: true }, 'ui')
  b.launch.update({ cliRuntimes: { codex: { command: '/Users/dev/bin/codex', models: ['one'] } } }, 'ui')
  b.launch.update({ machineMarks: { 'wsl:Ubuntu': { name: 'Linux' } } }, 'ui')
  b.textGeneration.set({ enabled: false, engine: null, writingStyle: b.textGeneration.get().writingStyle })
  b.settledChats.set({ ...b.settledChats.get(), autoSettleAfterDays: 9 })
  b.autoResume = false
  await synced(b, c)
  assert.deepEqual(b.launch.get().machineMarks['tailnet:a'], { name: 'Desk' })
  assert.deepEqual(c.launch.get().machineMarks, { local: { name: 'Laptop' }, 'tailnet:a': { name: 'Desk' } })
  assert.deepEqual(a.launch.get().machineMarks, { local: { name: 'Desk' }, 'tailnet:c': { name: 'Laptop' } })
  for (const desktop of [a, b, c]) {
    assert.equal(desktop.launch.get().worktreeBranchPrefix, 'dev')
    assert.equal(desktop.launch.get().autoCompactChats, true)
    assert.deepEqual(desktop.launch.get().cliRuntimes.codex?.models, ['one'])
    assert.equal(desktop.textGeneration.get().enabled, false)
    assert.equal(desktop.settledChats.get().autoSettleAfterDays, 9)
    assert.equal(desktop.autoResume, false)
    assert.deepEqual(desktop.backups(), {})
  }
  // A CLI's command is a path on one machine.
  assert.equal(a.launch.get().cliRuntimes.codex?.command, '')
})

test('the last agent used stays on its desktop', async () => {
  const { a, b } = desktops('a', 'b')
  a.launch.update({ lastSelectedCli: 'codex' }, 'ui')
  await makeHome(a, b)
  b.launch.update({ lastSelectedCli: 'grok' }, 'ui')
  await synced(b)
  assert.equal(a.launch.get().lastSelectedCli, 'codex')
  assert.equal(b.launch.get().lastSelectedCli, 'grok')
  assert.deepEqual(b.replaced, [])
})

test('a setting that is put back to its default is reset on the other desktops', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  a.settledChats.set({ ...a.settledChats.get(), autoSettleAfterDays: 9 })
  a.launch.update({ worktreeBranchPrefix: 'dev' }, 'ui')
  await makeHome(a, b, c)
  assert.equal(c.settledChats.get().autoSettleAfterDays, 9)
  const fallback = desktops('fresh').fresh.settledChats.get().autoSettleAfterDays
  b.settledChats.set({ ...b.settledChats.get(), autoSettleAfterDays: fallback })
  b.launch.update({ worktreeBranchPrefix: null }, 'ui')
  await synced(b, c)
  for (const desktop of [a, b, c]) {
    assert.equal(desktop.settledChats.get().autoSettleAfterDays, fallback)
    assert.equal(desktop.launch.get().worktreeBranchPrefix, null)
  }
})

test('a desktop that joins at the defaults takes the settings, and one that chose otherwise keeps a backup', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  a.launch.update({ worktreeBranchPrefix: 'home' }, 'ui')
  c.launch.update({ worktreeBranchPrefix: 'c', machineMarks: { 'tailnet:a': { name: 'Old' } } }, 'ui')
  a.launch.update({ machineMarks: { local: { name: 'Desk' } } }, 'ui')
  await makeHome(a, b, c)
  assert.equal(b.launch.get().worktreeBranchPrefix, 'home')
  assert.deepEqual(b.backups(), {})
  assert.equal(c.launch.get().worktreeBranchPrefix, 'home')
  assert.deepEqual(JSON.parse(c.backups()['settings.json']!), {
    'name/tailnet:a': { name: 'Old' },
    'preference/worktreeBranchPrefix': 'c',
  })
  assert.deepEqual(c.replaced[0]!.items.map((item) => item.name).sort(), ['Branch prefix', 'Name of Desk'])
})

test('a changed setting syncs by itself, and one that is not synced asks nothing', async () => {
  const { a, b, c } = desktops('a', 'b', 'c')
  await makeHome(a, b, c)
  for (const desktop of [a, b, c]) desktop.service.start()
  await until(async () => (await b.service.state()).upToDate && (await c.service.state()).upToDate)
  await b.look()
  await b.look()
  b.launch.update({ worktreeBranchPrefix: 'dev' }, 'ui')
  await until(() => c.launch.get().worktreeBranchPrefix === 'dev')
  a.launch.update({ worktreeBranchPrefix: 'home' }, 'ui')
  await until(() => b.launch.get().worktreeBranchPrefix === 'home')
  await until(() => c.launch.get().worktreeBranchPrefix === 'home')
  await new Promise((resolve) => setTimeout(resolve, 100))
  b.asked.length = 0
  b.launch.update({ projectUse: { folderPath: '/Users/dev/repo', at: 5 } }, 'ui')
  await new Promise((resolve) => setTimeout(resolve, 100))
  assert.deepEqual(b.asked, [])
  for (const desktop of [a, b, c]) desktop.service.stop()
})

test('names wait until the tailnet has said this machine’s own', async () => {
  const { a, b } = desktops('a', 'b')
  b.tailnetName = null
  a.launch.update({ machineMarks: { 'tailnet:b': { name: 'Laptop' } } }, 'ui')
  await makeHome(a, b)
  assert.deepEqual(b.launch.get().machineMarks, {})
  assert.deepEqual(a.launch.get().machineMarks, { 'tailnet:b': { name: 'Laptop' } })
  b.tailnetName = 'b'
  await synced(b)
  assert.deepEqual(b.launch.get().machineMarks, { local: { name: 'Laptop' } })
})

test('content that this build cannot read is left waiting, and is not taken for a delete', async () => {
  const { a, b } = desktops('a', 'b')
  const id = 'layout/abc'
  await makeHome(a, b)
  const snapshot = a.items.snapshot
  a.items.snapshot = async (only) => {
    const read = await snapshot(only)
    const value = { name: 'New', layout: { newer: true } }
    return { ...read, items: read.items.set(id, { checksum: 'f'.repeat(64), bytes: 1, content: () => ({ value }) }) }
  }
  await b.look()
  const [waiting] = (await b.service.state()).waiting
  assert.equal(waiting?.reason, 'cannot_write')
  assert.deepEqual(waiting?.items, [{ id, name: 'Layout “New”' }])
})

test('the record on disk names every item once, and is read back by the next run', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b)
  const record = JSON.parse(readFileSync(join(b.dataDir, HOME_MACHINE_FILE), 'utf8')) as { bases: object }
  assert.deepEqual(Object.keys(record.bases), ['setup/claude-code/CLAUDE.md'])
  assert.doesNotMatch(stableJson(record), /start/u)
  const kept = JSON.parse(readFileSync(join(a.dataDir, HOME_MACHINE_FILE), 'utf8')) as { bases: object }
  assert.deepEqual(kept.bases, {})
})

const homeMachineOff = { version: 1, organization: 'Acme', limits: { homeMachine: { enabled: false } } } as const

test('a policy that switches the home machine off stops every sync, and the choice works again without it', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b)
  setMachinePolicyForTests({ state: 'managed', policy: homeMachineOff, fingerprint: 'test' } as Parameters<
    typeof setMachinePolicyForTests
  >[0])
  try {
    a.asked.length = 0
    b.asked.length = 0
    a.write(CLAUDE, 'changed at home\n')
    for (const each of [a, b]) {
      // Starting, being reached, a changed setting, a poke and a launch each ask for a sync.
      each.service.start()
      each.reach(each === a ? b : a)
      each.launch.update({ branchPrefix: `${each.name}/` } as never, 'ui')
      each.service.poked()
      await each.look()
      await new Promise((resolve) => setTimeout(resolve, 20))
      each.service.stop()
      assert.deepEqual(each.asked, [])
    }
    assert.equal(b.read(CLAUDE), 'start\n')
    const state = await b.service.state()
    assert.equal(state.home?.environmentId, a.environmentId)
    assert.equal(state.takesPart, true)
    assert.equal(state.upToDate, false)
    assert.deepEqual(state.waiting, [])
    assert.match(state.notAllowed ?? '', /^Acme has turned off sharing settings/u)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
  assert.equal((await b.service.state()).notAllowed, undefined)
})

test('a home machine whose own policy switches it off is asked for nothing, and is said to be why', async () => {
  const { a, b } = desktops('a', 'b')
  await makeHome(a, b)
  a.policy = { organization: 'Acme', fingerprint: 'test', document: homeMachineOff }
  b.write(CLAUDE, 'mine\n')
  b.asked.length = 0
  await b.look()
  assert.deepEqual(b.asked, [])
  const [waiting] = (await b.service.state()).waiting
  assert.equal(waiting?.reason, 'away')
  assert.equal(waiting?.message, 'Acme doesn’t let a share settings with your other computers.')
  assert.equal(waiting?.count, 1)
  a.policy = undefined
  await synced(b)
  assert.equal(a.read(CLAUDE), 'mine\n')
})

test('a policy that forbids asking the home machine is said in its words', async () => {
  const { a, b } = desktops('a', 'b')
  a.write(CLAUDE, 'start\n')
  await makeHome(a, b)
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { remoteControl: { enabled: false } } },
    fingerprint: 'test',
  } as Parameters<typeof setMachinePolicyForTests>[0])
  try {
    // The mesh refuses every ask under the policy, as it does for a machine that is away.
    a.away = true
    await b.look()
    const [waiting] = (await b.service.state()).waiting
    assert.equal(waiting?.reason, 'away')
    assert.match(waiting?.message ?? '', /^Acme has turned off remote control/u)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})
