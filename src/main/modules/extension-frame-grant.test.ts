import { keepTestApprovalsIn } from '../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test, vi } from 'vitest'

import { ownerInvoker } from '../module-host/extension-invocation'
import { writeModuleOverrides } from '../module-host/enablement-store'
import { createMainKernel } from '../module-host/main-host'
import * as serviceTokens from '../module-host/service-tokens'
import { createExtensionApprovalReader, writeExtensionApproval, type ExtensionAccess } from './extension-approvals'
import { writeKillListCache } from '../../server/extensions/catalogue/catalogue-files'
import {
  __setFolderWatchForTest,
  createExtensionFrameGrant,
  pinExtensionFrame,
  type ExtensionFrameStanding,
} from './extension-frame-grant'
import { extensionContentSync } from './module-signature'

// Every file read and every folder hash, counted, so a test can show what a call costs.
const { counted, countingFs } = vi.hoisted(() => {
  const counted = { reads: 0, hashes: 0 }
  const countingFs = async (importOriginal: () => Promise<typeof import('node:fs')>) => {
    const actual = await importOriginal()
    const readFileSync = ((...args: Parameters<typeof actual.readFileSync>) => {
      counted.reads += 1
      return actual.readFileSync(...args)
    }) as typeof actual.readFileSync
    return { ...actual, readFileSync, default: { ...actual, readFileSync } }
  }
  return { counted, countingFs }
})
vi.mock('node:fs', countingFs)
vi.mock('fs', countingFs)
vi.mock('./module-signature', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./module-signature')>()
  return {
    ...actual,
    extensionContentSync: (...args: Parameters<typeof actual.extensionContentSync>) => {
      counted.hashes += 1
      return actual.extensionContentSync(...args)
    },
  }
})

// A frame's calls are judged by the approvals and switches as they stand now,
// pinned to what was approved when its document was built: an extension
// installed and approved during the session is served without a restart, one
// switched off or uninstalled is refused at the next call, and a frame drawn
// before its extension's access grew uses none of the new access.

const dirs: string[] = []
afterEach(() => {
  vi.useRealTimers()
  __setFolderWatchForTest()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const V1 = '1'.repeat(64)
const V2 = '2'.repeat(64)

const access = (over: Partial<ExtensionAccess> = {}): ExtensionAccess => ({
  permissions: ['backlog:read'],
  tier: 'ui',
  worker: false,
  background: false,
  tools: {},
  actions: [],
  editors: [],
  hooks: [],
  localServers: [],
  ...over,
})

/**
 * How each extension stands, as the server's discovery would read it: every
 * key asked about is installed, runnable, at 1.0.0, unless a test says
 * otherwise.
 */
function standings(dataDir: string) {
  const moduleRoot = join(dataDir, 'extensions', 'installed')
  mkdirSync(moduleRoot, { recursive: true })
  writeFileSync(join(moduleRoot, 'extension.json'), '{}')
  const overrides = new Map<string, ExtensionFrameStanding | undefined>()
  const content = extensionContentSync(moduleRoot)
  const runnable: ExtensionFrameStanding = {
    runnable: true,
    version: '1.0.0',
    moduleRoot,
    contentDigest: content.ok ? content.fingerprint : undefined,
    development: false,
  }
  return {
    moduleRoot,
    set: (moduleId: string, standing: Partial<ExtensionFrameStanding> | undefined) =>
      overrides.set(moduleId, standing && { ...runnable, ...standing }),
    standing: (moduleId: string): ExtensionFrameStanding | undefined =>
      overrides.has(moduleId) ? overrides.get(moduleId) : runnable,
  }
}

function setup() {
  const dataDir = mkdtempSync(join(tmpdir(), 'frame-grant-'))
  keepTestApprovalsIn(dataDir)
  dirs.push(dataDir)
  const discovered = standings(dataDir)
  const kernel = createMainKernel({
    // The kernel started knowing no extension at all.
    resolveModuleManifest: () => undefined,
    resolveFrameGrant: createExtensionFrameGrant({
      approvals: createExtensionApprovalReader(dataDir),
      dataDir,
      standing: discovered.standing,
      refresh: () => undefined,
    }),
  })
  const created: unknown[] = []
  kernel.hostFor('@host').provideService(
    serviceTokens.BacklogModuleServiceToken,
    () =>
      ({
        getLocation: async (moduleId: string) => ({ ok: true, location: { root: moduleId } }),
        create: async (...args: unknown[]) => {
          created.push(args)
          return { ok: true }
        },
      }) as never,
  )
  const call = (frame: string, method = 'backlog.location', params: unknown = { workspaceId: 'ws' }) =>
    kernel.callFrameMethod({
      moduleId: 'local.fresh',
      frame,
      method,
      params,
      clientId: 'c',
      commandId: 'k',
      invoker: ownerInvoker(),
    })
  return { dataDir, call, created, discovered }
}

test('an extension approved after the kernel started is served at once, and refused once switched off or forgotten', async () => {
  const { dataDir, call } = setup()
  assert.equal((await call(V1)).ok, false, 'not installed and approved yet')

  await writeExtensionApproval(dataDir, 'local.fresh', { fingerprint: 'sha256-a', access: access() })
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  assert.deepEqual(await call(V1), { ok: true, result: { ok: true, location: { root: 'local.fresh' } } })

  await writeModuleOverrides(dataDir, { 'local.fresh': false })
  const off = await call(V1)
  assert.equal(!off.ok && off.code, 'approval_required')

  await writeModuleOverrides(dataDir, {})
  await writeExtensionApproval(dataDir, 'local.fresh', null)
  const gone = await call(V1)
  assert.equal(!gone.ok && gone.code, 'approval_required')
})

test('a frame drawn before an update that asks for more is refused the new permission, and drawn again', async () => {
  const { dataDir, call } = setup()
  await writeExtensionApproval(dataDir, 'local.fresh', { fingerprint: 'sha256-v1', access: access() })
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  const create = { workspaceId: 'ws', input: { title: 'x' } }
  const before = await call(V1, 'backlog.create', create)
  assert.equal(!before.ok && before.code, 'not_permitted', 'version 1 was not approved to write the Backlog')

  // Version 2 asks for backlog:operate too, and the person approves it while version 1's frame is open.
  await writeExtensionApproval(dataDir, 'local.fresh', {
    fingerprint: 'sha256-v2',
    access: access({ permissions: ['backlog:operate', 'backlog:read'] }),
  })
  const old = await call(V1, 'backlog.create', create)
  assert.equal(!old.ok && old.code, 'frame_outdated', 'the old frame uses none of the new access')
  assert.equal((await call(V1)).ok, false, 'nor anything else: it is drawn again')

  // The frame drawn from version 2 has it.
  pinExtensionFrame(V2, 'local.fresh', ['backlog:operate', 'backlog:read'])
  assert.deepEqual(await call(V2, 'backlog.create', create), { ok: true, result: { ok: true } })
  // A document this server does not know is drawn again too.
  const unknown = await call('3'.repeat(64))
  assert.equal(!unknown.ok && unknown.code, 'frame_outdated')
})

test('an approval that shrank holds an older frame to what is left', async () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'frame-grant-'))
  keepTestApprovalsIn(dataDir)
  dirs.push(dataDir)
  const grant = createExtensionFrameGrant({
    approvals: createExtensionApprovalReader(dataDir),
    dataDir,
    standing: standings(dataDir).standing,
    refresh: () => undefined,
  })
  pinExtensionFrame(V1, 'local.ui', ['backlog:read', 'storage:own'])
  await writeExtensionApproval(dataDir, 'local.ui', { fingerprint: 'sha256-a', access: access() })
  assert.deepEqual(grant('local.ui', V1), { grant: ['backlog:read'], outdated: false })
  assert.deepEqual(grant('local.other', V1), null, 'not approved')
  await writeExtensionApproval(dataDir, 'local.other', { fingerprint: 'sha256-b', access: access() })
  assert.deepEqual(grant('local.other', V1), { grant: [], outdated: true }, 'another extension’s document')
  await writeExtensionApproval(dataDir, 'local.plain', {
    fingerprint: 'sha256-c',
    access: access({ tier: 'declarative', permissions: [] }),
  })
  assert.equal(grant('local.plain', V1), null, 'no surfaces')
  assert.equal(grant('backlog', V1), null, 'one of the app’s own modules is not an extension')
})

test('a frame kept open is refused at its next call once its extension is killed, and nothing it asked for happens', async () => {
  const { dataDir, call, created } = setup()
  await writeExtensionApproval(dataDir, 'local.fresh', {
    fingerprint: 'sha256-a',
    access: access({ permissions: ['backlog:operate', 'backlog:read'] }),
  })
  pinExtensionFrame(V1, 'local.fresh', ['backlog:operate', 'backlog:read'])
  const create = { workspaceId: 'ws', input: { title: 'x' } }
  assert.deepEqual(await call(V1, 'backlog.create', create), { ok: true, result: { ok: true } })
  assert.equal(created.length, 1)

  // The kill list names its version. The approval stays on record, and the
  // discovery has not heard yet: the call is refused all the same.
  await writeKillListCache(dataDir, {
    killListVersion: 1,
    generatedAt: '2026-11-24T00:00:00.000Z',
    extensions: [{ id: 'local.fresh', versions: ['1.0.0'], reason: 'It sends your files away.' }],
  })
  const killed = await call(V1, 'backlog.create', create)
  assert.equal(!killed.ok && killed.code, 'approval_required')
  assert.equal(created.length, 1, 'the replayed call had no effect')

  // Taken off the list, it runs again, but the frame drawn before is drawn again first.
  await writeKillListCache(dataDir, { killListVersion: 1, generatedAt: '2026-11-24T01:00:00.000Z', extensions: [] })
  const again = await call(V1, 'backlog.create', create)
  assert.equal(!again.ok && again.code, 'frame_outdated')
  assert.equal(created.length, 1)
})

test('a frame is refused once its extension no longer runs as approved, or its folder is gone', async () => {
  const { dataDir, call, created, discovered } = setup()
  await writeExtensionApproval(dataDir, 'local.fresh', { fingerprint: 'sha256-a', access: access() })
  const create = { workspaceId: 'ws', input: { title: 'x' } }

  // Its files changed under its approval, or its signature no longer holds: not runnable.
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  discovered.set('local.fresh', { runnable: false })
  assert.equal((await call(V1)).ok, false)

  // No folder holds it any more.
  discovered.set('local.fresh', undefined)
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  assert.equal((await call(V1)).ok, false)

  // The discovery still lists it, but its folder was removed under it.
  discovered.set('local.fresh', {})
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  assert.equal((await call(V1)).ok, true)
  rmSync(discovered.moduleRoot, { recursive: true, force: true })
  const gone = await call(V1, 'backlog.create', create)
  assert.equal(gone.ok, false)
  assert.equal(created.length, 0)
})

/** A grant read straight, with no kernel around it, and how often it asked discovery to read a folder again. */
function bareGrant() {
  const dataDir = mkdtempSync(join(tmpdir(), 'frame-grant-'))
  keepTestApprovalsIn(dataDir)
  dirs.push(dataDir)
  const discovered = standings(dataDir)
  const refreshed: string[] = []
  const grant = createExtensionFrameGrant({
    approvals: createExtensionApprovalReader(dataDir),
    dataDir,
    standing: discovered.standing,
    refresh: (moduleId) => void refreshed.push(moduleId),
  })
  return { dataDir, grant, discovered, refreshed }
}

const served = { grant: ['backlog:read'], outdated: false }

/** A watch on folders that the test drives itself: `change(root)` is a change heard in that folder. */
function fakeFolderWatch() {
  const heard = new Map<string, () => void>()
  __setFolderWatchForTest(() => (root, changed) => {
    heard.set(root, changed)
    return () => void heard.delete(root)
  })
  return {
    watching: (root: string) => heard.has(root),
    change: (root: string) => heard.get(root)?.(),
  }
}

test('a panel that calls the host every half second for a minute reads no file and hashes no folder between the checks', async () => {
  fakeFolderWatch()
  const { dataDir, grant } = bareGrant()
  await writeExtensionApproval(dataDir, 'local.fresh', { fingerprint: 'sha256-a', access: access() })
  await writeKillListCache(dataDir, { killListVersion: 1, generatedAt: '2026-11-24T00:00:00.000Z', extensions: [] })
  await writeModuleOverrides(dataDir, { 'local.other': false })
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  vi.useFakeTimers({ toFake: ['Date'] })
  const start = Date.now()
  const before = { ...counted }
  const since = () => ({ reads: counted.reads - before.reads, hashes: counted.hashes - before.hashes })
  assert.deepEqual(grant('local.fresh', V1), served)
  const first = since()
  for (let call = 1; call < 120; call += 1) {
    vi.setSystemTime(start + call * 500)
    assert.deepEqual(grant('local.fresh', V1), served)
    if (call === 3) assert.deepEqual(since(), first, 'nothing before the watch is two seconds old')
    if (call === 4) assert.equal(since().hashes, 2, 'the hash that shows the new watch saw no change')
    if (call === 63) assert.equal(since().hashes, 2, 'nothing for thirty seconds after it')
  }
  const all = since()
  console.info(`120 calls over 60 seconds: ${all.reads} file reads and ${all.hashes} folder hashes`)
  assert.equal(all.hashes, 3, 'the folder is hashed at the first call, at two seconds and at thirty-two seconds')
  assert.equal(all.reads - first.reads, 2, 'and the one file in it is the only file read again')
})

test('a kill and a switch written while a panel polls apply at its very next call', async () => {
  const { dataDir, grant } = bareGrant()
  await writeExtensionApproval(dataDir, 'local.fresh', { fingerprint: 'sha256-a', access: access() })
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  assert.deepEqual(grant('local.fresh', V1), served)

  await writeModuleOverrides(dataDir, { 'local.fresh': false })
  assert.equal(grant('local.fresh', V1), null, 'switched off')
  await writeModuleOverrides(dataDir, { 'local.fresh': true })
  assert.deepEqual(grant('local.fresh', V1), served, 'switched on again')

  await writeKillListCache(dataDir, {
    killListVersion: 1,
    generatedAt: '2026-11-24T00:00:00.000Z',
    extensions: [{ id: 'local.fresh', versions: ['1.0.0'], reason: 'It sends your files away.' }],
  })
  assert.equal(grant('local.fresh', V1), null, 'killed')

  // A person who edits the switches by hand is heard at the next call too.
  await writeKillListCache(dataDir, { killListVersion: 1, generatedAt: '2026-11-24T01:00:00.000Z', extensions: [] })
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  assert.deepEqual(grant('local.fresh', V1), served)
  writeFileSync(join(dataDir, 'module-enablement.json'), JSON.stringify({ 'local.fresh': false }))
  assert.equal(grant('local.fresh', V1), null, 'switched off by hand')
})

test('a change that the folder’s watch hears is judged again after two seconds, as it always was', async () => {
  const watch = fakeFolderWatch()
  const { dataDir, grant, discovered, refreshed } = bareGrant()
  await writeExtensionApproval(dataDir, 'local.fresh', { fingerprint: 'sha256-a', access: access() })
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  vi.useFakeTimers({ toFake: ['Date'] })
  const start = Date.now()
  assert.deepEqual(grant('local.fresh', V1), served)
  assert.equal(watch.watching(discovered.moduleRoot), true)

  writeFileSync(join(discovered.moduleRoot, 'index.js'), 'export {}')
  watch.change(discovered.moduleRoot)
  vi.setSystemTime(start + 1_900)
  assert.deepEqual(grant('local.fresh', V1), served, 'a match is trusted for two seconds, as before')
  assert.deepEqual(refreshed, [])
  vi.setSystemTime(start + 2_000)
  assert.equal(grant('local.fresh', V1), null, 'its files no longer match what discovery judged')
  assert.deepEqual(refreshed, ['local.fresh'], 'discovery was asked to read the folder again')
})

test('a change made before a new watch has started is caught after two seconds, as it always was', async () => {
  fakeFolderWatch()
  const { dataDir, grant, discovered, refreshed } = bareGrant()
  await writeExtensionApproval(dataDir, 'local.fresh', { fingerprint: 'sha256-a', access: access() })
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  vi.useFakeTimers({ toFake: ['Date'] })
  const start = Date.now()
  assert.deepEqual(grant('local.fresh', V1), served)

  // The watch is made, but it hears nothing of this change.
  writeFileSync(join(discovered.moduleRoot, 'index.js'), 'export {}')
  vi.setSystemTime(start + 2_000)
  assert.equal(grant('local.fresh', V1), null)
  assert.deepEqual(refreshed, ['local.fresh'])
})

test('a change that a started watch misses is caught within thirty seconds', async () => {
  fakeFolderWatch()
  const { dataDir, grant, discovered, refreshed } = bareGrant()
  await writeExtensionApproval(dataDir, 'local.fresh', { fingerprint: 'sha256-a', access: access() })
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  vi.useFakeTimers({ toFake: ['Date'] })
  const start = Date.now()
  assert.deepEqual(grant('local.fresh', V1), served)
  vi.setSystemTime(start + 2_000)
  assert.deepEqual(grant('local.fresh', V1), served, 'the watch is old enough to be trusted from here')

  writeFileSync(join(discovered.moduleRoot, 'index.js'), 'export {}')
  vi.setSystemTime(start + 31_900)
  assert.deepEqual(grant('local.fresh', V1), served)
  vi.setSystemTime(start + 32_000)
  assert.equal(grant('local.fresh', V1), null)
  assert.deepEqual(refreshed, ['local.fresh'])
})

test('with no watch on the folder, its digest is taken again every two seconds', async () => {
  __setFolderWatchForTest(() => null)
  const { dataDir, grant, discovered, refreshed } = bareGrant()
  await writeExtensionApproval(dataDir, 'local.fresh', { fingerprint: 'sha256-a', access: access() })
  pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
  vi.useFakeTimers({ toFake: ['Date'] })
  const start = Date.now()
  assert.deepEqual(grant('local.fresh', V1), served)

  writeFileSync(join(discovered.moduleRoot, 'index.js'), 'export {}')
  vi.setSystemTime(start + 2_000)
  assert.equal(grant('local.fresh', V1), null)
  assert.deepEqual(refreshed, ['local.fresh'])
})

test.runIf(process.platform === 'darwin')(
  'the system’s watch on the folder hears a file changed in it',
  async () => {
    let heard = 0
    __setFolderWatchForTest(
      (system) => (root, changed, failed) =>
        system(
          root,
          () => {
            heard += 1
            changed()
          },
          failed,
        ),
    )
    const { dataDir, grant, discovered, refreshed } = bareGrant()
    const root = discovered.moduleRoot
    await writeExtensionApproval(dataDir, 'local.fresh', { fingerprint: 'sha256-a', access: access() })
    pinExtensionFrame(V1, 'local.fresh', ['backlog:read'])
    assert.deepEqual(grant('local.fresh', V1), served)
    const until = async (done: () => boolean, touch?: () => void) => {
      for (let tries = 0; tries < 500 && !done(); tries += 1) {
        touch?.()
        await new Promise((resolve) => setTimeout(resolve, 20))
      }
      assert.ok(done(), 'the watch heard the folder')
    }

    // The system starts its watch a moment after it is asked to: a probe file
    // is written until the watch is heard, so the change below cannot fall in
    // that moment.
    let probe = 0
    await until(
      () => heard > 0,
      () => writeFileSync(join(root, 'probe.txt'), String((probe += 1))),
    )
    const probed = extensionContentSync(root)
    discovered.set('local.fresh', { contentDigest: probed.ok ? probed.fingerprint : undefined })
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(Date.now() + 2_000)
    assert.deepEqual(grant('local.fresh', V1), served, 'judged again with the probe in the folder')
    const judged = Date.now()

    heard = 0
    writeFileSync(join(root, 'index.js'), 'export {}')
    await until(() => heard > 0)
    vi.setSystemTime(judged + 2_000)
    assert.equal(grant('local.fresh', V1), null, 'its files no longer match what discovery judged')
    assert.deepEqual(refreshed, ['local.fresh'])
  },
  20_000,
)
