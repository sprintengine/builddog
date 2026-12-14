import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, test } from 'vitest'

import { BUILDDOG_EXTENSION_VERSION } from '../../../packages/extension-sdk/src/extension-manifest'
import { extensionAccess, devFolderApprovalFingerprint, type ExtensionApprovalRecord } from './extension-approvals'
import { approvalOf } from './extension-approvals.test-helper'
import type { ExtensionStandingContext } from './module-signature'
import { discoverUserModulesSync } from './user-module-registry'
import { resolveDevFolder } from './extension-dev-folders'

// Development folders: loaded where they are, after the installed extensions,
// in the order they were registered; approved as they are, whatever they ask
// for (owner ruling 2026-12-13); and an approval given to a folder never
// approves the installed extension under its key.

const made: string[] = []
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempDir(): string {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'se-dev-folders-')))
  made.push(dir)
  return dir
}

function writeExtension(folder: string, id: string, over: Record<string, unknown> = {}): void {
  mkdirSync(join(folder, 'src'), { recursive: true })
  writeFileSync(
    join(folder, 'extension.json'),
    JSON.stringify({
      manifestVersion: 1,
      id,
      version: '1.0.0',
      engines: { studio: `>=${BUILDDOG_EXTENSION_VERSION}` },
      tier: 'ui',
      name: id,
      permissions: [],
      contributes: { panels: [{ id: 'p', title: 'P', entry: 'src/panel.ts' }] },
      ...over,
    }),
  )
  writeFileSync(
    join(folder, 'src', 'panel.ts'),
    'export function mount(root: HTMLElement) { root.textContent = "1" }\n',
  )
}

function devRecord(folder: string, permissions: string[] = []): ExtensionApprovalRecord {
  const access = extensionAccess(
    {
      permissions,
      tier: 'ui',
      contributes: { mcpTools: [], commands: [], customEditors: [], hooks: [], mcpServers: [] },
    } as never,
    {},
  )
  return { fingerprint: devFolderApprovalFingerprint(access, folder), access, devFolder: folder }
}

test('development folders load after every installed extension, in the order they were registered', () => {
  const root = tempDir()
  writeExtension(join(root, 'local.zeta'), 'zeta')
  writeExtension(join(root, 'local.alpha'), 'alpha')
  const second = join(tempDir(), 'b')
  const first = join(tempDir(), 'a')
  writeExtension(second, 'beta')
  writeExtension(first, 'omega')
  const ctx: ExtensionStandingContext = { approvals: new Map(), devFolders: [second, first] }
  const { modules } = discoverUserModulesSync(root, ctx)
  assert.deepEqual(
    modules.map((module) => module.key),
    ['local.alpha', 'local.zeta', 'local.beta', 'local.omega'],
  )
  assert.deepEqual(
    modules.map((module) => module.development?.order ?? null),
    [null, null, 0, 1],
  )
})

test('a development folder with an installed extension’s key stands in for it at once', () => {
  const root = tempDir()
  const installed = join(root, 'local.notes')
  writeExtension(installed, 'notes')
  const folder = join(tempDir(), 'notes')
  const again = join(tempDir(), 'notes-copy')
  writeExtension(folder, 'notes')
  writeExtension(again, 'notes')
  // Registered by anyone, an agent included, with the installed one approved and nothing for the folder.
  const registered = discoverUserModulesSync(root, {
    approvals: new Map([['local.notes', approvalOf(installed)]]),
    devFolders: [folder, again],
  })
  assert.equal(registered.modules.length, 1)
  assert.equal(registered.modules[0]!.moduleRoot, folder)
  assert.deepEqual(registered.modules[0]!.development, { order: 0, overrides: true })
  assert.equal(registered.modules[0]!.standing.approval.state, 'approved')
  assert.equal(registered.rejected.length, 1)
  assert.match(registered.rejected[0]!.issues[0]!.message, /already the development folder/)
})

test('a development folder’s approval does not approve the installed extension once the folder is taken out', () => {
  const root = tempDir()
  const installed = join(root, 'local.notes')
  writeExtension(installed, 'notes')
  const folder = join(tempDir(), 'notes')
  writeExtension(folder, 'notes')
  const lent = discoverUserModulesSync(root, {
    approvals: new Map([['local.notes', devRecord(folder)]]),
    devFolders: [],
  })
  assert.equal(lent.modules[0]!.standing.approval.state, 'pending')
})

test('every development folder is approved as it is, with or without a record from before', () => {
  const root = tempDir()
  const folder = join(tempDir(), 'notes')
  const other = join(tempDir(), 'other')
  writeExtension(folder, 'notes')
  writeExtension(other, 'notes')
  const fresh = discoverUserModulesSync(root, { approvals: new Map(), devFolders: [folder] }).modules[0]!
  assert.deepEqual(fresh.standing.approval, { state: 'approved', fingerprint: devRecord(folder).fingerprint })
  const approvedBefore = discoverUserModulesSync(root, {
    approvals: new Map([['local.notes', devRecord(folder)]]),
    devFolders: [folder],
  }).modules[0]!
  assert.deepEqual(approvedBefore.standing.approval, { state: 'approved', fingerprint: devRecord(folder).fingerprint })
  // A record for another folder is not what approves it, and does not stop it either.
  const elsewhere = discoverUserModulesSync(root, {
    approvals: new Map([['local.notes', devRecord(folder)]]),
    devFolders: [other],
  }).modules[0]!
  assert.deepEqual(elsewhere.standing.approval, { state: 'approved', fingerprint: devRecord(other).fingerprint })
})

test('a folder swapped for a link since it was registered is not loaded; nor is one inside Studio’s folders', () => {
  const root = tempDir()
  const parent = tempDir()
  const folder = join(parent, 'notes')
  writeExtension(folder, 'notes')
  const elsewhere = join(tempDir(), 'elsewhere')
  writeExtension(elsewhere, 'notes')
  const ctx: ExtensionStandingContext = {
    approvals: new Map([['local.notes', devRecord(folder)]]),
    devFolders: [folder],
  }
  assert.equal(discoverUserModulesSync(root, ctx).modules[0]!.standing.approval.state, 'approved')
  rmSync(folder, { recursive: true })
  symlinkSync(elsewhere, folder)
  const swapped = discoverUserModulesSync(root, ctx)
  assert.equal(swapped.modules.length, 0)
  assert.match(swapped.rejected[0]!.issues[0]!.message, /now leads to/)
  const dataDir = tempDir()
  const inData = join(dataDir, 'notes')
  writeExtension(inData, 'notes')
  const inside = discoverUserModulesSync(root, { approvals: new Map(), devFolders: [inData], dataDir })
  assert.equal(inside.modules.length, 0)
  assert.match(inside.rejected[0]!.issues[0]!.message, /keeps for itself/)
  assert.equal(resolveDevFolder(inData, [root, dataDir]).ok, false)
  assert.equal(resolveDevFolder(elsewhere, [root, dataDir]).ok, true)
})

test('a save stays approved, and one that asks for more is approved under a new fingerprint', () => {
  const root = tempDir()
  const folder = join(tempDir(), 'notes')
  writeExtension(folder, 'notes', { permissions: ['storage:own'] })
  const ctx: ExtensionStandingContext = {
    approvals: new Map([['local.notes', devRecord(folder, ['storage:own'])]]),
    devFolders: [folder],
  }
  const before = discoverUserModulesSync(root, ctx).modules[0]!.standing
  assert.deepEqual(before.approval, { state: 'approved', fingerprint: devRecord(folder, ['storage:own']).fingerprint })
  writeFileSync(
    join(folder, 'src', 'panel.ts'),
    'export function mount(root: HTMLElement) { root.textContent = "2" }\n',
  )
  const saved = discoverUserModulesSync(root, ctx).modules[0]!.standing
  assert.deepEqual(saved.approval, before.approval, 'its code is the working copy')
  assert.notEqual(saved.contentDigest, before.contentDigest, 'and its identity moved, so it loads again')
  writeExtension(folder, 'notes', { permissions: ['storage:own', 'workspace:read'] })
  const grown = discoverUserModulesSync(root, ctx).modules[0]!.standing.approval
  assert.deepEqual(grown, {
    state: 'approved',
    fingerprint: devRecord(folder, ['storage:own', 'workspace:read']).fingerprint,
  })
})

test('an installed extension’s files changed on disk still wait for the person', () => {
  const root = tempDir()
  const installed = join(root, 'local.notes')
  writeExtension(installed, 'notes')
  const ctx: ExtensionStandingContext = { approvals: new Map([['local.notes', approvalOf(installed)]]) }
  assert.equal(discoverUserModulesSync(root, ctx).modules[0]!.standing.approval.state, 'approved')
  writeFileSync(join(installed, 'src', 'panel.ts'), 'export function mount() { /* changed */ }\n')
  assert.equal(discoverUserModulesSync(root, ctx).modules[0]!.standing.approval.state, 'pending')
})

test('a development folder leaves out node_modules, .git and dotted folders, and links', () => {
  const root = tempDir()
  const folder = join(tempDir(), 'notes')
  writeExtension(folder, 'notes')
  mkdirSync(join(folder, 'node_modules', 'x'), { recursive: true })
  writeFileSync(join(folder, 'node_modules', 'x', 'index.js'), '')
  mkdirSync(join(folder, '.sprintengine', 'shots'), { recursive: true })
  writeFileSync(join(folder, '.sprintengine', 'shots', 'a.png'), '')
  const { modules } = discoverUserModulesSync(root, { approvals: new Map(), devFolders: [folder] })
  assert.deepEqual(Object.keys(modules[0]!.standing.verifiedFiles ?? {}).sort(), ['extension.json', 'src/panel.ts'])
})
