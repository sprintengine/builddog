import assert from 'node:assert/strict'
import { test } from 'vitest'

import { canonicalPolicyJson, validateManagedPolicy } from './policy-validate'

const full = {
  version: 1,
  organization: 'Acme',
  supportUrl: 'https://it.example.com/builddog',
  settings: { checkCliVersions: { value: false, locked: true } },
  limits: {
    updates: { enabled: true, feedUrl: 'https://updates.example.com/builddog/', allowNightly: false },
    feeds: {
      skillSources: { enabled: false },
      modelManifest: { url: 'https://mirror.example.com/models.json' },
      marketplace: { enabled: false },
      extensionCatalogue: { url: 'https://mirror.example.com/catalogue/' },
    },
    extensions: {
      enabled: true,
      allow: ['acme/*', 'sprintengine.canvas'],
      catalogueOnly: true,
      allowDevelopment: false,
      allowWorkers: false,
      autoUpdate: false,
    },
    remoteControl: { enabled: false },
    containers: { enabled: false },
    browser: { enabled: false },
    agents: {
      allow: ['claude-code', 'codex'],
      env: { 'claude-code': { CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'eu-west-1' } },
      maxPermissionMode: 'auto',
    },
    agentTelemetry: { enabled: false },
  },
}

test('a policy that uses every key is valid', () => {
  const result = validateManagedPolicy(full)
  assert.equal(result.ok, true)
})

test('the smallest policy names its version and its organisation', () => {
  assert.equal(validateManagedPolicy({ version: 1, organization: 'Acme' }).ok, true)
  const result = validateManagedPolicy({ version: 1 })
  assert.equal(result.ok, false)
  assert.deepEqual(
    !result.ok && result.issues.map((issue) => issue.path),
    ['organization'],
  )
})

test('a key that this build does not know is refused rather than skipped', () => {
  const result = validateManagedPolicy({ version: 1, organization: 'Acme', limits: { teleport: { enabled: false } } })
  assert.equal(result.ok, false)
  assert.deepEqual(!result.ok && result.issues.map((issue) => issue.path), ['limits.teleport'])
})

test('a newer version is refused before anything else is judged', () => {
  const result = validateManagedPolicy({ version: 2, organization: 'Acme', limits: { teleport: true } })
  assert.equal(result.ok, false)
  assert.equal(!result.ok && result.newerVersion, 2)
  assert.deepEqual(!result.ok && result.issues.map((issue) => issue.path), ['version'])
})

test('a version older than 1 or not a number is refused', () => {
  assert.equal(validateManagedPolicy({ version: 0, organization: 'Acme' }).ok, false)
  assert.equal(validateManagedPolicy({ version: '1', organization: 'Acme' }).ok, false)
})

test('values of the wrong type are named by their path', () => {
  const result = validateManagedPolicy({
    version: 1,
    organization: 'Acme',
    supportUrl: 'http://it.example.com',
    settings: { checkCliVersions: { locked: true } },
    limits: {
      containers: { enabled: 'no' },
      extensions: { allow: ['ok', ''] },
      agents: { env: { 'claude-code': { 'BAD NAME': '1' } }, maxPermissionMode: 'none' },
    },
  })
  assert.equal(result.ok, false)
  assert.deepEqual(
    !result.ok && result.issues.map((issue) => issue.path).sort(),
    [
      'limits.agents.env.claude-code.BAD NAME',
      'limits.agents.maxPermissionMode',
      'limits.containers.enabled',
      'limits.extensions.allow[1]',
      'settings.checkCliVersions.value',
      'supportUrl',
    ],
  )
})

test('a document that is not an object is refused', () => {
  assert.equal(validateManagedPolicy([]).ok, false)
  assert.equal(validateManagedPolicy(null).ok, false)
})

test('the canonical form does not depend on the order of the keys', () => {
  const a = validateManagedPolicy({ organization: 'Acme', version: 1, limits: { browser: { enabled: false } } })
  const b = validateManagedPolicy({ limits: { browser: { enabled: false } }, version: 1, organization: 'Acme' })
  assert.ok(a.ok && b.ok)
  assert.equal(canonicalPolicyJson(a.policy), canonicalPolicyJson(b.policy))
})
