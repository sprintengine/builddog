// The managed policy: what a company's IT department deploys to switch
// features off on its machines, without a fork or a second build
// (docs/managed-policy.md).
//
// One schema describes every key. It validates a policy, it tells the readers
// of the Windows registry how to turn a key's values into the right types, and
// it is what `policy templates` writes the MDM templates from. That way a key
// added here is validated, readable from every source and in every template,
// and cannot be forgotten in one of them.
//
// A policy is versioned. A policy that names a version newer than this build
// knows, or a key that this build does not know, is refused rather than
// partly applied, because the app never runs with less of a policy than IT
// deployed (it fails closed, `policy-validate.ts`).
//
// This file is shared by the main process, the server and the windows, so it
// holds no Node APIs.

import { copy } from '../copy'

/** The newest policy version that this build understands. */
export const MANAGED_POLICY_VERSION = 1

/** A value that a field of the policy can hold, as the schema describes it. */
export type PolicyField =
  | { kind: 'integer'; doc: string }
  | { kind: 'boolean'; doc: string }
  | { kind: 'string'; doc: string; format?: 'https-url' }
  | { kind: 'enum'; doc: string; values: readonly string[] }
  | { kind: 'list'; doc: string }
  | { kind: 'map'; doc: string }
  | { kind: 'object'; doc: string; fields: Readonly<Record<string, PolicyField>>; required?: readonly string[] }
  | { kind: 'record'; doc: string; of: PolicyField }

const words = copy.shared.policy.keys

const feed = (doc: string, urlDoc: string = words.feedUrl): PolicyField => ({
  kind: 'object',
  doc,
  fields: {
    enabled: { kind: 'boolean', doc: words.feedEnabled },
    url: { kind: 'string', format: 'https-url', doc: urlDoc },
  },
})

const switchOnly = (doc: string, enabledDoc: string): PolicyField => ({
  kind: 'object',
  doc,
  fields: { enabled: { kind: 'boolean', doc: enabledDoc } },
})

/** The permission levels that `agents.maxPermissionMode` may cap a launch at, strictest first. */
export const POLICY_PERMISSION_CAPS = ['manual', 'auto', 'bypass'] as const
export type PolicyPermissionCap = (typeof POLICY_PERMISSION_CAPS)[number]

/** The settings that a policy may set, with or without locking them. */
export const POLICY_SETTING_KEYS = ['checkCliVersions'] as const
export type PolicySettingKey = (typeof POLICY_SETTING_KEYS)[number]

const lockedBoolean = (doc: string): PolicyField => ({
  kind: 'object',
  doc,
  required: ['value'],
  fields: {
    value: { kind: 'boolean', doc: words.settingValue },
    locked: { kind: 'boolean', doc: words.settingLocked },
  },
})

/** The whole policy, version 1. */
export const MANAGED_POLICY_SCHEMA: Extract<PolicyField, { kind: 'object' }> = {
  kind: 'object',
  doc: words.policy,
  required: ['version', 'organization'],
  fields: {
    version: { kind: 'integer', doc: words.version },
    organization: { kind: 'string', doc: words.organization },
    supportUrl: { kind: 'string', format: 'https-url', doc: words.supportUrl },
    settings: {
      kind: 'object',
      doc: words.settings,
      fields: {
        checkCliVersions: lockedBoolean(words.checkCliVersions),
      },
    },
    limits: {
      kind: 'object',
      doc: words.limits,
      fields: {
        updates: {
          kind: 'object',
          doc: words.updates,
          fields: {
            enabled: { kind: 'boolean', doc: words.updatesEnabled },
            feedUrl: { kind: 'string', format: 'https-url', doc: words.updatesFeedUrl },
            allowNightly: { kind: 'boolean', doc: words.updatesAllowNightly },
          },
        },
        feeds: {
          kind: 'object',
          doc: words.feeds,
          fields: {
            skillSources: feed(words.feedSkillSources),
            modelManifest: feed(words.feedModelManifest),
            marketplace: feed(words.feedMarketplace),
            extensionCatalogue: feed(words.feedExtensionCatalogue, words.feedFolderUrl),
            agentRegistry: feed(words.feedAgentRegistry),
          },
        },
        extensions: {
          kind: 'object',
          doc: words.extensions,
          fields: {
            enabled: { kind: 'boolean', doc: words.extensionsEnabled },
            allow: { kind: 'list', doc: words.extensionsAllow },
            catalogueOnly: { kind: 'boolean', doc: words.extensionsCatalogueOnly },
            allowDevelopment: { kind: 'boolean', doc: words.extensionsAllowDevelopment },
            allowWorkers: { kind: 'boolean', doc: words.extensionsAllowWorkers },
            autoUpdate: { kind: 'boolean', doc: words.extensionsAutoUpdate },
          },
        },
        skills: {
          kind: 'object',
          doc: words.skills,
          fields: { allowSources: { kind: 'list', doc: words.skillsAllowSources } },
        },
        remoteControl: switchOnly(words.remoteControl, words.remoteControlEnabled),
        homeMachine: switchOnly(words.homeMachine, words.homeMachineEnabled),
        sshMachines: switchOnly(words.sshMachines, words.sshMachinesEnabled),
        containers: switchOnly(words.containers, words.containersEnabled),
        longLivedAgents: {
          kind: 'object',
          doc: words.longLivedAgents,
          fields: {
            enabled: { kind: 'boolean', doc: words.longLivedAgentsEnabled },
            workWithChats: { kind: 'boolean', doc: words.longLivedAgentsWorkWithChats },
          },
        },
        schedules: switchOnly(words.schedules, words.schedulesEnabled),
        browser: switchOnly(words.browser, words.browserEnabled),
        installs: switchOnly(words.installs, words.installsEnabled),
        catalogueImages: switchOnly(words.catalogueImages, words.catalogueImagesEnabled),
        spellcheck: {
          kind: 'object',
          doc: words.spellcheck,
          fields: {
            enabled: { kind: 'boolean', doc: words.spellcheckEnabled },
            dictionaryUrl: { kind: 'string', format: 'https-url', doc: words.spellcheckDictionaryUrl },
          },
        },
        agents: {
          kind: 'object',
          doc: words.agents,
          fields: {
            allow: { kind: 'list', doc: words.agentsAllow },
            allowCustom: { kind: 'boolean', doc: words.agentsAllowCustom },
            env: { kind: 'record', doc: words.agentsEnv, of: { kind: 'map', doc: words.agentsEnvVariables } },
            maxPermissionMode: { kind: 'enum', doc: words.agentsMaxPermissionMode, values: POLICY_PERMISSION_CAPS },
          },
        },
        agentTelemetry: switchOnly(words.agentTelemetry, words.agentTelemetryEnabled),
      },
    },
  },
}

/** A feed that the policy may switch off or point at a mirror. */
export type PolicyFeed = { enabled?: boolean; url?: string }

/** A policy that has passed validation (`validateManagedPolicy`). */
export type ManagedPolicy = {
  version: 1
  organization: string
  supportUrl?: string
  settings?: {
    checkCliVersions?: { value: boolean; locked?: boolean }
  }
  limits?: {
    updates?: { enabled?: boolean; feedUrl?: string; allowNightly?: boolean }
    feeds?: {
      skillSources?: PolicyFeed
      modelManifest?: PolicyFeed
      marketplace?: PolicyFeed
      extensionCatalogue?: PolicyFeed
      agentRegistry?: PolicyFeed
    }
    extensions?: {
      enabled?: boolean
      allow?: string[]
      catalogueOnly?: boolean
      allowDevelopment?: boolean
      allowWorkers?: boolean
      autoUpdate?: boolean
    }
    skills?: { allowSources?: string[] }
    remoteControl?: { enabled?: boolean }
    homeMachine?: { enabled?: boolean }
    sshMachines?: { enabled?: boolean }
    containers?: { enabled?: boolean }
    longLivedAgents?: { enabled?: boolean; workWithChats?: boolean }
    schedules?: { enabled?: boolean }
    browser?: { enabled?: boolean }
    installs?: { enabled?: boolean }
    catalogueImages?: { enabled?: boolean }
    spellcheck?: { enabled?: boolean; dictionaryUrl?: string }
    agents?: {
      allow?: string[]
      allowCustom?: boolean
      env?: Record<string, Record<string, string>>
      maxPermissionMode?: PolicyPermissionCap
    }
    agentTelemetry?: { enabled?: boolean }
  }
}

/** The hosted feeds that a policy can switch off or mirror. */
export const POLICY_FEEDS = [
  'skillSources',
  'modelManifest',
  'marketplace',
  'extensionCatalogue',
  'agentRegistry',
] as const
export type PolicyFeedId = (typeof POLICY_FEEDS)[number]
