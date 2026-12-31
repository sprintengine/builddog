import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { JSDOM } from 'jsdom'
import { test } from 'vitest'

import { validateManagedPolicy } from '../../shared/policy/policy-validate'
import { MANAGED_POLICY_SCHEMA } from '../../shared/policy/policy-schema'
import { registryToPolicy, stripProfileKeys, type RegistryKey } from './policy-source'
import {
  admlTemplate,
  admxModel,
  admxTemplate,
  examplePolicy,
  mobileconfigTemplate,
  policyJsonTemplate,
  policyLeaves,
  POLICY_AGENT_CLI_IDS,
  regTemplate,
  regTemplateText,
} from './policy-templates'

const repo = join(__dirname, '..', '..', '..')

function parseXml(text: string): Document {
  const { DOMParser } = new JSDOM().window
  const document = new DOMParser().parseFromString(text, 'application/xml')
  const error = document.getElementsByTagName('parsererror')[0]
  assert.equal(error, undefined, error?.textContent ?? '')
  return document
}

function leafPaths(value: unknown, path: string[] = []): string[] {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return [path.join('.')]
  return Object.entries(value).flatMap(([key, entry]) => leafPaths(entry, [...path, key]))
}

test('the example sets every key of the schema, and is a valid policy', () => {
  const example = examplePolicy()
  assert.equal(validateManagedPolicy(example).ok, true)
  const set = new Set(leafPaths(example))
  for (const leaf of policyLeaves()) {
    const path = leaf.path.join('.')
    assert.ok(
      [...set].some((entry) => entry === path || entry.startsWith(`${path}.`)),
      `the example does not set ${path}`,
    )
  }
})

test('the Linux JSON example is valid', () => {
  assert.equal(validateManagedPolicy(JSON.parse(policyJsonTemplate())).ok, true)
})

function plistToValue(node: Element): unknown {
  switch (node.tagName) {
    case 'true':
      return true
    case 'false':
      return false
    case 'integer':
      return Number(node.textContent)
    case 'string':
      return node.textContent ?? ''
    case 'array':
      return [...node.children].map(plistToValue)
    case 'dict': {
      const result: Record<string, unknown> = {}
      const children = [...node.children]
      for (let index = 0; index < children.length; index += 2)
        result[children[index]!.textContent ?? ''] = plistToValue(children[index + 1]!)
      return result
    }
    default:
      throw new Error(`unexpected ${node.tagName}`)
  }
}

test('the macOS profile is a well-formed property list whose payload is a valid policy', () => {
  let count = 0
  const text = mobileconfigTemplate(() => `00000000-0000-4000-8000-00000000000${count++}`)
  const document = parseXml(text)
  const profile = plistToValue(document.documentElement.children[0]!) as Record<string, unknown>
  assert.equal(profile['PayloadScope'], 'System')
  assert.equal(profile['PayloadType'], 'Configuration')
  const [payload] = profile['PayloadContent'] as Record<string, unknown>[]
  assert.equal(payload!['PayloadType'], 'com.sprintengine.studio')
  assert.notEqual(payload!['PayloadUUID'], profile['PayloadUUID'])
  assert.equal(validateManagedPolicy(stripProfileKeys(payload)).ok, true)
})

test('each profile has fresh ids', () => {
  assert.notEqual(mobileconfigTemplate(), mobileconfigTemplate())
})

test('the ADMX and ADML are well-formed, and every string and presentation that the ADMX names is defined', () => {
  const admx = parseXml(admxTemplate())
  const adml = parseXml(admlTemplate())
  const strings = new Set([...adml.getElementsByTagName('string')].map((node) => node.getAttribute('id')))
  const presentations = new Set([...adml.getElementsByTagName('presentation')].map((node) => node.getAttribute('id')))
  const text = admxTemplate()
  for (const [, id] of text.matchAll(/\$\(string\.([A-Za-z0-9_]+)\)/gu)) assert.ok(strings.has(id!), `no string ${id}`)
  for (const [, id] of text.matchAll(/\$\(presentation\.([A-Za-z0-9_]+)\)/gu))
    assert.ok(presentations.has(id!), `no presentation ${id}`)
  const names = [...admx.getElementsByTagName('policy')].map((node) => node.getAttribute('name'))
  assert.equal(new Set(names).size, names.length)
  // One policy for each leaf, the organisation and the version sharing one,
  // a setting and its lock sharing one, and each agent CLI's variables one each.
  assert.ok(names.includes('organization'))
  assert.ok(names.includes('settings_checkCliVersions'))
  assert.ok(names.includes('limits_updates_feedUrl'))
  assert.ok(names.includes('limits_agents_env_claude_code'))
})

test('an ADMX list names its values 1, 2 and so on, and a map keeps the names that IT types', () => {
  const lists = [...parseXml(admxTemplate()).getElementsByTagName('list')]
  const byKey = (end: string) => lists.find((node) => node.getAttribute('key')?.endsWith(end))
  for (const end of ['\\agents\\allow', '\\extensions\\allow'])
    assert.equal(byKey(end)?.getAttribute('valuePrefix'), '')
  const variables = byKey('\\env\\claude-code')
  assert.equal(variables?.getAttribute('explicitValue'), 'true')
  assert.equal(variables?.hasAttribute('valuePrefix'), false)
})

test('each feed has an example address of its own, and the extension catalogue’s is a folder', () => {
  const feeds = (examplePolicy()['limits'] as { feeds: Record<string, { url: string }> }).feeds
  const urls = Object.values(feeds).map((feed) => feed.url)
  assert.equal(new Set(urls).size, urls.length, urls.join('\n'))
  assert.ok(feeds['extensionCatalogue']!.url.endsWith('/'))
})

test('the ADMX covers every key of the schema', () => {
  const { policies } = admxModel()
  const covered = new Set(policies.map((policy) => policy.displayName))
  for (const leaf of policyLeaves()) {
    const path = leaf.path.join('.')
    if (path === 'version') continue
    const owned =
      covered.has(path) || [...covered].some((name) => name.startsWith(`${path}.`) || path.startsWith(`${name}.`))
    assert.ok(owned, `no ADMX policy for ${path}`)
  }
})

/** A .reg file read into the tree that `reg query` gives the app. */
function regToTree(text: string): RegistryKey {
  const root: RegistryKey = { values: new Map(), keys: new Map() }
  const prefix = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog'
  let current: RegistryKey | null = null
  for (const line of text.split(/\r?\n/u)) {
    const section = /^\[(.+)\]$/u.exec(line)
    if (section) {
      assert.ok(section[1]!.startsWith(prefix))
      let walked: RegistryKey = root
      for (const part of section[1]!.slice(prefix.length).split('\\').filter(Boolean)) {
        let next: RegistryKey | undefined = walked.keys.get(part)
        if (!next) walked.keys.set(part, (next = { values: new Map(), keys: new Map() }))
        walked = next
      }
      current = walked
      continue
    }
    const value = /^"((?:[^"\\]|\\.)*)"=(?:dword:([0-9a-f]{8})|"((?:[^"\\]|\\.)*)")$/u.exec(line)
    if (!value || !current) continue
    const unescape = (raw: string) => raw.replace(/\\(.)/gu, '$1')
    current.values.set(
      unescape(value[1]!),
      value[2] !== undefined
        ? { type: 'REG_DWORD', data: `0x${value[2]}` }
        : { type: 'REG_SZ', data: unescape(value[3]!) },
    )
  }
  return root
}

test('the .reg example reads back, as the app reads the registry, as the example policy', () => {
  const tree = regToTree(regTemplateText())
  const document = registryToPolicy(tree, MANAGED_POLICY_SCHEMA)
  const checked = validateManagedPolicy(document)
  assert.equal(checked.ok, true, JSON.stringify(!checked.ok && checked.issues))
  assert.deepEqual(document, examplePolicy())
})

test('the .reg file is UTF-16 with a byte order mark, as Registry Editor writes one', () => {
  const bytes = regTemplate()
  assert.equal(bytes[0], 0xff)
  assert.equal(bytes[1], 0xfe)
  assert.ok(bytes.toString('utf16le').includes('Windows Registry Editor Version 5.00'))
})

test('the agent CLI ids are the CLIs in resources/plugins', () => {
  const plugins = join(repo, 'resources', 'plugins')
  const ids = readdirSync(plugins)
    .map(
      (name) => JSON.parse(readFileSync(join(plugins, name, 'plugin.json'), 'utf8')) as { id: string; kind?: string },
    )
    .filter((plugin) => plugin.kind !== 'provider' && plugin.id !== 'generic-shell')
    .map((plugin) => plugin.id)
    .sort()
  assert.deepEqual([...POLICY_AGENT_CLI_IDS].sort(), ids)
})
