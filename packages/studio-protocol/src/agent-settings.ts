import {
  studioNoParams,
  studioParams,
  studioParamsRefused,
  type StudioMethodDefinition,
  type StudioMethodTable,
  type StudioParamsRefusal,
  type StudioParsed,
  type StudioTopicTable,
} from './contract.js'
import type {
  AgentCli,
  CliPermissionPreset,
  CliRuntimeSettings,
  ExecutionHostId,
  McpServerConfig,
  McpSettings,
} from './agents.js'
import {
  STUDIO_AGENT_RUNTIMES_CAPABILITY,
  STUDIO_AGENT_SETTINGS_CAPABILITY,
  STUDIO_AGENT_REGISTRY_CAPABILITY,
  STUDIO_CUSTOM_AGENTS_CAPABILITY,
  STUDIO_MCP_SERVER_FORM_CAPABILITY,
  STUDIO_LAYOUT_TEMPLATES_SYNC_CAPABILITY,
  STUDIO_MACHINE_MARKS_SYNC_CAPABILITY,
} from './handshake.js'
import type { AgentFailure } from './conversation.js'
import {
  CUSTOM_AGENT_LIMITS,
  isCustomAgentCli,
  isRegistryAgentId,
  isRegistryAgentVersion,
  type CustomAgentInput,
  type CustomAgentListing,
  type CustomAgentSaveResult,
  type CustomAgentVariable,
  type RegistryAgentsResult,
} from './custom-agents.js'
import { MCP_SERVER_LIMITS, type McpServerInput, type McpServerSaveResult, type McpServerValue } from './mcp-servers.js'
import type { ProjectKnowledgeValue } from './agent-setup.js'
import type { DogSettings } from './dog.js'
import type { ResidentsSettings } from './residents.js'
import type { SpeechSettings } from './speech.js'
import type { AgentSetupMode } from './agent-sync.js'
import type { StudioChatLayoutRow } from './chat-layout.js'

// How a Studio runs its agents' CLIs, and the settings every launch reads.
//
// Two capabilities, because two processes can hold them:
//
// - `agent-runtimes`: the CLIs on the Studio's machine and its WSL
//   distributions: detecting one, installing or updating it (`cliRuntimes.*`),
//   and whether each is behind its published version (`cliVersions.*`).
// - `agent-settings`: the launch settings (`launchSettings.*`), the models
//   each CLI reports about itself (`cliModels.*`), and the short texts a CLI
//   writes for Studio: a chat's title (`textGeneration.*`) and a commit
//   message (`commitMessage.*`), and the person's settings that a desktop
//   hands each server that it owns (`personSettings.apply`).
//
// Grants. Reading what can run is `providers:read`; installing or updating a
// CLI keeps the machine, `environment:maintain`; a CLI's own `command` is an
// owner's to name, as everywhere on this protocol (a Studio refuses it from
// any other grant, by its params). The launch settings are an owner's: they
// hold the program each CLI and MCP server runs on the machine, the arguments
// a preset adds, and the MCP servers' environment, which carries their keys.
// A title and a commit message run one of this machine's agent CLIs outside
// any chat, for the window's own boxes (a chat's name, the commit message
// field), and a commit message reads a checkout on this disk: an owner's by
// declaration, under `conversation:operate`, and never a paired device's that
// does not hold the owner's grant.
//
// `src/shared` re-exports each type under the name the app has always used.

// ── CLI runtimes ────────────────────────────────────────────────────────────

/** Whether an agent CLI is installed and runnable, as a probe found it. */
export type CliDetectResult = {
  cli: AgentCli
  binary: string
  installed: boolean
  version: string | null
  resolvedPath: string | null
  /** The machine the probe ran on (`local`, or a WSL distribution). */
  hostId: ExecutionHostId
  error: string | null
}

/**
 * One offered install path for a CLI on the machine. The command is the
 * Studio's own: `commandPreview` is shown before the person agrees to run it,
 * and a client never sends one.
 */
export type CliInstallMethodInfo = {
  id: string
  label: string
  /** Whether the method's prerequisite (`npm`, `brew`) is on PATH. */
  available: boolean
  unavailableReason: string | null
  recommended: boolean
  commandPreview: string
  /** The platform bucket this method was resolved from (`darwin`, `linux`, `win32`, `wsl`). */
  platform: string
}

export type CliInstallInput = { cli: AgentCli; methodId: string }

/**
 * How an update ended, beside `ok`. `up_to_date`: the registry had nothing
 * newer, so nothing ran. `unchanged`: it ran and the version did not move
 * (`ok` is false). `manual`: nothing ran, because the Studio could not tell
 * what installed the CLI or could not run what did; `manualCommand` is what to
 * run by hand. Absent on an install.
 */
export type CliUpdateOutcome = 'updated' | 'up_to_date' | 'unchanged' | 'manual' | 'failed'

export type CliInstallResult = {
  ok: boolean
  cli: AgentCli
  installed: boolean
  version: string | null
  resolvedPath: string | null
  log: string
  error: string | null
  outcome?: CliUpdateOutcome
  /** What ran, as a person would type it. */
  command?: string
  /** The command to run by hand when the outcome is `manual`; null when none can be named. */
  manualCommand?: string | null
  /** The version found before an update, and the newest the registry published (null when it did not answer). */
  previousVersion?: string | null
  latestVersion?: string | null
  /** What kind of failure it was, when known; `error` stays the words. */
  failure?: AgentFailure
  /**
   * The code that an update's command exited with, when it ran and exited
   * with a code other than 0.
   */
  exitCode?: number
}

/** Where one CLI's update stands. */
export type CliUpdateAllState = 'queued' | 'updating' | 'updated' | 'unchanged' | 'failed'

export type CliUpdateAllItem = {
  hostId: ExecutionHostId
  cli: AgentCli
  /** The version found before the update, and the one published. */
  from: string | null
  latest: string | null
  /** The version found after it, once it has run. */
  to?: string | null
  state: CliUpdateAllState
  error?: string
}

export type CliUpdateAllResult = { ok: true; items: CliUpdateAllItem[] } | { ok: false; message: string }

/**
 * The runtime a detection, an install or an update runs against: the program
 * (an owner's to name) and the machine. Absent, the CLI's own binary on this
 * machine.
 */
export type CliRuntimeTarget = Pick<Partial<CliRuntimeSettings>, 'command' | 'hostId'>

// ── CLI versions ────────────────────────────────────────────────────────────

/**
 * Whether an installed CLI is behind the newest version its registry
 * publishes. `unknown` (no package, an unparsable version, a registry that did
 * not answer) is never shown as up to date.
 */
export type CliVersionAdvisoryStatus = 'current' | 'behind_latest' | 'unknown'

/**
 * What an Update runs, chosen by the Studio from the manifest and where the
 * binary is; a client shows it. `manual`: the Studio will not run it, and a
 * client offers it to copy instead of an Update button. The package managers
 * past npm and `manual` are later than the rest; a client reads `kind` as a
 * label at most.
 */
export type CliUpdateCommand = {
  kind: 'cli-updater' | 'brew' | 'npm' | 'install-method' | 'pnpm' | 'bun' | 'yarn' | 'volta' | 'mise' | 'manual'
  command: string
  manual?: boolean
}

export type CliVersionAdvisory = {
  cli: AgentCli
  /** The machine the installed version was found on. The same CLI can be current on one and behind on another. */
  hostId: ExecutionHostId
  status: CliVersionAdvisoryStatus
  currentVersion: string | null
  latestVersion: string | null
  updateCommand: CliUpdateCommand | null
  checkedAt: string
}

export type CliVersionAdvisoryMap = Partial<Record<AgentCli, CliVersionAdvisory>>

/** One map per machine the Studio checks. A machine absent here has not been detected yet. */
export type CliVersionHostAdvisories = Partial<Record<ExecutionHostId, CliVersionAdvisoryMap>>

export type CliVersionAdvisoriesInput = {
  /** Bypass the registry cache, and answer even while version checks are off. */
  force?: boolean
  /** Detect every CLI on every machine again first (Settings' Re-check). */
  detect?: boolean
}

export type CliVersionAdvisoriesResult =
  | {
      ok: true
      advisories: CliVersionHostAdvisories
      checkedAt: string
      /** Outdated CLIs not yet announced at this version: a toast fires once per machine, CLI and version. */
      newlyOutdated?: CliVersionAdvisory[]
    }
  | { ok: false; message: string }

// ── CLI models ──────────────────────────────────────────────────────────────

/** One model as a CLI described it. Only `id`, what `--model` takes, is certain. */
export type DiscoveredCliModel = {
  id: string
  displayName?: string
  description?: string
  /** The id the CLI says this alias resolves to: display only, never identity. */
  resolvedModel?: string
  contextWindow?: number
  effortLevels?: string[]
  defaultEffort?: string
  supportsFastMode?: boolean
  /** When a probe on this machine first listed the id (ISO), carried forward on every refresh. */
  firstSeenAt?: string
}

/** What one CLI last reported: by a subprocess (`argv-probe`) or the agent SDK (`agent-sdk`). */
export type DiscoveredCliModelCatalog = {
  models: DiscoveredCliModel[]
  fetchedAt: string
  source: 'argv-probe' | 'agent-sdk'
  /** The version that reported them, for diagnosing a stale catalog. */
  cliVersion?: string
}

export type CliModelDiscoveryInput = {
  /** Per-CLI command and machine overrides, so a probe runs the binary a launch would. */
  cliRuntimes?: Partial<Record<string, Partial<CliRuntimeSettings>>>
  /** Only these CLIs; every registered one when absent. */
  clis?: string[]
  /** Ignore the freshness window and probe again (Settings' Refresh models). */
  force?: boolean
  /** The catalogs the client holds, so a refresh carries each row's `firstSeenAt` forward. */
  previous?: Partial<Record<string, DiscoveredCliModelCatalog>>
}

export type CliModelDiscoverySkipReason = 'not-installed' | 'no-probe' | 'fresh'

export type CliModelDiscoveryEntry = {
  cli: string
  /** The catalog to store, or null when nothing changed or the probe was skipped. */
  catalog: DiscoveredCliModelCatalog | null
  skipped?: CliModelDiscoverySkipReason
  /** Plain words for Settings; a failed probe never empties the list. */
  error?: string
}

/**
 * One model the Studio's model manifest knows for a CLI. Only `id`, what
 * `--model` takes, is required; a member a reader does not know is skipped.
 */
export type CliModelManifestModel = {
  id: string
  displayName?: string
  /** Other ids the CLI takes for the same model (`opus`); a reported alias is this model's row. */
  aliases?: string[]
  /** `legacy`: still runs, not offered unless the CLI lists it. */
  status?: 'current' | 'legacy'
  /** When it came out (`YYYY-MM-DD`): a picker marks it New for a week. */
  releasedAt?: string
  /** The oldest CLI version that runs it; absent when nobody has said. */
  minCliVersion?: string
  /** It takes a reasoning level. */
  reasoning?: boolean
}

export type CliModelManifestCli = {
  /** The id a launch with no `--model` runs, when known. */
  defaultModel?: string
  models: CliModelManifestModel[]
}

/**
 * The models the Studio knows for each CLI beyond what an installed CLI
 * reports, so an older CLI's list is not the only word on what exists. Shipped
 * with the app and refreshed from the repository; `updatedAt` orders copies,
 * and a copy is never replaced by an older one.
 */
export type CliModelManifest = {
  schemaVersion: 1
  updatedAt: string
  clis: Record<string, CliModelManifestCli>
}

export type CliModelDiscoveryResult = {
  entries: CliModelDiscoveryEntry[]
  startedAt: string
  finishedAt: string
  /** The Studio's model manifest, newest it holds. */
  manifest?: CliModelManifest
}

// ── Text generation ─────────────────────────────────────────────────────────

/** The CLI, model and reasoning a short text is written with. */
export type TextGenerationEngine = { cli: string; model: string; reasoning?: string }

/**
 * `unsupported`: no backend for the CLI, or a request in no known shape;
 * `unavailable`: not installed; `transport`: the CLI failed or answered
 * nothing readable; `guardrail`: it answered, not with a usable text;
 * `cancelled`: the person called it off.
 */
export type TextGenerationFailureCode =
  'unsupported' | 'unavailable' | 'timeout' | 'transport' | 'guardrail' | 'cancelled'

export type TextGenerationFailure = { ok: false; code: TextGenerationFailureCode; message: string }

export type TextGenerationResult = { ok: true; value: string; ms: number } | TextGenerationFailure

/** Per-CLI command and machine overrides, as a launch would run it. */
export type TextGenerationCliRuntimeOverrides = Record<
  string,
  { command?: string; hostId?: ExecutionHostId } | undefined
>

export type ChatTitleRequest = {
  prompt: string
  engine: TextGenerationEngine
  cliRuntimes?: TextGenerationCliRuntimeOverrides
  timeoutMs?: number
}

export const WRITING_STYLE_MODES = ['repository', 'conventional', 'custom'] as const
export type WritingStyleMode = (typeof WRITING_STYLE_MODES)[number]

export type TextGenerationWritingStyle = {
  mode: WritingStyleMode
  /** The person's own guide, used under `custom`; kept while another mode is chosen. */
  instructions: string
}

export type TextGenerationSettings = {
  enabled: boolean
  engine: TextGenerationEngine | null
  writingStyle: TextGenerationWritingStyle
}

export type CommitMessageText = { subject: string; body: string; message: string }

export type CommitMessageResult = { ok: true; value: CommitMessageText; ms: number } | TextGenerationFailure

export type CommitMessageDraftRequest = {
  /** The checkout whose staged changes are described. */
  repoRoot: string
  engine: TextGenerationEngine
  cliRuntimes?: TextGenerationCliRuntimeOverrides
  /** What `commitMessage.cancel` names. */
  draftId?: string
  writingStyle?: TextGenerationWritingStyle
}

// ── Launch settings ─────────────────────────────────────────────────────────

/** The kinds a machine is drawn as. */
export const MACHINE_KINDS = [
  'laptop',
  'desktop',
  'mini',
  'tower',
  'server',
  'cloud',
  'container',
  'board',
  'wsl',
] as const
export type MachineKind = (typeof MACHINE_KINDS)[number]

export const MACHINE_COLOURS = ['blue', 'teal', 'cyan', 'orange', 'yellow', 'violet', 'red', 'neutral'] as const
export type MachineColour = (typeof MACHINE_COLOURS)[number]

/** The longest name a person can give a machine; a longer one is cut to it. */
export const MACHINE_NAME_MAX_LENGTH = 40

/**
 * A person's override for one machine. Absent fields read as the default.
 * `name` is what the owner calls the machine in place of its host name. The
 * owner's desktops keep their overrides the same (`machineMarks.*`), and a
 * desktop tells a paired phone its own name in its identity.
 */
export type MachineMarkSetting = { kind?: MachineKind; colour?: MachineColour; name?: string }
/** Overrides, keyed by machine id. */
export type MachineMarkSettings = Record<string, MachineMarkSetting>

/**
 * One machine's mark as the owner's desktops trade it: the machine's id as
 * the sender keys it (the sender itself as `tailnet:<its short host name>`),
 * the mark (null for one returned to its defaults), and when it last changed,
 * in epoch milliseconds. The later change wins.
 */
export type MachineMarkSyncEntry = { id: string; mark: MachineMarkSetting | null; at: number }

/** The most entries that one list or offer carries. */
export const MACHINE_MARK_SYNC_MAX_ENTRIES = 512

/**
 * A chat layout that the owner saved as a template, as the owner's desktops
 * keep it (`layoutTemplates.*`): its name and its layout. It is kept by an id
 * that the desktop which saved it made.
 */
export type LayoutTemplateSetting = { name: string; layout: StudioChatLayoutRow }
/** Saved layout templates, keyed by the template's id. */
export type LayoutTemplateSettings = Record<string, LayoutTemplateSetting>

/**
 * One saved layout template as the owner's desktops trade it: its id, the
 * template (null once it is deleted), and when it last changed, in epoch
 * milliseconds. The later change wins, and a delete is kept as a change too.
 */
export type LayoutTemplateSyncEntry = { id: string; template: LayoutTemplateSetting | null; at: number }

/** The most entries that one list or offer of templates carries. */
export const LAYOUT_TEMPLATE_SYNC_MAX_ENTRIES = 512

/** One machine's settings other than this one's: its commands, environment and shell. */
export type ExecutionHostSettings = {
  /** WSL: offered as a machine for new chats. */
  enabled: boolean
  /** Per-CLI command override on this machine. Blank or absent uses the CLI's own binary name. */
  cliCommands: Record<string, string>
  /** Extra environment exported into every launch on this machine. */
  env: Record<string, string>
  /** The plain-terminal shell; absent uses the machine's default. */
  shell?: string
  /** WSL: how Windows reaches the Studio server inside the distribution, which holds its chats. */
  serverTransport?: 'auto' | 'stdio'
}

/** One project's uses, folded into a running score. */
export type ProjectUsage = { score: number; scoredAt: number; lastUsedAt: number; useCount: number }
export type ProjectUsageMap = Record<string, ProjectUsage>

export type AgentLaunchCliRuntimeSettings = {
  command: string
  models?: string[]
  /** Ids the person hid from this CLI's picker; a refresh does not bring them back. */
  removedModels?: string[]
}

/** What every launch on the Studio reads. */
export type AgentLaunchSettings = {
  cliRuntimes: Record<string, AgentLaunchCliRuntimeSettings>
  /**
   * Per-machine settings, keyed by host id (`wsl:<distro>`). The local machine
   * has no entry in normal use: its commands live on `cliRuntimes`.
   */
  hosts: Partial<Record<ExecutionHostId, ExecutionHostSettings>>
  /**
   * The kind and colour a person chose for a machine (Settings › Machines),
   * keyed by its machine id (`shared/machine-identity`): a WSL host id,
   * `ssh:<host>` or `tailnet:<name>`. A machine with no entry wears its
   * defaults. Kept beside `hosts` and written the same way, per machine.
   */
  machineMarks: MachineMarkSettings
  /**
   * The chat layouts that the owner saved as templates, by id, kept the same
   * on all of the owner's desktops. Absent, there are none. Which template a
   * device last picked is that device's own, and is not here.
   */
  layoutTemplates?: LayoutTemplateSettings
  mcp: McpSettings
  /**
   * Each project's knowledge base, keyed by the project's folder: a
   * `KnowledgeBaseSetting`, or a path relative to the project as it was kept
   * before the kinds (read as that folder).
   */
  projectKnowledgeRoots: Record<string, ProjectKnowledgeValue | null>
  /**
   * The CLI a spawn defaults to when the caller names none. `null` = never
   * chosen; the reader applies its own default rather than inventing one.
   */
  lastSelectedCli: string | null
  /** The permission preset an agent spawn defaults to. `null` = never chosen. */
  lastAgentSpawnPermissionPreset: CliPermissionPreset | null
  /**
   * The permission preset a spawn on each CLI launches with, keyed by CLI id:
   * what the spawn footer's picker last chose for that runtime. A CLI with no
   * entry falls back to `lastAgentSpawnPermissionPreset`. Per CLI and not per
   * model, because a person trusts a runtime in a repository, and skipping
   * Claude Code's prompts is not lifting Codex's sandbox (owner ruling
   * 2026-09-24). Main owns it so
   * a launch with no window open, and every window, read the same choice.
   */
  cliPermissionPresets: Record<string, CliPermissionPreset>
  /**
   * The CLI's own mode chosen with that preset, keyed by CLI id, for a CLI
   * whose choice is one of its modes other than the preset's own (Claude
   * Code's Accept edits, at Auto). A CLI with no entry runs the preset's own
   * mode. Read only beside the CLI's entry in `cliPermissionPresets`, which
   * stays the level everything else reasons with.
   */
  cliPermissionModes: Record<string, string>
  /**
   * Where chats were started, by project folder (`projectUsageKey`): each
   * project's frecency score, latest use and use count (`project-frecency.ts`).
   * Every project picker for a new chat lists by it, here and on a paired
   * phone through `workspace.list`. Kept beside `lastSelectedCli` because it is
   * the same kind of memory, of where launches went, and main records a chat
   * started from the phone with no window open.
   */
  projectUsage: ProjectUsageMap
  /**
   * What every worktree branch Studio names starts with (Settings ▸
   * Worktrees): `feat` names `feat/<name>`, and `''` names the branch `<name>`
   * alone. `null` = never chosen, which reads as `agent`, the prefix there
   * was before it could be chosen (`effectiveWorktreeBranchPrefix`). Kept
   * here because main names a launch's worktree with no window open, as it
   * reads every other launch input; held sanitized (`worktree-branch.ts`).
   */
  worktreeBranchPrefix: string | null
  /**
   * Whether a chat whose own menu leaves Auto compact unset (`autoCompactEnabled`
   * null) compacts by itself while it sits idle, just before its prompt cache
   * expires (Settings ▸ Agents). `null` = never chosen, which reads as
   * off. Kept here because main runs the compaction with no window open
   * (conversation-auto-compact.ts), as it reads every other launch input.
   */
  autoCompactChats: boolean | null
  /**
   * Where each project's New chat leaves its Worktree switch, keyed by project
   * root (`normalizeProjectRootKey`): true when its next new chat opens in a
   * worktree of its own, false when it opens with "No worktree". A project
   * with no entry opens with it on. Written when the person turns the switch
   * in a new chat there, from any client (`newChatMemory.set`), and kept on
   * the machine that runs the chats, so the phone and a paired desktop open
   * the switch where it was left (owner ruling 2026-12-03).
   */
  projectNewChatWorktree: Record<string, boolean>
  /**
   * Dog's settings (Settings ▸ Dog): whether he is turned on, his model, and
   * the size above which his chat compacts. Absent until someone chooses,
   * which reads as the defaults. Kept here because the Studio reads them with
   * no window open (`dog.ts`).
   */
  dog?: DogSettings
  /** The person's long-lived agents (`residents.ts`); absent until something was chosen. */
  residents?: ResidentsSettings
  /**
   * The person's dictation settings (`speech.ts`): the speech provider to
   * use, whether its polish runs, the language spoken and the dictionary.
   * Absent until someone chooses, which reads as the defaults. Kept here
   * because the Studio transcribes with no window open, for the phone.
   */
  speech?: SpeechSettings
}

/** The schema of the record the Studio keeps. */
export const AGENT_LAUNCH_SETTINGS_SCHEMA_VERSION = 2 as const

/** Names the process boundary a write came through, never the human. */
export type AgentLaunchSettingsActor = 'ui' | 'system'

export type AgentLaunchSettingsRecord = {
  schemaVersion: typeof AGENT_LAUNCH_SETTINGS_SCHEMA_VERSION
  /** Monotonic: a follower ignores a record at or below the revision it holds. */
  revision: number
  settings: AgentLaunchSettings
  changedAt: number
  lastWrite: { actor: AgentLaunchSettingsActor; at: string }
}

/**
 * A partial write to the Studio's record. Each field is independent, so two windows
 * editing different CLIs, different MCP servers or different knowledge roots
 * never overwrite each other with a stale copy of the rest.
 *
 * - `cliRuntimes`: per CLI, an entry replaces that CLI's runtime whole and
 *   `null` removes it. CLIs the patch does not name are untouched.
 * - `hosts`: the same, per machine.
 * - `machineMarks`: the same, per machine id.
 * - `layoutTemplates`: the same, per template id.
 * - `mcp.syncEnabled` sets the switch; `mcp.servers` upserts per server id,
 *   `null` removing that server.
 * - `projectKnowledgeRoots`: per project root, a value sets it and `null`
 *   removes the entry.
 * - `lastSelectedCli` and `lastAgentSpawnPermissionPreset` replace the value;
 *   `null` returns it to "never chosen".
 * - `cliPermissionPresets`: per CLI, a preset sets it and `null` removes the
 *   entry, so that CLI reads the app-wide default again. Either way the CLI's
 *   mode goes with it unless the same patch names one, so a window that knows
 *   only presets never leaves a mode behind under a preset it did not choose.
 * - `cliPermissionModes`: per CLI, a mode id sets it and `null` removes it.
 * - `projectUse` records one use of the project at that folder, at `at`
 *   (epoch milliseconds). It adds to what main holds rather than replacing it,
 *   so two windows and the phone each starting a chat all count.
 * - `worktreeBranchPrefix` replaces the prefix, sanitized; `null` returns it
 *   to "never chosen", which reads as `agent`.
 * - `autoCompactChats` replaces the default; `null` returns it to "never
 *   chosen", which reads as off.
 * - `projectNewChatWorktree`: per project root, a value sets where its New
 *   chat leaves the Worktree switch and `null` removes the entry.
 * - `dog`: each member named replaces Dog's setting; `null` returns it to its
 *   default. Members it does not name are untouched.
 * - `residents`: each member named replaces that setting of the long-lived
 *   agents, as Dog's do.
 * - `speech`: each member named replaces that dictation setting (`dictionary`
 *   whole); `null` returns it to its default. Members it does not name are
 *   untouched.
 */
export type AgentLaunchSettingsPatch = {
  cliRuntimes?: Record<string, AgentLaunchCliRuntimeSettings | null>
  /** Per host id, an entry replaces that host's settings whole and `null` removes them. */
  hosts?: Partial<Record<ExecutionHostId, ExecutionHostSettings | null>>
  /** Per machine id, an entry replaces that machine's mark whole and `null` returns it to the defaults. */
  machineMarks?: Record<string, MachineMarkSetting | null>
  /** Per template id, an entry replaces that saved layout template whole and `null` deletes it. */
  layoutTemplates?: Record<string, LayoutTemplateSetting | null>
  mcp?: {
    syncEnabled?: boolean
    servers?: Record<string, McpServerConfig | null>
  }
  projectKnowledgeRoots?: Record<string, ProjectKnowledgeValue | null>
  lastSelectedCli?: string | null
  lastAgentSpawnPermissionPreset?: CliPermissionPreset | null
  cliPermissionPresets?: Record<string, CliPermissionPreset | null>
  cliPermissionModes?: Record<string, string | null>
  projectUse?: { folderPath: string; at: number }
  worktreeBranchPrefix?: string | null
  autoCompactChats?: boolean | null
  projectNewChatWorktree?: Record<string, boolean | null>
  dog?: Partial<DogSettings>
  residents?: Partial<ResidentsSettings>
  speech?: Partial<SpeechSettings>
}

/** What a client reads first: the record (null until anything was written) and what launches use either way. */
export type AgentLaunchSettingsSnapshot = {
  record: AgentLaunchSettingsRecord | null
  settings: AgentLaunchSettings
  /** Whether `record` is on disk. */
  persisted: boolean
}

/** A write's answer: the record the Studio now holds, which the caller adopts, and whether it is on disk. */
export type AgentLaunchSettingsWriteAck = {
  ok: true
  record: AgentLaunchSettingsRecord
  changed: boolean
  persisted: boolean
}

// ── The person's settings ───────────────────────────────────────────────────

/** The launch settings that are the person's own: what a launch defaults to, wherever it runs. */
export type PersonLaunchSettings = Pick<
  AgentLaunchSettings,
  | 'lastSelectedCli'
  | 'lastAgentSpawnPermissionPreset'
  | 'cliPermissionPresets'
  | 'cliPermissionModes'
  | 'worktreeBranchPrefix'
  | 'autoCompactChats'
> & {
  /** Null when nothing was chosen, which reads as the defaults. */
  speech: SpeechSettings | null
}

/** The models that the person added to a CLI's picker and the ones that they hid from it. */
export type PersonCliModels = { models?: string[]; removedModels?: string[] }

/** Settings ▸ Settled chats. */
export type PersonSettledChatsSettings = {
  settleOnPullRequestMerge: boolean
  keepChatsWithOpenPullRequest: boolean
  autoSettleAfterDays: number
}

/**
 * A WSL distribution's own entry in its desktop's settings: the command that
 * runs each CLI there, and the environment that every launch there exports.
 */
export type PersonMachineSettings = { cliCommands: Record<string, string>; env: Record<string, string> }

/**
 * The settings that belong to the person rather than to a machine, as a
 * desktop hands them to each server that it owns: each WSL distribution, each
 * SSH machine and each chat container (`personSettings.apply`). The desktop
 * is the source: the server takes each push whole, and a later one replaces
 * it. `src/shared/person-settings.ts` lists which settings travel and which
 * stay on their machine.
 */
export type PersonSettings = {
  launch: PersonLaunchSettings
  /** Per CLI. The CLI's command is the machine's own, so it is not here. */
  cliModels: Record<string, PersonCliModels>
  textGeneration: TextGenerationSettings
  /** Absent while the desktop has not yet heard the person's choice. */
  settledChats?: PersonSettledChatsSettings
  /** Whether a chat that a usage limit stopped is sent on by itself once the limit resets. */
  usageLimitAutoResume: boolean
  /** Which setup the agents read (`agentSync.setSetup`). Absent from a desktop older than the field. */
  agentSetup?: AgentSetupMode
  /** Sent to a WSL distribution only: its own entry, which it takes as its own CLI commands and launch environment. */
  machine?: PersonMachineSettings
}

// ── Methods ─────────────────────────────────────────────────────────────────

type Commanded<T> = { commandId: string } & T

export type StudioAgentSettingsMethodMap = {
  /** Probe one CLI on one machine; the Studio's shared answer takes the result on. */
  'cliRuntimes.detect': { params: { cli: AgentCli; runtime?: CliRuntimeTarget }; result: CliDetectResult }
  'cliRuntimes.installMethods': {
    params: { cli: AgentCli; runtime?: CliRuntimeTarget }
    result: { methods: CliInstallMethodInfo[] }
  }
  /**
   * Install a CLI by one of the Studio's own methods. One install or update of
   * a CLI on a machine runs at a time: a second of the same kind joins it and
   * is answered the same; one of the other kind is answered `ok: false`. The
   * output streams on `cliRuntimes.output`.
   */
  'cliRuntimes.install': {
    params: Commanded<CliInstallInput & { runtime?: CliRuntimeTarget }>
    result: CliInstallResult
  }
  /** Update a CLI: its own updater where it has one, else its install again. As `install` for the rest. */
  'cliRuntimes.update': { params: Commanded<{ cli: AgentCli; runtime?: CliRuntimeTarget }>; result: CliInstallResult }
  /** Update every outdated CLI on every machine; asked while one runs, it joins it. Progress on `cliRuntimes.updateAllProgress`. */
  'cliRuntimes.updateAll': { params: Commanded<Record<never, never>>; result: CliUpdateAllResult }
  'cliVersions.advisories': { params: CliVersionAdvisoriesInput; result: CliVersionAdvisoriesResult }
  /** Turn the version check on or off; answers what it now is. */
  'cliVersions.setEnabled': { params: Commanded<{ enabled: boolean }>; result: { enabled: boolean } }
  /** Probe the CLIs for their models. Every catalog a probe produced is pushed on `cliModels.changed` too. */
  'cliModels.discover': { params: CliModelDiscoveryInput; result: CliModelDiscoveryResult }
  'launchSettings.get': { params: Record<string, never>; result: AgentLaunchSettingsSnapshot }
  /** A partial write, read by the Studio's own normalizer: what it does not know is dropped. */
  'launchSettings.update': {
    params: Commanded<{ patch: AgentLaunchSettingsPatch }>
    result: AgentLaunchSettingsWriteAck
  }
  /** Every machine mark that this desktop keeps the same as the owner's other desktops, with when each changed. */
  'machineMarks.list': { params: Record<string, never>; result: { entries: MachineMarkSyncEntry[] } }
  /** Marks that another of the owner's desktops changed: each is taken where it is later than the one held here. */
  'machineMarks.offer': {
    params: Commanded<{ entries: MachineMarkSyncEntry[] }>
    result: { taken: number }
  }
  /** Every saved layout template that this desktop keeps the same as the owner's other desktops, deletes included, with when each changed. */
  'layoutTemplates.list': { params: Record<string, never>; result: { entries: LayoutTemplateSyncEntry[] } }
  /** Templates that another of the owner's desktops changed: each is taken where it is later than the one held here. */
  'layoutTemplates.offer': {
    params: Commanded<{ entries: LayoutTemplateSyncEntry[] }>
    result: { taken: number }
  }
  /**
   * The person's settings, from the desktop that owns this server, taken in
   * place of what this server held. A desktop's own server refuses it
   * (`unavailable`): its settings are the person's own choices.
   */
  'personSettings.apply': {
    params: Commanded<{ settings: PersonSettings }>
    result: Record<string, never>
  }
  /** The agents that the person added on this machine, without the values of their variables. */
  'customAgents.list': { params: Record<string, never>; result: { agents: CustomAgentListing[] } }
  /**
   * Add an agent, or change one. The Studio starts its program and saves it
   * only when it answers; one that does not is `ok: false`, and nothing changes.
   */
  'customAgents.save': { params: Commanded<{ agent: CustomAgentInput }>; result: CustomAgentSaveResult }
  /** The public ACP registry's agents, read when the person opens the list. */
  'customAgents.registry': { params: Record<string, never>; result: RegistryAgentsResult }
  /**
   * Install an agent of the registry at the version that its list has, or
   * bring an installed one to it. It is started and saved as `customAgents.save`
   * does, and one that does not answer changes nothing.
   */
  'customAgents.install': {
    params: Commanded<{ agentId: string; version: string }>
    result: CustomAgentSaveResult
  }
  /** Remove an agent and its variables, and stop its running chats. The chats stay. */
  'customAgents.remove': { params: Commanded<{ id: string }>; result: { removed: boolean } }
  /** Add an MCP server for this machine's agents, or change one. What is wrong with it is `ok: false`, in words. */
  'mcpServers.save': { params: Commanded<{ server: McpServerInput }>; result: McpServerSaveResult }
  /** The model-written titles setting, which the Studio titles its chats by. */
  'textGeneration.setSettings': {
    params: Commanded<{ settings: TextGenerationSettings }>
    result: Record<string, never>
  }
  /** A chat's title, from its first message. Never refused for what the CLI said: that is `ok: false`. */
  'textGeneration.chatTitle': { params: ChatTitleRequest; result: TextGenerationResult }
  /**
   * A commit message for a checkout's staged changes. Never refused for what
   * git or the CLI said; refused `not_found` for a folder this connection may
   * not name.
   */
  'commitMessage.draft': { params: CommitMessageDraftRequest; result: CommitMessageResult; errors: 'not_found' }
  /** Stop a draft this client started; its `draft` is answered `cancelled`. */
  'commitMessage.cancel': { params: { draftId: string }; result: Record<string, never> }
}

export type StudioAgentSettingsMethod = keyof StudioAgentSettingsMethodMap

export type StudioAgentSettingsTopicMap = {
  /** An install's or update's output, for one CLI on one machine (this one when `hostId` is absent). */
  'cliRuntimes.output': {
    params: { cli: AgentCli; hostId?: ExecutionHostId }
    payload: { chunk: string }
    stream: 'push'
  }
  /** Every item of an Update everything, each time one moves. */
  'cliRuntimes.updateAllProgress': {
    params: Record<string, never>
    payload: { items: CliUpdateAllItem[] }
    stream: 'push'
  }
  /** The advisories, when they moved. */
  'cliVersions.changed': { params: Record<string, never>; payload: CliVersionAdvisoriesResult; stream: 'push' }
  /** The catalogs a discovery pass produced, whoever started it. */
  'cliModels.changed': { params: Record<string, never>; payload: CliModelDiscoveryResult; stream: 'push' }
  /** The record after each write that changed it, whoever made it. */
  'launchSettings.changed': { params: Record<string, never>; payload: AgentLaunchSettingsRecord; stream: 'push' }
}

// ── Validation ──────────────────────────────────────────────────────────────

type Refusal = StudioParamsRefusal
const refuse = (message: string): Refusal => studioParamsRefused(message)

const COMMAND_ID = '"commandId" names this command: a string of 1 to 200 characters.'
const CLI = '"cli" names the CLI: a string of 1 to 200 characters.'
const HOST = '"hostId" is "local" or "wsl:<distribution>".'
const ENGINE = '"engine" is { cli, model, reasoning? }.'
const RUNTIMES = '"cliRuntimes" maps a CLI to { command?, hostId? }.'

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
}
function text(value: unknown, max: number): value is string {
  return typeof value === 'string' && value.length <= max
}
function hostId(value: unknown): value is ExecutionHostId {
  return value === 'local' || (typeof value === 'string' && value.startsWith('wsl:') && value.length <= 300)
}

/** A command, a machine, or neither; anything else is dropped. */
function runtimeTarget(value: unknown): CliRuntimeTarget | null {
  if (value === undefined || value === null) return {}
  if (!record(value)) return null
  if (value.command !== undefined && !text(value.command, 4096)) return null
  if (value.hostId !== undefined && !hostId(value.hostId)) return null
  return {
    ...(value.command === undefined ? {} : { command: value.command as string }),
    ...(value.hostId === undefined ? {} : { hostId: value.hostId as ExecutionHostId }),
  }
}

function cliAndRuntime(value: Record<string, unknown>): StudioParsed<{ cli: AgentCli; runtime?: CliRuntimeTarget }> {
  if (!id(value.cli)) return refuse(CLI)
  const runtime = runtimeTarget(value.runtime)
  if (!runtime) return refuse('"runtime" is { command?, hostId? }.')
  return studioParams({ cli: value.cli, ...(Object.keys(runtime).length > 0 ? { runtime } : {}) })
}

function commanded<P>(
  read: (value: Record<string, unknown>) => StudioParsed<P>,
): (value: Record<string, unknown>) => StudioParsed<Commanded<P>> {
  return (value) => {
    if (!id(value.commandId)) return refuse(COMMAND_ID)
    const parsed = read(value)
    return parsed.ok ? studioParams({ commandId: value.commandId, ...parsed.params }) : parsed
  }
}

/** Per-CLI overrides: a command and a machine, each optional. */
function cliRuntimes(value: unknown): TextGenerationCliRuntimeOverrides | null {
  if (!record(value)) return null
  const out: TextGenerationCliRuntimeOverrides = {}
  for (const [cli, entry] of Object.entries(value)) {
    if (!id(cli)) return null
    if (entry === undefined || entry === null) continue
    const target = runtimeTarget(entry)
    if (!target) return null
    out[cli] = target
  }
  return out
}

function engine(value: unknown): TextGenerationEngine | null {
  if (!record(value) || !id(value.cli) || !text(value.model, 200)) return null
  if (value.reasoning !== undefined && !text(value.reasoning, 100)) return null
  return {
    cli: value.cli,
    model: value.model,
    ...(typeof value.reasoning === 'string' && value.reasoning ? { reasoning: value.reasoning } : {}),
  }
}

function writingStyle(value: unknown): TextGenerationWritingStyle | null {
  if (!record(value)) return null
  if (!(WRITING_STYLE_MODES as readonly unknown[]).includes(value.mode)) return null
  if (!text(value.instructions, 10_000)) return null
  return { mode: value.mode as WritingStyleMode, instructions: value.instructions }
}

/** The previous catalogs, reduced to what a refresh carries forward: each model's id and `firstSeenAt`. */
function previousCatalogs(value: unknown): Partial<Record<string, DiscoveredCliModelCatalog>> | null {
  if (!record(value)) return null
  const out: Partial<Record<string, DiscoveredCliModelCatalog>> = {}
  for (const [cli, catalog] of Object.entries(value)) {
    if (!id(cli)) return null
    if (!record(catalog) || !Array.isArray(catalog.models) || catalog.models.length > 2_000) return null
    const models: DiscoveredCliModel[] = []
    for (const model of catalog.models) {
      if (!record(model) || !id(model.id)) return null
      models.push({ id: model.id, ...(text(model.firstSeenAt, 100) ? { firstSeenAt: model.firstSeenAt } : {}) })
    }
    out[cli] = {
      models,
      fetchedAt: text(catalog.fetchedAt, 100) ? catalog.fetchedAt : '',
      source: catalog.source === 'agent-sdk' ? 'agent-sdk' : 'argv-probe',
    }
  }
  return out
}

function discovery(value: Record<string, unknown>): StudioParsed<CliModelDiscoveryInput> {
  const input: CliModelDiscoveryInput = {}
  if (value.clis !== undefined) {
    if (!Array.isArray(value.clis) || value.clis.length > 200 || !value.clis.every(id))
      return refuse('"clis" is a list of CLI ids.')
    input.clis = [...(value.clis as string[])]
  }
  if (value.cliRuntimes !== undefined) {
    const runtimes = cliRuntimes(value.cliRuntimes)
    if (!runtimes) return refuse(RUNTIMES)
    input.cliRuntimes = runtimes
  }
  if (value.force === true) input.force = true
  if (value.previous !== undefined) {
    const previous = previousCatalogs(value.previous)
    if (!previous) return refuse('"previous" maps a CLI to the catalog it holds.')
    input.previous = previous
  }
  return studioParams(input)
}

function chatTitle(value: Record<string, unknown>): StudioParsed<ChatTitleRequest> {
  if (!text(value.prompt, 100_000)) return refuse('"prompt" is the text to title.')
  const read = engine(value.engine)
  if (!read) return refuse(ENGINE)
  const runtimes = value.cliRuntimes === undefined ? undefined : cliRuntimes(value.cliRuntimes)
  if (runtimes === null) return refuse(RUNTIMES)
  if (
    value.timeoutMs !== undefined &&
    !(typeof value.timeoutMs === 'number' && value.timeoutMs > 0 && value.timeoutMs <= 600_000)
  )
    return refuse('"timeoutMs" is at most ten minutes.')
  return studioParams({
    prompt: value.prompt,
    engine: read,
    ...(runtimes ? { cliRuntimes: runtimes } : {}),
    ...(value.timeoutMs === undefined ? {} : { timeoutMs: value.timeoutMs as number }),
  })
}

function commitDraft(value: Record<string, unknown>): StudioParsed<CommitMessageDraftRequest> {
  if (!(typeof value.repoRoot === 'string' && value.repoRoot.length > 0 && value.repoRoot.length <= 4096))
    return refuse('"repoRoot" is the checkout\'s folder.')
  const read = engine(value.engine)
  if (!read) return refuse(ENGINE)
  const runtimes = value.cliRuntimes === undefined ? undefined : cliRuntimes(value.cliRuntimes)
  if (runtimes === null) return refuse(RUNTIMES)
  if (value.draftId !== undefined && !id(value.draftId)) return refuse('"draftId" is a string of 1 to 200 characters.')
  const style = value.writingStyle === undefined ? undefined : writingStyle(value.writingStyle)
  if (style === null) return refuse('"writingStyle" is { mode, instructions }.')
  return studioParams({
    repoRoot: value.repoRoot,
    engine: read,
    ...(runtimes ? { cliRuntimes: runtimes } : {}),
    ...(value.draftId === undefined ? {} : { draftId: value.draftId as string }),
    ...(style ? { writingStyle: style } : {}),
  })
}

function textGenerationSettings(value: unknown): TextGenerationSettings | null {
  if (!record(value) || typeof value.enabled !== 'boolean') return null
  const read = value.engine === null || value.engine === undefined ? null : engine(value.engine)
  if (read === null && value.engine !== null && value.engine !== undefined) return null
  const style = writingStyle(value.writingStyle)
  if (!style) return null
  return { enabled: value.enabled, engine: read, writingStyle: style }
}

// ── The table ───────────────────────────────────────────────────────────────

const LAUNCH_SETTINGS_OWNER =
  "The launch settings hold the program each CLI and MCP server runs on this machine, a preset's arguments, and the MCP servers' environment, which carries their keys."

const runtimes = (scope: 'providers:read' | 'environment:maintain', mutation: boolean) =>
  ({ scope, mutation, capability: STUDIO_AGENT_RUNTIMES_CAPABILITY }) as const
// The marks that a desktop keeps are the owner's names for their machines,
// and an offer rewrites them: only the owner's own connections reach either.
const MACHINE_MARKS_OWNER =
  "The machine marks are the names, kinds and colours that the owner gave their machines, and only the owner's own machines read or change them."

const MARK_ENTRIES = `"entries" is a list of at most ${MACHINE_MARK_SYNC_MAX_ENTRIES} { id, mark, at }.`

/** Entries as another desktop sent them: each read with care, and one that is not in shape is dropped. */
function markEntries(value: unknown): MachineMarkSyncEntry[] | null {
  if (!Array.isArray(value) || value.length > MACHINE_MARK_SYNC_MAX_ENTRIES) return null
  const entries: MachineMarkSyncEntry[] = []
  for (const entry of value) {
    if (!record(entry) || !id(entry.id) || typeof entry.at !== 'number' || !Number.isFinite(entry.at)) continue
    if (entry.mark !== null && !record(entry.mark)) continue
    entries.push({ id: entry.id, mark: (entry.mark as MachineMarkSetting | null) ?? null, at: entry.at })
  }
  return entries
}

// The templates that a desktop keeps are the owner's saved layouts, and an
// offer rewrites them: only the owner's own connections reach either, as for
// the machine marks.
const LAYOUT_TEMPLATES_OWNER =
  "The saved layout templates are the owner's own, and only the owner's own machines read or change them."

const TEMPLATE_ENTRIES = `"entries" is a list of at most ${LAYOUT_TEMPLATE_SYNC_MAX_ENTRIES} { id, template, at }.`

/** Template entries as another desktop sent them: each read with care, and one that is not in shape is dropped. */
function templateEntries(value: unknown): LayoutTemplateSyncEntry[] | null {
  if (!Array.isArray(value) || value.length > LAYOUT_TEMPLATE_SYNC_MAX_ENTRIES) return null
  const entries: LayoutTemplateSyncEntry[] = []
  for (const entry of value) {
    if (!record(entry) || !id(entry.id) || typeof entry.at !== 'number' || !Number.isFinite(entry.at)) continue
    if (entry.template !== null && !record(entry.template)) continue
    entries.push({
      id: entry.id,
      template: (entry.template as LayoutTemplateSetting | null) ?? null,
      at: entry.at,
    })
  }
  return entries
}

const settings = (scope: 'providers:read' | 'settings:write' | 'workspaces:read', mutation: boolean) =>
  ({ scope, mutation, capability: STUDIO_AGENT_SETTINGS_CAPABILITY }) as const

// The desktop that owns a server is the owner's own connection to it, and
// what it hands over names the commands that the server runs.
const PERSON_SETTINGS_OWNER =
  "Only the desktop that owns this machine hands it the person's settings, which name the commands that run here."

// Saving an agent names a program that runs here with the person's own access.
// Only the owner's connection does: no paired device, and no agent, which has
// no tool for it either.
const CUSTOM_AGENTS_OWNER =
  "Only an owner's connection adds, changes or removes an agent, because an agent is a program that runs on this machine."

/** An agent as a client sends it: the shape only, since the Studio says in words what is wrong with it. */
function customAgent(value: unknown): CustomAgentInput | null {
  const most = CUSTOM_AGENT_LIMITS
  if (!record(value) || !text(value.name, 1_000) || !text(value.command, 10_000)) return null
  if (value.id !== undefined && !(typeof value.id === 'string' && isCustomAgentCli(value.id))) return null
  if (!Array.isArray(value.args) || value.args.length > most.args) return null
  if (!value.args.every((arg): arg is string => text(arg, most.arg))) return null
  if (!Array.isArray(value.env) || value.env.length > most.env) return null
  const env: CustomAgentVariable[] = []
  for (const entry of value.env) {
    if (!record(entry) || !id(entry.name)) return null
    if (entry.value !== undefined && !text(entry.value, most.envValue)) return null
    env.push({ name: entry.name, ...(entry.value === undefined ? {} : { value: entry.value as string }) })
  }
  return {
    ...(value.id === undefined ? {} : { id: value.id as string }),
    name: value.name,
    command: value.command,
    args: value.args,
    env,
  }
}

/** A server as a client sends it: the shape only, since the Studio says in words what is wrong with it. */
function mcpServer(value: unknown): McpServerInput | null {
  const most = MCP_SERVER_LIMITS
  if (!record(value) || !text(value.name, most.name)) return null
  if (value.id !== undefined && !id(value.id)) return null
  const optional = (each: unknown): each is string | undefined => each === undefined || text(each, most.text)
  const { command, argsLine, url } = value
  if (!optional(command) || !optional(argsLine) || !optional(url)) return null
  const values = (list: unknown): McpServerValue[] | null => {
    if (!Array.isArray(list) || list.length > most.values) return null
    const read: McpServerValue[] = []
    for (const entry of list) {
      if (!record(entry) || !text(entry.name, most.valueName)) return null
      if (entry.value !== undefined && !text(entry.value, most.value)) return null
      read.push({
        name: entry.name,
        ...(entry.value === undefined ? {} : { value: entry.value as string }),
        ...(entry.secret === true ? { secret: true } : {}),
      })
    }
    return read
  }
  const env = values(value.env)
  const headers = values(value.headers)
  if (!env || !headers) return null
  return {
    ...(value.id === undefined ? {} : { id: value.id as string }),
    name: value.name,
    ...(command === undefined ? {} : { command }),
    ...(argsLine === undefined ? {} : { argsLine }),
    ...(url === undefined ? {} : { url }),
    env,
    headers,
  }
}

const MCP_SERVERS_OWNER =
  "Only an owner's connection adds or changes an MCP server, because a server can be a program that runs on this machine."

const customAgents = (scope: 'providers:read' | 'settings:write', mutation: boolean) =>
  ({ scope, mutation, capability: STUDIO_CUSTOM_AGENTS_CAPABILITY, owner: CUSTOM_AGENTS_OWNER }) as const

const agentRegistry = (scope: 'providers:read' | 'settings:write', mutation: boolean) =>
  ({ scope, mutation, capability: STUDIO_AGENT_REGISTRY_CAPABILITY, owner: CUSTOM_AGENTS_OWNER }) as const

const TEXT_GENERATION_OWNER =
  "Only an owner's connection runs an agent CLI on this machine outside a chat, to title a chat or draft a commit message from a checkout here."

// Writing a title or a commit message runs a CLI here, and a commit message
// reads a checkout: the window's, not a paired client's.
const drafting = {
  scope: 'conversation:operate',
  mutation: false,
  capability: STUDIO_AGENT_SETTINGS_CAPABILITY,
  owner: TEXT_GENERATION_OWNER,
} as const

const update: StudioMethodDefinition<StudioAgentSettingsMethodMap['cliRuntimes.update']> = {
  ...runtimes('environment:maintain', true),
  params: commanded(cliAndRuntime),
}

export const STUDIO_AGENT_SETTINGS_METHODS: StudioMethodTable<StudioAgentSettingsMethodMap> = {
  'cliRuntimes.detect': { ...runtimes('providers:read', false), params: cliAndRuntime },
  'cliRuntimes.installMethods': { ...runtimes('providers:read', false), params: cliAndRuntime },
  'cliRuntimes.install': {
    ...runtimes('environment:maintain', true),
    params: commanded((value) => {
      const parsed = cliAndRuntime(value)
      if (!parsed.ok) return parsed
      if (!id(value.methodId)) return refuse('"methodId" names one of cliRuntimes.installMethods.')
      return studioParams({ ...parsed.params, methodId: value.methodId })
    }),
  },
  'cliRuntimes.update': update,
  'cliRuntimes.updateAll': {
    ...runtimes('environment:maintain', true),
    params: commanded(() => studioParams({})),
  },
  'cliVersions.advisories': {
    ...runtimes('providers:read', false),
    params: (value) =>
      studioParams({
        ...(value.force === true ? { force: true } : {}),
        ...(value.detect === true ? { detect: true } : {}),
      }),
  },
  'cliVersions.setEnabled': {
    scope: 'settings:write',
    mutation: true,
    capability: STUDIO_AGENT_RUNTIMES_CAPABILITY,
    params: commanded((value) =>
      typeof value.enabled === 'boolean'
        ? studioParams({ enabled: value.enabled })
        : refuse('"enabled" is true or false.'),
    ),
  },
  'cliModels.discover': { ...settings('providers:read', false), params: discovery },
  'launchSettings.get': { ...settings('workspaces:read', false), owner: LAUNCH_SETTINGS_OWNER, params: studioNoParams },
  'launchSettings.update': {
    ...settings('settings:write', true),
    owner: LAUNCH_SETTINGS_OWNER,
    params: commanded((value) =>
      record(value.patch)
        ? studioParams({ patch: value.patch as AgentLaunchSettingsPatch })
        : refuse('"patch" is an object of the members to change.'),
    ),
  },
  'machineMarks.list': {
    scope: 'workspaces:read',
    mutation: false,
    capability: STUDIO_MACHINE_MARKS_SYNC_CAPABILITY,
    owner: MACHINE_MARKS_OWNER,
    params: studioNoParams,
  },
  'machineMarks.offer': {
    scope: 'settings:write',
    mutation: true,
    capability: STUDIO_MACHINE_MARKS_SYNC_CAPABILITY,
    owner: MACHINE_MARKS_OWNER,
    params: commanded((value) => {
      const entries = markEntries(value.entries)
      return entries ? studioParams({ entries }) : refuse(MARK_ENTRIES)
    }),
  },
  'layoutTemplates.list': {
    scope: 'workspaces:read',
    mutation: false,
    capability: STUDIO_LAYOUT_TEMPLATES_SYNC_CAPABILITY,
    owner: LAYOUT_TEMPLATES_OWNER,
    params: studioNoParams,
  },
  'layoutTemplates.offer': {
    scope: 'settings:write',
    mutation: true,
    capability: STUDIO_LAYOUT_TEMPLATES_SYNC_CAPABILITY,
    owner: LAYOUT_TEMPLATES_OWNER,
    params: commanded((value) => {
      const entries = templateEntries(value.entries)
      return entries ? studioParams({ entries }) : refuse(TEMPLATE_ENTRIES)
    }),
  },
  // Each part is read by the server's own normalizers, as a launch settings
  // patch is: what is not in shape is dropped rather than refusing the rest.
  'personSettings.apply': {
    ...settings('settings:write', true),
    owner: PERSON_SETTINGS_OWNER,
    params: commanded((value) =>
      record(value.settings) && record(value.settings.launch)
        ? studioParams({ settings: value.settings as PersonSettings })
        : refuse(
            '"settings" is { launch, cliModels, textGeneration, usageLimitAutoResume, settledChats?, agentSetup?, machine? }.',
          ),
    ),
  },
  'customAgents.list': { ...customAgents('providers:read', false), params: studioNoParams },
  'customAgents.save': {
    ...customAgents('settings:write', true),
    params: commanded((value) => {
      const agent = customAgent(value.agent)
      return agent ? studioParams({ agent }) : refuse('"agent" is { id?, name, command, args, env }.')
    }),
  },
  'mcpServers.save': {
    scope: 'settings:write',
    mutation: true,
    capability: STUDIO_MCP_SERVER_FORM_CAPABILITY,
    owner: MCP_SERVERS_OWNER,
    params: commanded((value) => {
      const server = mcpServer(value.server)
      return server
        ? studioParams({ server })
        : refuse('"server" is { id?, name, command?, argsLine?, url?, env, headers }.')
    }),
  },
  'customAgents.registry': { ...agentRegistry('providers:read', false), params: studioNoParams },
  'customAgents.install': {
    ...agentRegistry('settings:write', true),
    params: commanded(({ agentId, version }) =>
      isRegistryAgentId(agentId) && isRegistryAgentVersion(version)
        ? studioParams({ agentId, version })
        : refuse('"agentId" and "version" name an agent of the registry.'),
    ),
  },
  'customAgents.remove': {
    ...customAgents('settings:write', true),
    params: commanded((value) =>
      typeof value.id === 'string' && isCustomAgentCli(value.id)
        ? studioParams({ id: value.id })
        : refuse('"id" names an agent that the person added.'),
    ),
  },
  'textGeneration.setSettings': {
    ...settings('settings:write', true),
    params: commanded((value) => {
      const read = textGenerationSettings(value.settings)
      return read ? studioParams({ settings: read }) : refuse('"settings" is { enabled, engine, writingStyle }.')
    }),
  },
  'textGeneration.chatTitle': { ...drafting, params: chatTitle },
  'commitMessage.draft': { ...drafting, params: commitDraft },
  'commitMessage.cancel': {
    ...drafting,
    params: (value) =>
      id(value.draftId) ? studioParams({ draftId: value.draftId }) : refuse('"draftId" names the draft.'),
  },
}

export const STUDIO_AGENT_SETTINGS_TOPICS: StudioTopicTable<StudioAgentSettingsTopicMap> = {
  'cliRuntimes.output': {
    scope: 'environment:maintain',
    capability: STUDIO_AGENT_RUNTIMES_CAPABILITY,
    push: true,
    params: (value) => {
      if (!id(value.cli)) return refuse(CLI)
      if (value.hostId !== undefined && !hostId(value.hostId)) return refuse(HOST)
      return studioParams({
        cli: value.cli,
        ...(value.hostId === undefined ? {} : { hostId: value.hostId as ExecutionHostId }),
      })
    },
  },
  'cliRuntimes.updateAllProgress': {
    scope: 'environment:maintain',
    capability: STUDIO_AGENT_RUNTIMES_CAPABILITY,
    push: true,
    params: studioNoParams,
  },
  'cliVersions.changed': {
    scope: 'providers:read',
    capability: STUDIO_AGENT_RUNTIMES_CAPABILITY,
    push: true,
    params: studioNoParams,
  },
  'cliModels.changed': {
    scope: 'providers:read',
    capability: STUDIO_AGENT_SETTINGS_CAPABILITY,
    push: true,
    params: studioNoParams,
  },
  'launchSettings.changed': {
    scope: 'workspaces:read',
    owner: LAUNCH_SETTINGS_OWNER,
    capability: STUDIO_AGENT_SETTINGS_CAPABILITY,
    push: true,
    params: studioNoParams,
  },
}
