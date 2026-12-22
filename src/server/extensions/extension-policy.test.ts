import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import type { ManagedPolicy } from '../../shared/policy/policy-schema'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import type { ExtensionInstallRecord } from './catalogue/catalogue-files'
import { installedExtensionRefusal, installedOrigin, policyInstallRefusal } from './extension-policy'

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

const policy = (extensions: NonNullable<ManagedPolicy['limits']>['extensions']): ManagedPolicy => ({
  version: 1,
  organization: 'Acme',
  limits: { extensions },
})

const source = {
  url: 'https://github.com/acme/board',
  ref: 'main',
} as unknown as ExtensionInstallRecord['origin']['source']
const record = (origin: ExtensionInstallRecord['origin']): ExtensionInstallRecord => ({
  origin,
  version: '1.0.0',
  commit: 'abc',
  contentHash: 'sha256',
  installedAt: 1,
})

test('only the official and community catalogues count as the catalogue', () => {
  const records = {
    'acme.official': record({ kind: 'catalogue', catalogue: 'official', source }),
    'acme.community': record({ kind: 'catalogue', catalogue: 'community', source }),
    'acme.added': record({ kind: 'catalogue', catalogue: 'added:https://example.com/c.git', source }),
    'acme.git': record({ kind: 'git', source }),
  }
  assert.equal(installedOrigin({ key: 'acme.official' }, records), 'catalogue')
  assert.equal(installedOrigin({ key: 'acme.community' }, records), 'catalogue')
  assert.equal(installedOrigin({ key: 'acme.added' }, records), 'folder')
  assert.equal(installedOrigin({ key: 'acme.git' }, records), 'folder')
  assert.equal(installedOrigin({ key: 'local.mine' }, records), 'folder')
  assert.equal(
    installedOrigin({ key: 'acme.dev', development: { order: 0, overrides: false } }, records),
    'development',
  )
})

test('an installed extension is held to the allow list, the catalogue, development and workers', () => {
  const installed = (key: string, tier: string, development?: { order: number; overrides: boolean }) =>
    ({ key, publisher: key.split('.')[0]!, extension: { tier }, ...(development ? { development } : {}) }) as never
  const records = { 'acme.board': record({ kind: 'catalogue', catalogue: 'official', source }) }
  assert.equal(installedExtensionRefusal(installed('acme.board', 'content'), records, null), null)
  assert.equal(
    installedExtensionRefusal(installed('acme.board', 'content'), records, policy({ allow: ['acme/*'] })),
    null,
  )
  assert.equal(
    installedExtensionRefusal(installed('beta.board', 'content'), records, policy({ allow: ['acme/*'] })),
    'not-allowed',
  )
  assert.equal(
    installedExtensionRefusal(installed('local.mine', 'content'), records, policy({ catalogueOnly: true })),
    'not-from-catalogue',
  )
  assert.equal(
    installedExtensionRefusal(installed('acme.board', 'worker'), records, policy({ allowWorkers: false })),
    'worker',
  )
  assert.equal(
    installedExtensionRefusal(
      installed('acme.dev', 'content', { order: 0, overrides: false }),
      records,
      policy({ allowDevelopment: false }),
    ),
    'development',
  )
})

test('an install is refused before it starts, in words that name the organisation', () => {
  assert.equal(policyInstallRefusal({ origin: 'folder' }, null), null)
  assert.match(
    policyInstallRefusal({ origin: 'catalogue' }, policy({ enabled: false })) ?? '',
    /^Acme has switched extensions off/u,
  )
  assert.match(
    policyInstallRefusal({ origin: 'folder' }, policy({ catalogueOnly: true })) ?? '',
    /only allows extensions from the BuildDog catalogue on this machine\./u,
  )
  assert.match(
    policyInstallRefusal({ origin: 'development' }, policy({ allowDevelopment: false })) ?? '',
    /development folder/u,
  )
  assert.match(
    policyInstallRefusal({ origin: 'catalogue', worker: true }, policy({ allowWorkers: false })) ?? '',
    /run their own code/u,
  )
  assert.match(
    policyInstallRefusal({ origin: 'catalogue', id: 'beta.board' }, policy({ allow: ['acme/*'] })) ?? '',
    /does not allow this extension/u,
  )
  // An install whose id is not known yet is held to the allow list once it is planned, but to the rest now.
  assert.equal(policyInstallRefusal({ origin: 'folder' }, policy({ allow: ['acme/*'] })), null)
  assert.match(
    policyInstallRefusal({ origin: 'folder' }, policy({ allow: ['acme/*'], catalogueOnly: true })) ?? '',
    /only allows extensions from the BuildDog catalogue on this machine\./u,
  )
})

test('an installed extension that the policy blocks is planned as ineligible, and nothing of it loads', async () => {
  const { planInstalledExtensions } = await import('./extension-plan')
  const installed = {
    key: 'acme.board',
    publisher: 'acme',
    moduleRoot: '/Users/dev/.builddog/extensions/acme.board',
    manifest: { id: 'acme.board', displayName: 'Board', version: 1, defaultEnabled: true, source: 'third-party' },
    extension: { tier: 'worker', contributes: { mcpTools: [], speechProviders: [], usageLimitsProviders: [] } },
    standing: { signature: 'valid', approval: { state: 'approved', fingerprint: 'f' }, verifiedFiles: {} },
  } as never
  const plan = planInstalledExtensions(
    { modules: [installed], rejected: [] },
    () => {
      throw new Error('no worker may be attached')
    },
    () => true,
  )
  assert.equal(plan.ineligible['acme.board'], 'policy_blocked')
  assert.equal(plan.approvals['acme.board'], undefined)
  assert.equal(plan.modules.length, 1)
  assert.equal(plan.modules[0]!.registerMain, undefined)
})
