import type { AgentLaunchCliRuntimeSettings } from '../../packages/studio-protocol/src/public'
import type { AgentLaunchSettings, AgentLaunchSettingsPatch } from './launch-settings'
import { emptyAgentLaunchSettings } from './launch-settings'
import { DESKTOP_LAUNCH_FIELDS, replacedEntries, type PersonSettingsSources } from './person-settings'
import { applySpeechSettingsPatch } from './speech/settings'
import { normalizeTextGenerationSettings, type TextGenerationSettings } from './text-generation/contract'
import { normalizeSettledChatsSettings, type SettledChatsSettings } from './workspace-settlement'

// The person's settings, one by one, as the home machine keeps them the same
// on the owner's desktops (docs/design/home-machine.md). Which settings are
// the person's is said in `person-settings.ts`. Here each of them has a name
// of its own, so that two desktops that change different ones never conflict:
//
// - a launch setting by its field, as `worktreeBranchPrefix`, but for the last
//   agent used, which each desktop keeps
// - what the person did to a CLI's models, as `cliRuntimes/codex/models`
// - a member of the titles and writing style, or of Settled chats, as
//   `textGeneration/engine` or `settledChats/autoSettleAfterDays`
// - `usageLimitAutoResume`
//
// A setting that is at its default is left out, as one that was never set is.
// So a desktop where nothing was ever chosen has nothing to say about it, and
// a setting that is put back to its default travels as a delete.

/** What the preferences are read from: the person's settings but for the agents' setup, which each desktop chooses. */
export type PreferenceSources = Omit<PersonSettingsSources, 'agentSetup'>

/** What each store takes to hold the preferences that changed. A store that nothing changed in is left out. */
export type PreferenceWrites = {
  launch?: AgentLaunchSettingsPatch
  textGeneration?: TextGenerationSettings
  settledChats?: SettledChatsSettings
  usageLimitAutoResume?: boolean
}

const RUNTIME_MEMBERS = ['models', 'removedModels'] as const
const TEXT_GENERATION_DEFAULTS = normalizeTextGenerationSettings(undefined)
const SETTLED_CHATS_DEFAULTS = normalizeSettledChatsSettings(undefined)
const LAUNCH_DEFAULTS: AgentLaunchSettings = {
  ...emptyAgentLaunchSettings(),
  speech: applySpeechSettingsPatch(undefined, {}),
}
const AUTO_RESUME_DEFAULT = true

const TEXT_GENERATION_MEMBERS = Object.keys(TEXT_GENERATION_DEFAULTS) as Array<keyof TextGenerationSettings>
const SETTLED_CHATS_MEMBERS = Object.keys(SETTLED_CHATS_DEFAULTS) as Array<keyof SettledChatsSettings>

/** Every preference whose name is known beforehand, which is all of them but the CLIs' models. */
const FIXED = new Set<string>([
  ...DESKTOP_LAUNCH_FIELDS,
  ...TEXT_GENERATION_MEMBERS.map((member) => `textGeneration/${member}`),
  ...SETTLED_CHATS_MEMBERS.map((member) => `settledChats/${member}`),
  'usageLimitAutoResume',
])

const RUNTIME = /^cliRuntimes\/([^/]+)\/(models|removedModels)$/u

/** Whether this build knows a preference by this name. */
export function isPersonPreference(field: string): boolean {
  return FIXED.has(field) || RUNTIME.test(field)
}

/** A value as JSON with every record's keys in order, so that the same value always reads the same. */
export function stableJson(value: unknown): string {
  return JSON.stringify(value, (_key, each: unknown) =>
    each && typeof each === 'object' && !Array.isArray(each)
      ? Object.fromEntries(Object.entries(each).sort(([a], [b]) => (a < b ? -1 : 1)))
      : each,
  )
}

/** Each preference that is not at its default. */
export function readPersonPreferences(sources: PreferenceSources): Map<string, unknown> {
  const found = new Map<string, unknown>()
  const add = (field: string, value: unknown, fallback: unknown): void => {
    if (value !== undefined && value !== null && stableJson(value) !== stableJson(fallback)) found.set(field, value)
  }
  const { launch, textGeneration, settledChats } = sources
  for (const field of DESKTOP_LAUNCH_FIELDS) add(field, launch[field], LAUNCH_DEFAULTS[field])
  for (const [cli, runtime] of Object.entries(launch.cliRuntimes))
    for (const member of RUNTIME_MEMBERS)
      if (RUNTIME.test(`cliRuntimes/${cli}/${member}`)) add(`cliRuntimes/${cli}/${member}`, runtime[member], [])
  for (const member of TEXT_GENERATION_MEMBERS)
    add(`textGeneration/${member}`, textGeneration[member], TEXT_GENERATION_DEFAULTS[member])
  if (settledChats)
    for (const member of SETTLED_CHATS_MEMBERS)
      add(`settledChats/${member}`, settledChats[member], SETTLED_CHATS_DEFAULTS[member])
  add('usageLimitAutoResume', sources.usageLimitAutoResume, AUTO_RESUME_DEFAULT)
  return found
}

/**
 * The writes that put changed preferences in place. A null value puts one
 * back to its default. A name that this build does not know is passed over,
 * and the stores drop a value of a shape that they do not know.
 */
export function writePersonPreferences(
  sources: PreferenceSources,
  changes: ReadonlyMap<string, unknown>,
): PreferenceWrites {
  const launch: Record<string, unknown> = {}
  const runtimes: Record<string, AgentLaunchCliRuntimeSettings> = {}
  const textGeneration: Record<string, unknown> = {}
  const settledChats: Record<string, unknown> = {}
  const writes: PreferenceWrites = {}
  for (const [field, given] of changes) {
    if (!isPersonPreference(field)) continue
    const value = given ?? null
    const [first, second] = field.split('/') as [string, string]
    const runtime = RUNTIME.exec(field)
    if (runtime) {
      const cli = runtime[1]!
      const own = (runtimes[cli] ??= { ...(sources.launch.cliRuntimes[cli] ?? { command: '' }) })
      const member = runtime[2] as (typeof RUNTIME_MEMBERS)[number]
      if (value === null) delete own[member]
      else own[member] = value as string[]
    } else if (first === 'textGeneration')
      textGeneration[second] = value ?? TEXT_GENERATION_DEFAULTS[second as keyof TextGenerationSettings]
    else if (first === 'settledChats')
      settledChats[second] = value ?? SETTLED_CHATS_DEFAULTS[second as keyof SettledChatsSettings]
    else if (field === 'usageLimitAutoResume')
      writes.usageLimitAutoResume = typeof value === 'boolean' ? value : AUTO_RESUME_DEFAULT
    else launch[field] = value ?? LAUNCH_DEFAULTS[field as keyof AgentLaunchSettings] ?? null
  }
  if ('cliPermissionPresets' in launch || 'cliPermissionModes' in launch) {
    // The two go in one write, because a preset's entry drops its CLI's mode unless the write names one.
    const own = sources.launch
    launch.cliPermissionPresets = replacedEntries(
      own.cliPermissionPresets,
      launch.cliPermissionPresets ?? own.cliPermissionPresets,
    )
    launch.cliPermissionModes = replacedEntries(
      own.cliPermissionModes,
      launch.cliPermissionModes ?? own.cliPermissionModes,
    )
  }
  if (Object.keys(runtimes).length > 0)
    // A CLI that has no command of its own here and no models left has nothing to keep.
    launch.cliRuntimes = Object.fromEntries(
      Object.entries(runtimes).map(([cli, own]) => [cli, own.command || own.models || own.removedModels ? own : null]),
    )
  if (Object.keys(launch).length > 0) writes.launch = launch as AgentLaunchSettingsPatch
  if (Object.keys(textGeneration).length > 0)
    writes.textGeneration = normalizeTextGenerationSettings({ ...sources.textGeneration, ...textGeneration })
  if (Object.keys(settledChats).length > 0)
    writes.settledChats = normalizeSettledChatsSettings({ ...sources.settledChats, ...settledChats })
  return writes
}
