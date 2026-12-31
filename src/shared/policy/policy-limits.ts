// What a managed policy allows, asked one question at a time.
//
// Every place that enforces the policy asks through these functions, in the
// main process, in the server and in a window, so that each answers the same
// question the same way. A machine with no policy is passed `null`, and every
// function then answers as the app behaves without one: everything is
// allowed, and every feed is the app's own.

import { isCustomAgentCli } from '../custom-agents'
import type { ManagedPolicy, PolicyFeedId, PolicyPermissionCap, PolicySettingKey } from './policy-schema'
import { POLICY_PERMISSION_CAPS } from './policy-schema'

/** The features that a policy switches on or off as a whole. */
export type PolicyFeature =
  | 'updates'
  | 'extensions'
  | 'remoteControl'
  | 'homeMachine'
  | 'sshMachines'
  | 'containers'
  | 'longLivedAgents'
  | 'schedules'
  | 'browser'
  | 'installs'
  | 'catalogueImages'
  | 'spellcheck'
  | 'agentTelemetry'

/** Whether a feature may be used. Each is allowed unless the policy says `enabled: false`. */
export function policyAllows(policy: ManagedPolicy | null, feature: PolicyFeature): boolean {
  if (!policy) return true
  return policy.limits?.[feature]?.enabled !== false
}

/** Where a hosted feed is read from under the policy. */
export type PolicyFeedSource = { kind: 'default' } | { kind: 'off' } | { kind: 'mirror'; url: string }

export function policyFeedSource(policy: ManagedPolicy | null, feed: PolicyFeedId): PolicyFeedSource {
  const entry = policy?.limits?.feeds?.[feed]
  if (!entry) return { kind: 'default' }
  if (entry.enabled === false) return { kind: 'off' }
  if (entry.url) return { kind: 'mirror', url: entry.url }
  return { kind: 'default' }
}

/**
 * Whether an environment variable may redirect where the app fetches from.
 * While a policy is active it may not: the policy is the only thing that
 * points a feed somewhere else, so that a variable in a shell profile cannot
 * route around a mirror that IT chose.
 */
export function policyAllowsFeedOverrides(policy: ManagedPolicy | null): boolean {
  return policy === null
}

/** Where updates come from under the policy, and whether the nightly channel may be chosen. */
export type PolicyUpdates = { enabled: boolean; feedUrl: string | null; allowNightly: boolean }

export function policyUpdates(policy: ManagedPolicy | null): PolicyUpdates {
  const updates = policy?.limits?.updates
  return {
    enabled: updates?.enabled !== false,
    feedUrl: updates?.feedUrl ?? null,
    allowNightly: updates?.allowNightly !== false,
  }
}

/** How an extension came to be installed, as the policy tells them apart. */
export type PolicyExtensionOrigin = 'catalogue' | 'folder' | 'development' | 'bundled'

/** Why the policy refuses an extension, or null when it may run. */
export type PolicyExtensionRefusal = 'extensions-off' | 'not-allowed' | 'not-from-catalogue' | 'development' | 'worker'

/**
 * Whether an extension may be installed and run. `allow` lists extension ids,
 * or a publisher's whole range as `publisher/*`, where an extension's id is
 * `publisher.name` or its publisher is named in its manifest. Extensions that
 * ship inside the app are allowed unless extensions are off or the allow list
 * leaves them out.
 */
export function policyExtensionRefusal(
  policy: ManagedPolicy | null,
  extension: { id: string; publisher?: string | null; origin: PolicyExtensionOrigin; worker: boolean },
): PolicyExtensionRefusal | null {
  const limits = policy?.limits?.extensions
  if (!limits) return null
  if (limits.enabled === false) return 'extensions-off'
  if (limits.allow && !extensionListed(limits.allow, extension)) return 'not-allowed'
  if (extension.origin === 'development' && limits.allowDevelopment === false) return 'development'
  if (limits.catalogueOnly === true && extension.origin !== 'catalogue' && extension.origin !== 'bundled')
    return extension.origin === 'development' ? 'development' : 'not-from-catalogue'
  if (extension.worker && limits.allowWorkers === false) return 'worker'
  return null
}

function extensionListed(allow: readonly string[], extension: { id: string; publisher?: string | null }): boolean {
  const id = extension.id.toLowerCase()
  const publishers = new Set<string>()
  if (extension.publisher) publishers.add(extension.publisher.toLowerCase())
  const dot = id.indexOf('.')
  if (dot > 0) publishers.add(id.slice(0, dot))
  return allow.some((entry) => {
    const wanted = entry.trim().toLowerCase()
    if (wanted.endsWith('/*')) return publishers.has(wanted.slice(0, -2))
    return wanted === id
  })
}

/** Whether extensions may update themselves from the catalogue. */
export function policyAllowsExtensionAutoUpdate(policy: ManagedPolicy | null): boolean {
  if (!policyAllows(policy, 'extensions')) return false
  if (policyFeedSource(policy, 'extensionCatalogue').kind === 'off') return false
  return policy?.limits?.extensions?.autoUpdate !== false
}

/** Whether a person may add agents of their own at all. */
export function policyAllowsCustomAgents(policy: ManagedPolicy | null): boolean {
  return policy?.limits?.agents?.allowCustom !== false && !policyCapStopsCustomAgents(policy)
}

/**
 * Whether the permission cap is one that no agent a person added can be held
 * to. BuildDog cannot make such an agent ask first, so under a cap below
 * Bypass it does not run, rather than running at a level that the cap forbids.
 */
export function policyCapStopsCustomAgents(policy: ManagedPolicy | null): boolean {
  const cap = policyPermissionCap(policy)
  return cap !== null && cap !== 'bypass'
}

/**
 * Whether an agent CLI may be started. With no allow list every CLI may be. An
 * agent that the person added also has to pass the two rules above.
 */
export function policyAllowsAgent(policy: ManagedPolicy | null, cliId: string): boolean {
  if (isCustomAgentCli(cliId) && !policyAllowsCustomAgents(policy)) return false
  const allow = policy?.limits?.agents?.allow
  if (!allow) return true
  return allow.some((entry) => entry.trim().toLowerCase() === cliId.toLowerCase())
}

/**
 * The environment variables that the policy sets for every launch of an
 * agent CLI. They are set last, over the person's own, so that a company that
 * routes an agent through its own provider account keeps it routed there.
 * With agent telemetry off, the switches that each CLI documents for turning
 * its telemetry and other non-essential traffic off are added.
 */
export function policyAgentEnv(policy: ManagedPolicy | null, cliId: string): Record<string, string> {
  if (!policy) return {}
  const env: Record<string, string> = {}
  if (!policyAllows(policy, 'agentTelemetry')) Object.assign(env, AGENT_TELEMETRY_OFF_ENV)
  Object.assign(env, policy.limits?.agents?.env?.[cliId] ?? {})
  return env
}

/**
 * The variables that turn an agent CLI's telemetry off. Each is the switch
 * that its CLI documents, and a CLI ignores the ones that are not its own, so
 * every launch gets all of them.
 *
 * - `DISABLE_TELEMETRY` and `CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC` are
 *   Claude Code's. The second also stops its error reporting and its update
 *   check.
 * - `DISABLE_ERROR_REPORTING` and `DISABLE_AUTOUPDATER` are Claude Code's
 *   finer switches, which the second one above already covers. They are set
 *   too, for versions that read only those.
 * - `GEMINI_TELEMETRY_ENABLED` is the Gemini CLI's.
 * - `GROK_TELEMETRY_ENABLED` is Grok's main switch, and the two after it are
 *   the parts that its configuration can switch on by themselves. Grok reads
 *   `DISABLE_TELEMETRY` and `DISABLE_ERROR_REPORTING` too.
 * - `OPENCODE_DISABLE_AUTOUPDATE` is OpenCode's.
 * - `DO_NOT_TRACK` is the common convention that several CLIs read.
 *
 * A CLI that has no such switch is not changed by this, and
 * docs/managed-policy.md says which ones those are.
 */
export const AGENT_TELEMETRY_OFF_ENV: Readonly<Record<string, string>> = {
  DISABLE_TELEMETRY: '1',
  CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1',
  DISABLE_ERROR_REPORTING: '1',
  DISABLE_AUTOUPDATER: '1',
  GEMINI_TELEMETRY_ENABLED: 'false',
  GROK_TELEMETRY_ENABLED: 'false',
  GROK_TELEMETRY_TRACE_UPLOAD: 'false',
  GROK_TELEMETRY_MIXPANEL_ENABLED: 'false',
  OPENCODE_DISABLE_AUTOUPDATE: 'true',
  DO_NOT_TRACK: '1',
}

/** The level that asks before every change, which a launch falls back to when its own level cannot be trusted. */
export const STRICTEST_PERMISSION_LEVEL: PolicyPermissionCap = POLICY_PERMISSION_CAPS[0]

/** The highest permission level that the policy lets a launch use, or null with no cap. */
export function policyPermissionCap(policy: ManagedPolicy | null): PolicyPermissionCap | null {
  return policy?.limits?.agents?.maxPermissionMode ?? null
}

/**
 * A launch's permission level, held to the policy's cap. A level above the cap
 * is taken down to the cap. `none` passes no setting, which leaves the CLI to
 * its own configuration, and that configuration might be looser than the cap.
 * So under a cap, `none` and any level that the cap cannot compare start at
 * `manual`, the strictest level that BuildDog can set, and never at the cap,
 * which could let the agent ask less than it did before.
 */
export function capPermissionPreset<T extends string>(
  policy: ManagedPolicy | null,
  preset: T,
): T | PolicyPermissionCap {
  const cap = policyPermissionCap(policy)
  if (!cap) return preset
  const rank = (value: string): number => POLICY_PERMISSION_CAPS.indexOf(value as PolicyPermissionCap)
  const level = rank(preset)
  if (level === -1) return STRICTEST_PERMISSION_LEVEL
  return level > rank(cap) ? cap : preset
}

/**
 * Whether a launch may be offered at a permission level under the policy's
 * cap. `none` is not offered under a cap, for the reason that
 * `capPermissionPreset` gives.
 */
export function policyAllowsPermissionLevel(policy: ManagedPolicy | null, level: string): boolean {
  const cap = policyPermissionCap(policy)
  if (!cap) return true
  const rank = POLICY_PERMISSION_CAPS.indexOf(level as PolicyPermissionCap)
  return rank !== -1 && rank <= POLICY_PERMISSION_CAPS.indexOf(cap)
}

/** A setting that the policy sets: its value, and whether the person may change it. */
export type PolicySetting<V> = { value: V; locked: boolean }

export function policySetting(policy: ManagedPolicy | null, key: PolicySettingKey): PolicySetting<boolean> | null {
  const entry = policy?.settings?.[key]
  if (!entry) return null
  return { value: entry.value, locked: entry.locked === true }
}

/**
 * A setting's value with the policy applied: a locked value wins over the
 * person's, and an unlocked one is only the default for a person who has not
 * chosen.
 */
export function settingUnderPolicy(
  policy: ManagedPolicy | null,
  key: PolicySettingKey,
  chosen: boolean | undefined,
  fallback: boolean,
): boolean {
  const setting = policySetting(policy, key)
  if (setting?.locked) return setting.value
  if (chosen !== undefined) return chosen
  return setting ? setting.value : fallback
}

/** Where the spellchecker downloads its dictionaries from, or null for Electron's own server. */
export function policySpellcheckDictionaryUrl(policy: ManagedPolicy | null): string | null {
  return policy?.limits?.spellcheck?.dictionaryUrl ?? null
}
