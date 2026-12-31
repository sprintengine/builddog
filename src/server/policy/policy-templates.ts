import { randomUUID } from 'node:crypto'

import { copy } from '../../shared/copy'
import { MANAGED_POLICY_SCHEMA, type PolicyField } from '../../shared/policy/policy-schema'
import { POLICY_BUNDLE_ID } from './policy-source'

// The templates that `policy templates` writes for IT: a macOS configuration
// profile, an ADMX and ADML pair for Group Policy and Intune, a .reg file and
// a JSON file for Linux.
//
// Every template is generated from the one schema (MANAGED_POLICY_SCHEMA), so
// a key that is added there reaches every template, and the example in each
// one sets every key. The tests check that each example reads back, through
// the same code that the app reads a policy with, as a valid policy.

/** The agent CLIs that a policy can name, by the ids that resources/plugins gives them. */
export const POLICY_AGENT_CLI_IDS = [
  'antigravity',
  'claude-code',
  'codex',
  'cursor',
  'grok',
  'kimi-claude',
  'kimi-code',
  'muse',
  'opencode',
  'zai',
] as const

const words = copy.server.policyCommands.templates

/** A key of the schema with no keys below it, by its dotted path. */
export type PolicyLeaf = { path: string[]; field: PolicyField }

/** Every leaf of the schema in order. A record's entries and a map's variables count as one leaf. */
export function policyLeaves(field: PolicyField = MANAGED_POLICY_SCHEMA, path: string[] = []): PolicyLeaf[] {
  if (field.kind !== 'object') return [{ path, field }]
  return Object.entries(field.fields).flatMap(([key, child]) => policyLeaves(child, [...path, key]))
}

// The example values that read best for a key. A key with no entry here
// takes a value made from its kind (`exampleFor`), so that a new key is in
// every example even before someone chooses a value for it.
// not-copy-block: example values written into the templates, which IT replaces with its own
const EXAMPLE_VALUES: Readonly<Record<string, unknown>> = {
  version: 1,
  organization: 'Example Organisation',
  supportUrl: 'https://it.example.com/builddog',
  'settings.checkCliVersions': { value: false, locked: true },
  'limits.updates.enabled': true,
  'limits.updates.feedUrl': 'https://updates.example.com/builddog/',
  'limits.updates.allowNightly': false,
  'limits.feeds.skillSources.url': 'https://mirror.example.com/builddog/sources.json',
  'limits.feeds.modelManifest.url': 'https://mirror.example.com/builddog/cli-model-manifest.json',
  'limits.feeds.marketplace.url': 'https://mirror.example.com/builddog/marketplace.json',
  'limits.feeds.extensionCatalogue.url': 'https://mirror.example.com/builddog/extensions/',
  'limits.feeds.agentRegistry.url': 'https://mirror.example.com/builddog/registry.json',
  'limits.extensions.enabled': true,
  'limits.extensions.allow': ['example-publisher/*', 'example-publisher.board'],
  'limits.extensions.catalogueOnly': true,
  'limits.extensions.allowDevelopment': false,
  'limits.extensions.allowWorkers': false,
  'limits.extensions.autoUpdate': true,
  'limits.skills.allowSources': ['example-organisation/*', 'example-publisher/skills'],
  'limits.remoteControl.enabled': false,
  'limits.homeMachine.enabled': false,
  'limits.sshMachines.enabled': false,
  'limits.containers.enabled': false,
  'limits.longLivedAgents.enabled': false,
  'limits.longLivedAgents.workWithChats': false,
  'limits.schedules.enabled': false,
  'limits.browser.enabled': true,
  'limits.installs.enabled': false,
  'limits.spellcheck.enabled': true,
  'limits.spellcheck.dictionaryUrl': 'https://mirror.example.com/builddog/dictionaries/',
  'limits.agents.allow': ['claude-code', 'codex'],
  'limits.agents.allowCustom': false,
  'limits.agents.env': { 'claude-code': { CLAUDE_CODE_USE_BEDROCK: '1', AWS_REGION: 'eu-west-1' } },
  'limits.agents.maxPermissionMode': 'auto',
  'limits.agentTelemetry.enabled': false,
}

function exampleFor(path: string[], field: PolicyField): unknown {
  const named = EXAMPLE_VALUES[path.join('.')]
  if (named !== undefined) return named
  switch (field.kind) {
    case 'integer':
      return 1
    case 'boolean':
      return true
    case 'string':
      // not-copy: an example address written into the templates
      return field.format === 'https-url' ? `https://mirror.example.com/builddog/${path.at(-1)}` : path.at(-1)
    case 'enum':
      return field.values[0]
    case 'list':
      return ['example']
    case 'map':
      // not-copy: an example environment variable written into the templates
      return { EXAMPLE_VARIABLE: '1' }
    case 'record':
      return { 'claude-code': exampleFor([...path, 'claude-code'], field.of) }
    case 'object':
      return Object.fromEntries(
        Object.entries(field.fields).map(([key, child]) => [key, exampleFor([...path, key], child)]),
      )
  }
}

/** A policy that sets every key of the schema, which the Linux example and the other templates hold. */
export function examplePolicy(): Record<string, unknown> {
  return exampleFor([], MANAGED_POLICY_SCHEMA) as Record<string, unknown>
}

// --- JSON ----------------------------------------------------------------

/** The Linux example, /etc/builddog/policy.json. */
export function policyJsonTemplate(): string {
  return `${JSON.stringify(examplePolicy(), null, 2)}\n`
}

// --- macOS ---------------------------------------------------------------

/** A configuration profile as a plain object, before it is written as a property list. */
export function mobileconfigProfile(uuid: () => string = randomUUID): Record<string, unknown> {
  const outer = uuid().toUpperCase()
  const inner = uuid().toUpperCase()
  return {
    PayloadContent: [
      {
        PayloadType: POLICY_BUNDLE_ID,
        PayloadIdentifier: `${POLICY_BUNDLE_ID}.policy.${inner}`,
        PayloadUUID: inner,
        PayloadVersion: 1,
        ...examplePolicy(),
      },
    ],
    PayloadDisplayName: words.profileName,
    PayloadDescription: words.profileDescription,
    PayloadIdentifier: `${POLICY_BUNDLE_ID}.profile.${outer}`,
    // not-copy: a value that macOS reads from the profile, or a placeholder that IT replaces
    PayloadOrganization: 'Example Organisation',
    // not-copy: a value that macOS reads from the profile, or a placeholder that IT replaces
    PayloadScope: 'System',
    // not-copy: a value that macOS reads from the profile, or a placeholder that IT replaces
    PayloadType: 'Configuration',
    PayloadUUID: outer,
    PayloadVersion: 1,
  }
}

function xmlEscape(text: string): string {
  return text.replace(/&/gu, '&amp;').replace(/</gu, '&lt;').replace(/>/gu, '&gt;').replace(/"/gu, '&quot;')
}

function plistValue(value: unknown, indent: string): string {
  if (value === true) return `${indent}<true/>`
  if (value === false) return `${indent}<false/>`
  if (typeof value === 'number') return `${indent}<integer>${value}</integer>`
  if (typeof value === 'string') return `${indent}<string>${xmlEscape(value)}</string>`
  if (Array.isArray(value)) {
    if (value.length === 0) return `${indent}<array/>`
    return [`${indent}<array>`, ...value.map((entry) => plistValue(entry, `${indent}\t`)), `${indent}</array>`].join(
      '\n',
    )
  }
  const entries = Object.entries(value as Record<string, unknown>)
  if (entries.length === 0) return `${indent}<dict/>`
  return [
    `${indent}<dict>`,
    ...entries.flatMap(([key, entry]) => [`${indent}\t<key>${xmlEscape(key)}</key>`, plistValue(entry, `${indent}\t`)]),
    `${indent}</dict>`,
  ].join('\n')
}

/** The macOS profile, com.sprintengine.studio.mobileconfig. */
export function mobileconfigTemplate(uuid?: () => string): string {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<plist version="1.0">',
    plistValue(mobileconfigProfile(uuid), ''),
    '</plist>',
    '',
  ].join('\n')
}

// --- Windows -------------------------------------------------------------

// not-copy: the registry key, under HKEY_LOCAL_MACHINE, that Group Policy writes the policy to
const REGISTRY_ROOT = 'SOFTWARE\\Policies\\BuildDog'

function registryKey(path: readonly string[]): string {
  return [REGISTRY_ROOT, ...path].join('\\')
}

/** A name that ADMX accepts as an id: letters, digits and underscores. */
function admxId(path: readonly string[]): string {
  return path.join('_').replace(/[^A-Za-z0-9_]/gu, '_')
}

type AdmxElement = { xml: string; presentation: string }

function admxElement(id: string, valueName: string, field: PolicyField, label: string, key?: string): AdmxElement {
  const keyAttr = key ? ` key="${xmlEscape(key)}"` : ''
  switch (field.kind) {
    case 'integer':
      return {
        xml: `<decimal id="${id}"${keyAttr} valueName="${valueName}" minValue="1" maxValue="1" required="true" />`,
        presentation: `<decimalTextBox refId="${id}" defaultValue="1">${xmlEscape(label)}</decimalTextBox>`,
      }
    case 'boolean':
      return {
        xml: `<boolean id="${id}"${keyAttr} valueName="${valueName}"><trueValue><decimal value="1" /></trueValue><falseValue><decimal value="0" /></falseValue></boolean>`,
        presentation: `<checkBox refId="${id}">${xmlEscape(label)}</checkBox>`,
      }
    case 'string':
      return {
        xml: `<text id="${id}"${keyAttr} valueName="${valueName}" required="true" />`,
        presentation: `<textBox refId="${id}"><label>${xmlEscape(label)}</label></textBox>`,
      }
    case 'enum':
      return {
        xml: [
          `<enum id="${id}"${keyAttr} valueName="${valueName}" required="true">`,
          ...field.values.map(
            (value) =>
              `  <item displayName="$(string.${id}_${admxId([value])})"><value><string>${xmlEscape(value)}</string></value></item>`,
          ),
          '</enum>',
        ].join('\n'),
        presentation: `<dropdownList refId="${id}" noSort="true">${xmlEscape(label)}</dropdownList>`,
      }
    case 'list':
      // The empty prefix makes Windows name the values 1, 2 and so on. Without
      // the attribute, it names each value after the entry itself.
      return {
        xml: `<list id="${id}" key="${xmlEscape(key ?? '')}" valuePrefix="" />`,
        presentation: `<listBox refId="${id}">${xmlEscape(label)}</listBox>`,
      }
    case 'map':
      return {
        xml: `<list id="${id}" key="${xmlEscape(key ?? '')}" explicitValue="true" />`,
        presentation: `<listBox refId="${id}">${xmlEscape(label)}</listBox>`,
      }
    default:
      // not-copy: an error that only a mistake in this file can raise
      throw new Error(`An ADMX element cannot hold a ${field.kind}.`)
  }
}

type AdmxPolicy = {
  name: string
  category: string
  key: string
  /** A boolean policy's own value, written as 1 when it is enabled and 0 when it is disabled. */
  valueName?: string
  elements: AdmxElement[]
  displayName: string
  explain: string
}

type AdmxCategory = { name: string; parent: string | null; displayName: string }

/** The policies and categories that the ADMX and ADML pair describe, from the schema. */
export function admxModel(): { policies: AdmxPolicy[]; categories: AdmxCategory[]; enumLabels: [string, string][] } {
  const policies: AdmxPolicy[] = []
  const categories: AdmxCategory[] = [{ name: 'BuildDog', parent: null, displayName: words.productName }]
  const enumLabels: [string, string][] = []
  const fields = MANAGED_POLICY_SCHEMA.fields

  // The organisation and the version go together: a policy that names the
  // organisation is the one that turns the rest on, and it writes version 1.
  policies.push({
    name: 'organization',
    category: 'BuildDog',
    key: REGISTRY_ROOT,
    elements: [
      admxElement('organization', 'organization', fields['organization']!, words.organizationLabel),
      admxElement('version', 'version', fields['version']!, words.versionLabel),
    ],
    displayName: 'organization',
    explain: `${fields['organization']!.doc}\n\n${fields['version']!.doc}`,
  })

  const walk = (field: PolicyField, path: string[], category: string): void => {
    if (field.kind !== 'object') return
    for (const [key, child] of Object.entries(field.fields)) {
      const childPath = [...path, key]
      if (path.length === 0 && (key === 'organization' || key === 'version')) continue
      const name = admxId(childPath)
      const dotted = childPath.join('.')
      if (child.kind === 'object' && child.required) {
        // A setting's value and its lock are one policy, so that one is never
        // set without the other.
        policies.push({
          name,
          category,
          key: registryKey(childPath),
          elements: Object.entries(child.fields).map(([leaf, leafField]) =>
            admxElement(leaf, leaf, leafField, leafField.doc),
          ),
          displayName: dotted,
          explain: child.doc,
        })
      } else if (child.kind === 'object') {
        categories.push({ name, parent: category, displayName: dotted })
        walk(child, childPath, name)
      } else if (child.kind === 'record') {
        // A record holds one entry for each agent CLI, as a policy of its own.
        categories.push({ name, parent: category, displayName: dotted })
        for (const cli of POLICY_AGENT_CLI_IDS) {
          const entryPath = [...childPath, cli]
          policies.push({
            name: admxId(entryPath),
            category: name,
            key: registryKey(entryPath),
            elements: [admxElement('variables', '', child.of, child.of.doc, registryKey(entryPath))],
            displayName: entryPath.join('.'),
            explain: `${child.doc}\n\n${words.forCli(cli)}`,
          })
        }
      } else if (child.kind === 'boolean') {
        policies.push({
          name,
          category,
          key: registryKey(path),
          valueName: key,
          elements: [],
          displayName: dotted,
          explain: child.doc,
        })
      } else {
        if (child.kind === 'enum')
          for (const value of child.values) enumLabels.push([`${name}_${admxId([value])}`, value])
        policies.push({
          name,
          category,
          key: registryKey(path),
          // A list is a subkey of its own. Any other value sits in its parent's key.
          elements: [
            admxElement(name, key, child, child.doc, child.kind === 'list' ? registryKey(childPath) : undefined),
          ],
          displayName: dotted,
          explain: child.doc,
        })
      }
    }
  }
  walk(MANAGED_POLICY_SCHEMA, [], 'BuildDog')
  return { policies, categories, enumLabels }
}

/** BuildDog.admx. */
export function admxTemplate(): string {
  const { policies, categories } = admxModel()
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<policyDefinitions xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" revision="1.0" schemaVersion="1.0" xmlns="http://schemas.microsoft.com/GroupPolicy/2006/07/PolicyDefinitions">',
    '  <policyNamespaces>',
    '    <target prefix="builddog" namespace="SprintEngine.Policies.BuildDog" />',
    '  </policyNamespaces>',
    '  <resources minRequiredRevision="1.0" />',
    '  <supportedOn>',
    '    <definitions>',
    '      <definition name="SUPPORTED_BuildDog" displayName="$(string.SUPPORTED_BuildDog)" />',
    '    </definitions>',
    '  </supportedOn>',
    '  <categories>',
    ...categories.map(
      (category) =>
        `    <category name="${category.name}" displayName="$(string.${category.name})"${category.parent ? `><parentCategory ref="${category.parent}" /></category>` : ' />'}`,
    ),
    '  </categories>',
    '  <policies>',
  ]
  for (const policy of policies) {
    const presentation = policy.elements.length > 0 ? ` presentation="$(presentation.${policy.name})"` : ''
    const valueName = policy.valueName ? ` valueName="${policy.valueName}"` : ''
    lines.push(
      `    <policy name="${policy.name}" class="Machine" displayName="$(string.${policy.name})" explainText="$(string.${policy.name}_Explain)"${presentation} key="${xmlEscape(policy.key)}"${valueName}>`,
      `      <parentCategory ref="${policy.category}" />`,
      '      <supportedOn ref="SUPPORTED_BuildDog" />',
    )
    if (policy.valueName) {
      lines.push(
        '      <enabledValue><decimal value="1" /></enabledValue>',
        '      <disabledValue><decimal value="0" /></disabledValue>',
      )
    }
    if (policy.elements.length > 0) {
      lines.push('      <elements>')
      for (const element of policy.elements) lines.push(...element.xml.split('\n').map((line) => `        ${line}`))
      lines.push('      </elements>')
    }
    lines.push('    </policy>')
  }
  lines.push('  </policies>', '</policyDefinitions>', '')
  return lines.join('\r\n')
}

/** en-US/BuildDog.adml. */
export function admlTemplate(): string {
  const { policies, categories, enumLabels } = admxModel()
  const strings: [string, string][] = [
    ['SUPPORTED_BuildDog', words.supportedOn],
    ...categories.map((category): [string, string] => [category.name, category.displayName]),
    ...policies.flatMap((policy): [string, string][] => [
      [policy.name, policy.displayName],
      [`${policy.name}_Explain`, policy.explain],
    ]),
    ...enumLabels,
  ]
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<policyDefinitionResources xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" revision="1.0" schemaVersion="1.0" xmlns="http://schemas.microsoft.com/GroupPolicy/2006/07/PolicyDefinitions">',
    `  <displayName>${xmlEscape(words.productName)}</displayName>`,
    `  <description>${xmlEscape(words.admlDescription)}</description>`,
    '  <resources>',
    '    <stringTable>',
    ...strings.map(([id, text]) => `      <string id="${id}">${xmlEscape(text)}</string>`),
    '    </stringTable>',
    '    <presentationTable>',
  ]
  for (const policy of policies) {
    if (policy.elements.length === 0) continue
    lines.push(`      <presentation id="${policy.name}">`)
    for (const element of policy.elements) lines.push(`        ${element.presentation}`)
    lines.push('      </presentation>')
  }
  lines.push('    </presentationTable>', '  </resources>', '</policyDefinitionResources>', '')
  return lines.join('\r\n')
}

function regString(text: string): string {
  return `"${text.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"')}"`
}

function regDword(value: number): string {
  return `dword:${value.toString(16).padStart(8, '0')}`
}

/**
 * The .reg example, as text. Its lists are subkeys of values named 1, 2 and
 * so on, which is how the ADMX template writes them too.
 */
export function regTemplateText(): string {
  const sections = new Map<string, string[]>()
  const section = (path: readonly string[]): string[] => {
    const name = `HKEY_LOCAL_MACHINE\\${registryKey(path)}`
    let values = sections.get(name)
    if (!values) sections.set(name, (values = []))
    return values
  }
  const write = (value: unknown, field: PolicyField, path: string[]): void => {
    const parent = path.slice(0, -1)
    const name = path.at(-1)!
    switch (field.kind) {
      case 'integer':
        section(parent).push(`${regString(name)}=${regDword(value as number)}`)
        return
      case 'boolean':
        section(parent).push(`${regString(name)}=${regDword(value ? 1 : 0)}`)
        return
      case 'string':
      case 'enum':
        section(parent).push(`${regString(name)}=${regString(value as string)}`)
        return
      case 'list':
        ;(value as string[]).forEach((entry, index) =>
          section(path).push(`${regString(String(index + 1))}=${regString(entry)}`),
        )
        return
      case 'map':
        for (const [variable, entry] of Object.entries(value as Record<string, string>))
          section(path).push(`${regString(variable)}=${regString(entry)}`)
        return
      case 'record':
        for (const [id, entry] of Object.entries(value as Record<string, unknown>))
          write(entry, field.of, [...path, id])
        return
      case 'object':
        section(path)
        for (const [key, child] of Object.entries(field.fields)) {
          const entry = (value as Record<string, unknown>)[key]
          if (entry !== undefined) write(entry, child, [...path, key])
        }
    }
  }
  write(examplePolicy(), MANAGED_POLICY_SCHEMA, [])
  // not-copy: the header that Registry Editor requires on the first line of a .reg file
  const lines = ['Windows Registry Editor Version 5.00', '']
  for (const [name, values] of sections) lines.push(`[${name}]`, ...values, '')
  return lines.join('\r\n')
}

/** The .reg example as Registry Editor writes one: UTF-16 with a byte order mark. */
export function regTemplate(): Buffer {
  return Buffer.from(`﻿${regTemplateText()}`, 'utf16le')
}

/** Every template, by the path that `policy templates` writes it to inside its folder. */
export function policyTemplates(uuid?: () => string): Record<string, string | Buffer> {
  return {
    [`${POLICY_BUNDLE_ID}.mobileconfig`]: mobileconfigTemplate(uuid),
    'BuildDog.admx': admxTemplate(),
    'en-US/BuildDog.adml': admlTemplate(),
    'BuildDog.reg': regTemplate(),
    'policy.json': policyJsonTemplate(),
  }
}
