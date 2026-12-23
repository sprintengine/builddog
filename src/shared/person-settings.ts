/**
 * Which settings are the person's own, and which belong to one machine.
 *
 * A desktop reaches servers of its own: one in each WSL distribution, one on
 * each SSH machine and one in each chat container. Each of them keeps its own
 * stores, and a window's Settings writes only to the desktop's server. So a
 * setting that a chat's own server reads, and that the person means for every
 * chat, has to be carried to those servers. The desktop's server hands each of
 * them the person's settings when it connects and again whenever one of them
 * changes (`server/core/person-settings-push.ts`), and the server takes them as
 * its own (`server/core/person-settings-receiver.ts`). The person's other
 * desktops are not sent this push. They keep the same settings through the
 * home machine, one setting at a time (`person-preferences.ts`).
 *
 * Every field of the launch settings is named below, and the type check fails
 * for a field that is not, so a new setting cannot be added without deciding
 * whether it travels. The reaches are:
 *
 * - `person`: the person's choice, carried to every server that the desktop
 *   owns, and to the person's other desktops through the home machine. Two are
 *   not sent to another desktop: `lastSelectedCli` and `agentSetup`.
 * - `machine`: about this machine, its folders or its own desktop, and kept there.
 * - `distribution`: kept on the desktop about one WSL distribution, and handed
 *   to that distribution's server alone, which takes it as its own.
 * - `pending`: not decided yet, and kept where it is until it is.
 *
 * docs/launch-settings-ownership.md describes the mechanism and this list.
 */
import type {
  AgentLaunchCliRuntimeSettings,
  AgentLaunchSettings,
  AgentLaunchSettingsPatch,
  AgentSetupMode,
  PersonLaunchSettings,
  PersonMachineSettings,
  PersonSettings,
  PersonSettledChatsSettings,
  TextGenerationSettings,
} from '../../packages/studio-protocol/src/public'
import { parseEnvironmentRoute } from '../../packages/studio-protocol/src/environment'
import { LOCAL_HOST_ID, wslHostId, type ExecutionHostSettings } from './execution-host'
import type { SettledChatsSettings } from './workspace-settlement'

export type SettingReach = 'person' | 'machine' | 'distribution' | 'pending'

/** Where each field of the launch settings belongs. `split` is decided member by member, below. */
export const LAUNCH_SETTINGS_REACH = {
  // A CLI's command is a path on one machine; the models that the person added and hid are theirs.
  cliRuntimes: 'split',
  // Each WSL distribution's entry, kept on the desktop: see HOST_SETTINGS_REACH.
  hosts: 'split',
  // The names that the person gave their machines are items of the home machine's
  // own (`server/home-machine/items.ts`), and a server that a desktop owns names no machine.
  machineMarks: 'machine',
  // The person's saved layout templates are items of the home machine's own
  // too, and a server that a desktop owns draws no layout.
  layoutTemplates: 'machine',
  // A stdio MCP server's command may not exist on another machine. The owner has not decided.
  mcp: 'pending',
  // Keyed by a project's folder on this machine.
  projectKnowledgeRoots: 'machine',
  // A desktop hands it to its own servers, but the home machine never sends it to
  // another desktop (`DESKTOP_LAUNCH_FIELDS`). It changes with every use, so two
  // desktops in use would clash over it all day, and the backups of those
  // clashes would push out the ones that matter. It can also name an agent
  // that the other desktop does not have.
  lastSelectedCli: 'person',
  // The permission level that a spawn defaults to, overall and for each CLI,
  // is the person's choice in the same way as the CLI is: a chat that an
  // agent starts in WSL without naming a level gets the one chosen here.
  lastAgentSpawnPermissionPreset: 'person',
  cliPermissionPresets: 'person',
  cliPermissionModes: 'person',
  // Where chats were started, by folders on this machine.
  projectUsage: 'machine',
  worktreeBranchPrefix: 'person',
  autoCompactChats: 'person',
  // Keyed by a project's folder on this machine.
  projectNewChatWorktree: 'machine',
  // Dog's chat lives on the desktop's own server, which a window asks for it.
  dog: 'machine',
  // The long-lived agents are this desktop's own, and so is the container that they run in.
  residents: 'machine',
  speech: 'person',
} as const satisfies Record<keyof AgentLaunchSettings, SettingReach | 'split'>

/** Each member of a CLI's runtime. */
export const CLI_RUNTIME_REACH = {
  command: 'machine',
  models: 'person',
  removedModels: 'person',
} as const satisfies Record<keyof AgentLaunchCliRuntimeSettings, SettingReach>

/** Each member of a WSL distribution's entry, as the desktop keeps it. */
export const HOST_SETTINGS_REACH = {
  // Whether new chats are offered there, and how Windows reaches its server: the desktop's.
  enabled: 'machine',
  serverTransport: 'machine',
  // The plain terminals that the desktop opens there with `wsl.exe`.
  shell: 'machine',
  cliCommands: 'distribution',
  env: 'distribution',
} as const satisfies Record<keyof ExecutionHostSettings, SettingReach>

/** Settings ▸ Settled chats, member by member. */
export const SETTLED_CHATS_REACH = {
  settleOnPullRequestMerge: 'person',
  keepChatsWithOpenPullRequest: 'person',
  autoSettleAfterDays: 'person',
} as const satisfies Record<keyof SettledChatsSettings, SettingReach>

/** Model-written titles and the commit and pull request writing style, member by member. */
export const TEXT_GENERATION_REACH = {
  enabled: 'person',
  engine: 'person',
  writingStyle: 'person',
} as const satisfies Record<keyof TextGenerationSettings, SettingReach>

/**
 * The person's settings that are kept in stores of their own, beside the
 * launch settings. The first four travel in the same push. The rest are
 * named so that the list says what is still to be decided.
 */
export const OTHER_SETTINGS_REACH = {
  textGeneration: 'person',
  settledChats: 'person',
  usageLimitAutoResume: 'person',
  // Which setup the agents read: BuildDog's own folders or the person's global
  // ones. A desktop hands it to its own servers, but the home machine never
  // sends it to another desktop (`person-preferences.ts`): a desktop in the
  // global setup syncs no setup files, so one desktop's choice would silently
  // stop, or start, the sync of every other one's agents.
  agentSetup: 'person',
  // The agents that the person added: each is a program, with its keys, on this one computer.
  customAgents: 'machine',
  notifications: 'pending',
  approvalRules: 'pending',
} as const satisfies Record<string, SettingReach>

type PersonLaunchKey = {
  [K in keyof typeof LAUNCH_SETTINGS_REACH]: (typeof LAUNCH_SETTINGS_REACH)[K] extends 'person' ? K : never
}[keyof typeof LAUNCH_SETTINGS_REACH]

// A field marked `person` that the push does not carry, or one that it carries
// without the mark, fails the type check here.
const launchFieldsMatch: [PersonLaunchKey] extends [keyof PersonLaunchSettings]
  ? [keyof PersonLaunchSettings] extends [PersonLaunchKey]
    ? true
    : false
  : false = true
void launchFieldsMatch

/** The launch settings' fields that travel, in the order that the list names them. */
export const PERSON_LAUNCH_FIELDS = (Object.keys(LAUNCH_SETTINGS_REACH) as Array<keyof AgentLaunchSettings>).filter(
  (field): field is PersonLaunchKey => LAUNCH_SETTINGS_REACH[field] === 'person',
)

/** The ones that the home machine keeps the same on the person's desktops too. */
export const DESKTOP_LAUNCH_FIELDS = PERSON_LAUNCH_FIELDS.filter((field) => field !== 'lastSelectedCli')

/** What the desktop reads the person's settings from. */
export type PersonSettingsSources = {
  launch: AgentLaunchSettings
  textGeneration: TextGenerationSettings
  /** Null while the desktop has not heard the person's choice. */
  settledChats: SettledChatsSettings | null
  usageLimitAutoResume: boolean
  agentSetup: AgentSetupMode
}

/**
 * The person's settings for the server at `route`: the same for every
 * server, and for a WSL distribution its own entry beside them.
 */
export function personSettingsFor(sources: PersonSettingsSources, route: string): PersonSettings {
  const { launch } = sources
  const cliModels: PersonSettings['cliModels'] = {}
  for (const [cli, runtime] of Object.entries(launch.cliRuntimes)) {
    if (!runtime.models && !runtime.removedModels) continue
    cliModels[cli] = {
      ...(runtime.models ? { models: [...runtime.models] } : {}),
      ...(runtime.removedModels ? { removedModels: [...runtime.removedModels] } : {}),
    }
  }
  const parsed = parseEnvironmentRoute(route)
  const machine = parsed?.kind === 'wsl' ? machineSettingsOf(launch.hosts[wslHostId(parsed.distro)]) : null
  return {
    launch: {
      lastSelectedCli: launch.lastSelectedCli,
      lastAgentSpawnPermissionPreset: launch.lastAgentSpawnPermissionPreset,
      cliPermissionPresets: { ...launch.cliPermissionPresets },
      cliPermissionModes: { ...launch.cliPermissionModes },
      worktreeBranchPrefix: launch.worktreeBranchPrefix,
      autoCompactChats: launch.autoCompactChats,
      speech: launch.speech ?? null,
    },
    cliModels,
    textGeneration: sources.textGeneration,
    ...(sources.settledChats ? { settledChats: settledChatsOf(sources.settledChats) } : {}),
    usageLimitAutoResume: sources.usageLimitAutoResume,
    agentSetup: sources.agentSetup,
    ...(machine ? { machine } : {}),
  }
}

/** A distribution's entry as its server takes it. A distribution with no entry is sent an empty one, which clears what it held. */
function machineSettingsOf(entry: ExecutionHostSettings | undefined): PersonMachineSettings {
  return { cliCommands: { ...entry?.cliCommands }, env: { ...entry?.env } }
}

function settledChatsOf(settings: SettledChatsSettings): PersonSettledChatsSettings {
  return {
    settleOnPullRequestMerge: settings.settleOnPullRequestMerge,
    keepChatsWithOpenPullRequest: settings.keepChatsWithOpenPullRequest,
    autoSettleAfterDays: settings.autoSettleAfterDays,
  }
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

const stringList = (value: unknown): string[] | undefined =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : undefined

const stringRecord = (value: unknown): Record<string, string> =>
  isRecord(value)
    ? Object.fromEntries(
        Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'),
      )
    : {}

/**
 * The write that makes a server's launch settings what the desktop sent. The
 * person's fields are replaced. Each CLI keeps the command that this server
 * holds, unless the push is a WSL distribution's, whose commands are the ones
 * that its desktop keeps for it; the models that the person added and hid are
 * the desktop's, and a CLI that the desktop names none for has none here. A
 * distribution's environment is kept as this machine's own (`hosts.local`),
 * which every launch here exports. A field of a shape that this build does not
 * know is passed on as it came, and the store's normalizer drops it.
 */
export function personLaunchSettingsPatch(own: AgentLaunchSettings, pushed: PersonSettings): AgentLaunchSettingsPatch {
  const launch: Partial<PersonLaunchSettings> = isRecord(pushed.launch) ? pushed.launch : {}
  const speech = isRecord(launch.speech) ? launch.speech : null
  const patch: AgentLaunchSettingsPatch = {
    lastSelectedCli: launch.lastSelectedCli ?? null,
    worktreeBranchPrefix: launch.worktreeBranchPrefix ?? null,
    autoCompactChats: launch.autoCompactChats ?? null,
    // Nothing chosen on the desktop returns each member to its default here.
    speech: speech ?? { provider: null, polish: null, language: null, dictionary: [] },
  }
  // The permission defaults are left alone by a desktop older than them,
  // rather than cleared. Otherwise each CLI's entry is the desktop's, and an
  // entry that the desktop does not have is removed here.
  if ('lastAgentSpawnPermissionPreset' in launch) {
    patch.lastAgentSpawnPermissionPreset = launch.lastAgentSpawnPermissionPreset ?? null
  }
  if ('cliPermissionPresets' in launch) {
    // The modes go in the same write: a preset entry drops its CLI's mode unless the write names one.
    patch.cliPermissionPresets = replacedEntries(own.cliPermissionPresets, launch.cliPermissionPresets)
    patch.cliPermissionModes = replacedEntries(own.cliPermissionModes, launch.cliPermissionModes)
  }

  const chosen = isRecord(pushed.cliModels) ? pushed.cliModels : {}
  const machine = isRecord(pushed.machine) ? pushed.machine : null
  const commands = machine ? stringRecord(machine.cliCommands) : null
  const runtimes: NonNullable<AgentLaunchSettingsPatch['cliRuntimes']> = {}
  for (const cli of new Set([
    ...Object.keys(own.cliRuntimes),
    ...Object.keys(chosen),
    ...Object.keys(commands ?? {}),
  ])) {
    const models = isRecord(chosen[cli]) ? chosen[cli] : {}
    const added = stringList(models.models)
    const removed = stringList(models.removedModels)
    // An empty command is found on the machine's own PATH, as a WSL launch from the desktop finds it.
    const command = commands ? (commands[cli] ?? '').trim() : (own.cliRuntimes[cli]?.command ?? '')
    if (!command && !added && !removed) {
      if (own.cliRuntimes[cli]) runtimes[cli] = null
      continue
    }
    runtimes[cli] = { command, ...(added ? { models: added } : {}), ...(removed ? { removedModels: removed } : {}) }
  }
  patch.cliRuntimes = runtimes

  if (machine) {
    const env = stringRecord(machine.env)
    if (Object.keys(env).length > 0) patch.hosts = { [LOCAL_HOST_ID]: { enabled: true, cliCommands: {}, env } }
    else if (own.hosts[LOCAL_HOST_ID]) patch.hosts = { [LOCAL_HOST_ID]: null }
  }
  return patch
}

/** Each entry that was pushed, and a removal for each entry here that was not. */
export function replacedEntries<T>(own: Record<string, T>, pushed: unknown): Record<string, T | null> {
  const next: Record<string, T | null> = isRecord(pushed) ? { ...(pushed as Record<string, T>) } : {}
  for (const key of Object.keys(own)) if (!Object.hasOwn(next, key)) next[key] = null
  return next
}

/** The environment that every launch on this machine exports, as a desktop handed it to a WSL distribution. */
export function machineLaunchEnvOf(settings: Pick<AgentLaunchSettings, 'hosts'>): Readonly<Record<string, string>> {
  return settings.hosts[LOCAL_HOST_ID]?.env ?? {}
}
