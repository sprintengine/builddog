import assert from 'node:assert/strict'
import { mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test, vi } from 'vitest'

// Every walk that digests an extension's files, counted.
const digested = vi.hoisted(() => ({ walks: 0 }))
vi.mock('../../../packages/extension-sdk/src/module-files', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../../packages/extension-sdk/src/module-files')>()
  return {
    ...original,
    computeModuleFileDigestsSync: (...args: Parameters<typeof original.computeModuleFileDigestsSync>) => {
      digested.walks += 1
      return original.computeModuleFileDigestsSync(...args)
    },
  }
})

import { keepTestApprovalsIn } from '../../../tests/studio-database'
import { extensionManifest, HELLO_MOUNT_SOURCE, writeExtensionFolder } from '../../../tests/extension-folder'
import { createExtensionDiscovery, type ExtensionDiscovery } from '../../server/extensions/extension-discovery'
import { writeKillListCache } from '../../server/extensions/catalogue/catalogue-files'
import { writeExtensionApproval } from './extension-approvals'
import { approvalOf } from './extension-approvals.test-helper'
import { createModuleLifecycle } from './module-lifecycle'
import { createModuleRegistryMirror } from './registry-mirror'
import { NO_EXTENSION_RUN } from './third-party-module-view'

// The lifecycle's reads look extensions up in one discovery, the server's,
// which digests every file once per change: a read after no change digests
// nothing, every kind of change is seen by the next read, and a file that
// changed is never served under the digest that was approved.

function deck(id: string, door = HELLO_MOUNT_SOURCE) {
  return {
    manifest: extensionManifest({
      id,
      tier: 'ui',
      main: undefined,
      contributes: {
        doors: [{ id: 'door', title: 'Door', entry: 'dist/door.js' }],
        settings: [{ key: 'level', title: 'Level', type: 'string', default: 'low' }],
      },
    }),
    files: { 'dist/door.js': door, 'dist/parts/deep/more.js': 'export const more = 1\n' },
  }
}

async function setUp(discoveryOf?: (root: string, dataDir: string) => ExtensionDiscovery) {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'lifecycle-discovery-')))
  keepTestApprovalsIn(dataDir)
  const root = join(dataDir, 'modules')
  const folder = writeExtensionFolder(join(root, 'local.deck'), deck('deck'))
  await writeExtensionApproval(dataDir, 'local.deck', approvalOf(folder))
  const discovery = discoveryOf?.(root, dataDir) ?? createExtensionDiscovery({ moduleRoot: () => root, dataDir })
  const lifecycle = createModuleLifecycle({
    dataDir,
    moduleRoot: () => root,
    view: () => null,
    applyEnablement: async () => ({ ok: true }),
    // As the server does: the windows hear of it, and the shared discovery is read again.
    changed: () => discovery.invalidate(),
    run: () => NO_EXTENSION_RUN,
    registry: createModuleRegistryMirror(),
    discovery,
  })
  await lifecycle.reproject()
  const door = () => lifecycle.frame({ moduleId: 'local.deck', point: 'doors', id: 'door' })
  const offered = async () => (await lifecycle.contributions()).extensions.map((extension) => extension.id)
  const approval = async (key: string) =>
    (await lifecycle.installed()).modules.find((view) => view.manifest.id === key)?.approval.state
  return { dataDir, root, folder, discovery, lifecycle, door, offered, approval }
}

test('a read after no change digests no file', async () => {
  const { lifecycle, door } = await setUp()
  assert.ok((await door()).ok, 'the first read digests the folder once')
  digested.walks = 0
  assert.ok((await door()).ok)
  assert.ok((await lifecycle.settings('local.deck')).ok)
  assert.deepEqual((await lifecycle.setSetting('local.deck', 'level', 'high')).ok, true)
  assert.equal((await lifecycle.contributions()).extensions.length, 1)
  assert.equal((await lifecycle.installed()).modules.length, 1)
  assert.deepEqual(await lifecycle.devFolders(), [])
  assert.equal(digested.walks, 0)
})

test('each kind of change is seen by the next read', async () => {
  const { dataDir, root, folder, discovery, lifecycle, door, offered, approval } = await setUp()
  assert.deepEqual(await offered(), ['local.deck'])

  // Installed from a folder: listed at once, waiting for the person.
  const source = writeExtensionFolder(join(dataDir, 'src', 'notes'), deck('notes'))
  assert.ok((await lifecycle.install(source)).ok)
  assert.equal(await approval('local.notes'), 'pending')

  // Approved: offered to the windows.
  const pending = (await lifecycle.installed()).modules.find((view) => view.manifest.id === 'local.notes')!
  assert.ok(pending.approval.state === 'pending')
  assert.deepEqual(await lifecycle.approve('local.notes', pending.approval.fingerprint), { ok: true })
  assert.deepEqual(await offered(), ['local.deck', 'local.notes'])

  // Updated with new code that asks for no more: the approval carries, and the new revision is offered.
  const before = (await lifecycle.contributions()).extensions.find((entry) => entry.id === 'local.notes')!.revision
  writeFileSync(join(source, 'dist', 'door.js'), "export function mount(root) { root.textContent = 'Two' }\n")
  assert.ok((await lifecycle.install(source)).ok)
  const after = (await lifecycle.contributions()).extensions.find((entry) => entry.id === 'local.notes')!.revision
  assert.notEqual(after, before)

  // Uninstalled: gone from every read.
  assert.ok((await lifecycle.uninstall('local.notes')).ok)
  assert.deepEqual(await offered(), ['local.deck'])

  // Switched off: not drawn (the switch is read on every request).
  await lifecycle.setEnabled('local.deck', false)
  assert.equal((await door()).ok, false)
  await lifecycle.setEnabled('local.deck', null)
  assert.ok((await door()).ok)

  // The approval taken away by a path other than the lifecycle's own: not drawn.
  await writeExtensionApproval(dataDir, 'local.deck', null)
  assert.equal((await door()).ok, false)
  await writeExtensionApproval(dataDir, 'local.deck', approvalOf(folder))
  assert.ok((await door()).ok)

  // Its version on the kill list.
  await writeKillListCache(dataDir, {
    killListVersion: 1,
    generatedAt: '2026-11-24T00:00:00.000Z',
    extensions: [{ id: 'local.deck', versions: ['1.0.0'], reason: 'It sends your files away.' }],
  })
  assert.equal((await door()).ok, false)
  assert.ok((await lifecycle.installed()).modules[0]?.killed)
  await writeKillListCache(dataDir, { killListVersion: 1, generatedAt: '2026-11-24T01:00:00.000Z', extensions: [] })
  assert.ok((await door()).ok)

  // A file deep in the installed folder edited by hand, which no watcher hears: it waits for the person again.
  writeFileSync(join(folder, 'dist', 'parts', 'deep', 'more.js'), 'export const more = 2\n')
  assert.equal(await approval('local.deck'), 'pending')
  assert.deepEqual(await offered(), [])
  assert.equal((await door()).ok, false)
  writeFileSync(join(folder, 'dist', 'parts', 'deep', 'more.js'), 'export const more = 1\n')
  assert.equal(await approval('local.deck'), 'approved', 'the same bytes again are what was approved')

  // A development folder registered: listed, and waiting for the person.
  const work = realpathSync(mkdtempSync(join(tmpdir(), 'lifecycle-discovery-work-')))
  const dev = writeExtensionFolder(join(work, 'draft'), deck('draft'))
  const loaded = await lifecycle.devLoad(dev)
  assert.ok(loaded.ok)
  assert.deepEqual(
    (await lifecycle.devFolders()).map((entry) => entry.moduleId),
    ['local.draft'],
  )
  assert.ok(loaded.approval.state === 'pending')
  assert.deepEqual(await lifecycle.approve('local.draft', loaded.approval.fingerprint), { ok: true })
  const revision = async () =>
    (await lifecycle.contributions()).extensions.find((entry) => entry.id === 'local.draft')?.revision

  // A save in it, heard by the watcher (`folderChanged`) or not heard at all: the next read has it.
  const first = await revision()
  assert.ok(first)
  writeFileSync(join(dev, 'dist', 'door.js'), "export function mount(root) { root.textContent = 'Saved' }\n")
  discovery.folderChanged(dev)
  const heard = await revision()
  assert.notEqual(heard, first)
  writeFileSync(join(dev, 'dist', 'more.js'), 'export const added = 1\n')
  assert.notEqual(await revision(), heard)

  // Removed: gone.
  assert.ok((await lifecycle.devUnload({ path: dev })).ok)
  assert.deepEqual(await lifecycle.devFolders(), [])
  assert.equal(await revision(), undefined)
  assert.ok(root)
})

test('a file changed on disk is not served under the old digest, even by a discovery that never heard of it', async () => {
  // A discovery that is never read again: the worst a missed change can leave behind.
  const { folder, door } = await setUp((root, dataDir) => {
    const real = createExtensionDiscovery({ moduleRoot: () => root, dataDir })
    return { current: () => real.current(), folderChanged: () => undefined, invalidate: () => undefined }
  })
  assert.ok((await door()).ok)
  writeFileSync(join(folder, 'dist', 'door.js'), "export function mount(root) { root.textContent = 'Not this' }\n")
  const refused = await door()
  assert.equal(refused.ok, false, 'the entry is held to the bytes that were approved')
})
