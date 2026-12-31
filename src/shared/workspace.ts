import type { EditorRange } from './editor-reveal'
import type { ProjectIconSetting } from './project-icon'
import type { BranchStepSelection } from './electron-api'

/**
 * What a chat's diff shows of its agent's turns: the whole conversation, its
 * latest turn as the turns move on, or one turn by its number.
 */
export type DiffTurnSelection = { kind: 'conversation' } | { kind: 'latest-turn' } | { kind: 'turn'; turnSeq: number }
/** What a diff compares: a step of the branch, or the chat's turns. */
export type DiffScopeSelection = BranchStepSelection | DiffTurnSelection
import type { IJsonModel } from 'flexlayout-react'
import type { ChatViewKey } from './chat-views'
import type { BrowserViewport } from './browser-devices'
import type { CliPermissionPreset } from './cli-permission-preset'
import type { ProjectUsageMap } from './project-frecency'
import type { ProjectKnowledgeValue } from './knowledge-base'
import type { ContainerHost } from './containers'
import type {
  StudioChatLayoutDock,
  StudioChatLayoutRow,
  StudioChatLayoutStrip,
  StudioChatLayoutTool,
} from '../../packages/studio-protocol/src/chat-layout'
// The `AgentState` record is shared with the main process, which composes agent
// launches with no window open. Canonical definitions — including all field
// documentation — live in `src/shared/agent-state.ts`; the imports pull in the
// names this module still references and the re-export block below keeps every
// existing renderer import site working unchanged.
import type { AgentCli, AgentId, AgentState, McpSettings } from './agent-state'

export type {
  AgentCli,
  AgentConversationRuntime,
  AgentExecution,
  AgentExecutionMode,
  AgentId,
  AgentRuntimeKind,
  AgentState,
  McpServerConfig,
  McpSettings,
} from './agent-state'
export type { CliPermissionPreset } from './cli-permission-preset'
export type WorkspaceId = string
export type WorkspaceWindowId = string

// Lifted to the shared layer so shared contracts can name the mode without
// importing the renderer.
// Imported here (so this module's own
// references resolve) and re-exported so every existing import site keeps
// resolving here.
import type { WorkspaceMode } from './workspace-mode'
export type { WorkspaceMode }

export type HighlightColor = 'red' | 'orange' | 'amber' | 'green' | 'blue' | 'purple' | 'pink'

export type WorkspaceHighlight = {
  starred: boolean
  color: HighlightColor | null
}

/**
 * The hue a project's folder glyph wears: a whole degree on the OKLCH wheel,
 * 0 to 359 (owner, 2026-09-09; hashed from the project's name since
 * 2026-09-11). Lightness and chroma are design tokens, so the angle is the only
 * thing that varies between projects.
 *
 * Declared here, beside HighlightColor and for the same reason: AppSettings is
 * shared with main (tsconfig.node lists this file and nothing else out of the
 * renderer), so the type has to live somewhere main can reach. The hash, the
 * guards and the picker's presets are utils/projectColor.ts, which re-exports
 * these two names.
 */
export type ProjectColor = number

/**
 * What is stored per project, and only when the person chose it: a hue, or
 * `'none'` for "no colour". A project with no entry wears its hashed hue.
 */
export type ProjectColorSetting = ProjectColor | 'none'

export type LayoutTemplate = {
  id: string
  name: string
  description: string
  layout: IJsonModel
}

type WorktreeEntryStatus = 'available' | 'assigned' | 'missing' | 'removing' | 'error'

export type CliRuntimeSettings = {
  // The command on THIS machine. A WSL machine keeps its own commands in the
  // launch settings' `hosts` (Settings ▸ Machines).
  command: string
  // User-added model ids for this CLI, merged with the plugin manifest's seed
  // options in pickers. Mirrors the shared electron-api type.
  models?: string[]
  // Ids the person took off this CLI's list; a refresh does not bring them back.
  removedModels?: string[]
}

// Whether an agent CLI's binary is actually installed/runnable on this machine,
// distinct from whether its plugin manifest is registered. Mirrors the shared
// electron-api type. Keyed by plugin id in AgentCliAvailabilityMap.
type CliAvailability = {
  cli: AgentCli
  installed: boolean
  resolvedPath: string | null
  version: string | null
  /** Set for an agent that the person added on another machine: what it is called there. */
  name?: string
}

export type AgentCliAvailabilityMap = Record<AgentCli, CliAvailability>

export type WorktreeEntry = {
  id: string
  path: string
  branch: string | null
  ownerAgentId: AgentId | null
  status: WorktreeEntryStatus
  createdAt: number
  updatedAt: number
  missingAt?: number | null
}

export type WorkspaceWorktreeState = {
  containerPath: string | null
  entries: Record<string, WorktreeEntry>
  updatedAt: number | null
}

// Records why a persisted workspace registry intentionally has zero workspaces.
// Hydration failure, parse failure, migration failure, and unknown startup
// empties all remain distinct (they are classifications of the persisted shape,
// not states of the registry). This record only exists for user-initiated wipes
// so the model unambiguously distinguishes intent from failure.
export type WorkspaceRegistryEmptyState = {
  reason: 'user_removed_all'
  updatedAt: string
}

export type WorkspaceWindowState = {
  id: WorkspaceWindowId
  kind: 'primary' | 'detached'
  /** The chats the window holds, in its order, by view key (`shared/chat-views.ts`). */
  chats: ChatViewKey[]
  /** The one the window shows; one of `chats`, or null. */
  activeChat: ChatViewKey | null
  bounds: { x: number; y: number; width: number; height: number } | null
  isMaximized: boolean
  displayId: number | null
  createdAt: number
  lastFocusedAt: number
}

// Theme system source of truth lives in `src/renderer/src/types/appTheme.ts`.
// AppearanceSettings is imported here so AppSettings (below) can reference it;
// every other theme symbol (AppTheme, ResolvedAppTheme, the picker option list,
// the normalizer) imports directly from appTheme.ts.
import type { AppearanceSettings } from './app-theme'
import type { ModuleEnablementOverrides } from './modules/manifest'
import type { PluginRegistryListEntry } from './plugin-manifest'
import type { DiscoveredCliModelCatalog } from './cli-model-catalog'
import type { FolderOpenTargetId } from './folder-open-targets'
import type { TextGenerationSettings } from './text-generation/contract'

export type PluginCatalogStatus = 'loading' | 'ready' | 'error'

export type PluginCatalogEntry = PluginRegistryListEntry

export type KeybindingSettings = {
  /**
   * User-defined command shortcut overrides. Empty or missing arrays mean
   * "use the command registry defaults"; dispatch must also check `disabled`.
   */
  overrides: Record<string, string[]>
  /**
   * Persisted command disablement flags. Only `true` values are meaningful;
   * missing/false means the command remains enabled.
   */
  disabled: Record<string, boolean>
}

// A model choice scoped to the CLI it was made for. Model ids are only
// meaningful per-CLI; pairing them prevents cross-CLI leakage.
//
// `reasoning` is the selected reasoning-effort level, and it is a property of
// the CLI rather than of the model (owner ruling 2026-07-26): switching model
// within a CLI leaves it untouched, and switching CLI drops it, because the
// levels a CLI accepts are manifest knowledge that does not transfer. Absent
// means "the CLI's own default effort", which passes no flag.
//
// `model` may therefore be empty while `reasoning` is set: choosing the CLI's
// default model is a model switch, not a reason to forget the level. Readers
// resolve through resolveSurfaceModel / resolveCliReasoning, which treat an empty
// value as "no flag".
export type AgentCliModelSelection = {
  cli: AgentCli
  model: string
  reasoning?: string
}

// The agent the sidebar's "New chat in folder" item spawns on a plain click,
// remembered from the last pick in the agent picker. Only the kind is stored —
// the CLI/model still resolves from `lastSelectedCli` and
// `lastSelectedAgentModel` at spawn time, so a later CLI switch is honored.
export type NewChatAgentChoice = { kind: 'general' } | { kind: 'terminal' } | { kind: 'conversation' }

/**
 * What a message sent while a chat's agent is working does: `queue` holds it
 * and sends it when the turn ends; `steer` hands it to the running turn.
 */
export type FollowUpBehavior = 'queue' | 'steer'

export type AppSettings = {
  cliRuntimes: Record<AgentCli, CliRuntimeSettings>
  /**
   * Per-machine settings for the machines this computer offers besides itself
   * (the WSL distributions on Windows), keyed by host id: whether each is a
   * machine for new chats, its own CLI commands, environment and shell. A read
   * model of main's launch settings, like `cliRuntimes`.
   */
  hosts?: Partial<Record<import('./execution-host').ExecutionHostId, import('./execution-host').ExecutionHostSettings>>
  /**
   * The kind and colour a person chose for each machine (Settings › Machines),
   * keyed by machine id (`shared/machine-identity`). A read model of main's
   * launch settings, like `hosts`; a machine with no entry wears its defaults.
   */
  machineMarks?: import('./machine-identity').MachineMarkSettings
  /**
   * What each agent CLI last reported about its own models, keyed by plugin id.
   * A sibling of `cliRuntimes[id].models`, never the same store: that list is
   * the user's own escape hatch and must survive a refresh, while this one is
   * replaced wholesale every time the CLI is re-probed. No code path writes
   * both. Pickers show this, then the user's list (mergeCliModelCatalog);
   * absent means "never probed", and an entry with no models means "probed and
   * the CLI listed nothing", which the picker shows as no answer.
   */
  cliModelCatalog?: Partial<Record<AgentCli, DiscoveredCliModelCatalog>>
  keybindings: KeybindingSettings
  mcp: McpSettings
  /**
   * The CLI an agent spawn runs on unless the caller names one: what the
   * composer's engine picker writes, the fallback for an automation with no
   * runtime of its own, and settable directly in Settings.
   */
  lastSelectedCli: AgentCli
  /**
   * Whether, and on which of the person's own agent CLIs, small pieces of
   * text are written by a model instead of a heuristic — today the chat
   * title from a first prompt. Runs under the CLI's own login, never an API
   * key, and the heuristic stands whenever this is off, no supported CLI is
   * installed, or the call fails. `engine: null` means the first supported
   * installed CLI at its cheap default (see TEXT_GENERATION_BACKENDS).
   */
  textGeneration: TextGenerationSettings
  /**
   * Agent the sidebar's "New chat in folder" item spawns on a plain click.
   * Updated whenever the user picks an agent from the new-chat picker, so the
   * next plain click repeats that choice and the menu can show what will spawn.
   */
  lastNewChatAgent: NewChatAgentChoice
  /**
   * The editor a chat's file links open in. It was set by the title bar's
   * open-in-editor control, which is gone; a choice made there is still
   * honoured. Per APP, not per workspace: which editor you use is a property
   * of the machine you are sitting at, not of the project. `null` resolves to the first
   * available target at render time; a remembered target that no longer probes
   * as installed falls back the same way rather than offering a dead editor.
   */
  lastFolderOpenTarget: FolderOpenTargetId | null
  lastAgentSpawnPermissionPreset: CliPermissionPreset
  /**
   * The preset a spawn on each CLI launches with, keyed by CLI id: what the
   * spawn footer's picker last chose for that runtime. A CLI with no entry
   * reads `lastAgentSpawnPermissionPreset`. A read model of main's launch
   * settings, like `cliRuntimes`, so every window and a launch with no window
   * open read the same choice.
   */
  cliPermissionPresets?: Partial<Record<AgentCli, CliPermissionPreset>>
  /**
   * The CLI's own mode chosen with that preset, keyed by CLI id, for a choice
   * that is not the preset's own mode (Claude Code's Accept edits). Read only
   * beside the CLI's `cliPermissionPresets` entry. A read model of main's.
   */
  cliPermissionModes?: Partial<Record<AgentCli, string>>
  /**
   * Where chats were started, by project folder: what the New chat project
   * picker lists by (`shared/project-frecency.ts`). A read model of main's;
   * recorded through `recordProjectUse`.
   */
  projectUsage?: ProjectUsageMap
  /**
   * What new worktree branches start with (Settings ▸ Worktrees): `agent`
   * unless changed, `''` for no prefix. A read model of main's launch
   * settings, which name a worktree with no window open too; never chosen
   * reads as `agent` (`effectiveWorktreeBranchPrefix`).
   */
  worktreeBranchPrefix: string
  /**
   * Auto compact for every chat whose own menu leaves it unset (Settings ▸
   * Agents, "Auto compact chats by default"): off unless switched on. A read model of main's launch
   * settings, since main runs the compaction with no window open.
   */
  autoCompactChats: boolean
  /**
   * Where each project's New chat leaves its Worktree switch, by project root
   * (`shared/new-chat-memory.ts`): false for a project whose new chats open
   * with "No worktree". A read model of the launch settings on this machine,
   * written over `newChatMemory.set` as the switch is turned.
   */
  projectNewChatWorktree: Record<string, boolean>
  /**
   * The model (and reasoning-effort level) an agent spawn last ran on, stored
   * with the CLI it was picked for so a later CLI switch cannot leak a stale
   * model across CLIs. Honored only when the spawn's effective CLI matches;
   * otherwise no model flag is passed. `null` until the user picks one.
   */
  lastSelectedAgentModel: AgentCliModelSelection | null
  projectKnowledgeRoots: Record<string, ProjectKnowledgeValue | null>
  /**
   * The colours a person chose for projects' folder glyphs, keyed by
   * `projectColorKey` (utils/projectColor) — the canonical repository key when
   * the folder has a remote, else the normalised folder path.
   *
   * Overrides only. A project with no entry wears the hue hashed from its key,
   * which is the same on every machine; an entry is a hue the person picked or
   * `'none'` for "no colour", and is this machine's alone.
   */
  projectColors: Record<string, ProjectColorSetting>
  /**
   * A project's chosen icon, keyed by its folder (`normalizeFolderKey`):
   * a file of the person's, or a generated monogram. Overrides only; a project
   * with no entry shows its detected logo, else the folder glyph.
   */
  projectIcons?: Record<string, ProjectIconSetting>
  recentWorkspaceFolders: string[]
  /**
   * The WSL distribution that a recent folder on a Windows drive was last
   * opened on, by `projectFolderKey`: New chat stands on it again when the
   * folder is picked. A folder last opened on this PC has no entry.
   * It is about this PC's own folders and distributions, so no other machine is
   * sent it: neither a server of this desktop's nor a home machine.
   */
  projectHosts?: Record<string, import('./execution-host').ExecutionHostId>
  appearance: AppearanceSettings
  /** Capability-module enablement overrides, keyed by module id. */
  modules: ModuleEnablementOverrides
  /**
   * Values persisted by module-contributed settings sections, keyed by
   * `module:<moduleId>` namespace so module keys can never collide with shell
   * settings. Disabling a module hides its section but leaves this namespace
   * intact, so values survive a disable/enable cycle. Values must be
   * JSON-serializable.
   */
  moduleSettings: Record<string, Record<string, unknown>>
  /**
   * Whether the user has made a first-run capability-module choice. Until then
   * the module chooser is shown. Existing installs (with workspaces) are treated
   * as already-chosen so an upgrade never interrupts them.
   */
  modulesChosen: boolean
  /**
   * Whether the first-run "you have no agent CLI" card has been dismissed. The
   * only persisted trace of the retired onboarding wizard, and deliberately a
   * boolean rather than a step position: whether to ASK is a live predicate over
   * probe state (see store/onboardingState.ts), and only the user's "not now"
   * needs to survive a restart. Defaults true for any profile that predates the
   * wizard's removal, so an upgrade is never asked.
   */
  firstRunCliCardDismissed: boolean
  /**
   * Whether this profile has already had an existing Claude Code / Codex agent
   * config adopted. Adoption runs silently at first workspace creation — it
   * needs a real folder on disk, which does not exist any earlier — and this
   * flag is what makes it once-per-profile rather than once-per-workspace.
   */
  hasAdoptedAgentConfig: boolean
  /**
   * Whether this profile has been offered its Claude Code and Codex sessions
   * to import, on the first-run card. Set by the card's import and by its
   * "not now", once: Settings → Agents imports at any time after. Defaults
   * true for a profile that already had chats, which never sees the card.
   */
  conversationImportOffered: boolean
  /**
   * Whether this profile has been through first-run setup. Set the moment
   * setup opens, so leaving it in any way (finishing it, skipping every step,
   * closing the window, a crash halfway) counts as done and nobody is shown it
   * twice. Settings → General can run it again. Defaults true for a profile
   * that predates setup, which never sees it (components/setup/).
   */
  firstRunSetupDone: boolean
  /**
   * Whether this desktop has said, in its one toast, that nothing syncs with
   * the person's other desktops until they choose a home machine. Set as the
   * toast shows, so it is never shown twice.
   */
  homeMachineSuggested: boolean
  /**
   * How long an idle agent terminal sits before it is paused (its CLI process is
   * killed to reclaim memory, with the painted view frozen and resumed on click
   * or keystroke). In MINUTES; default 15. Never applies to agents waiting on the
   * user or mid-work. Synced to the main reap policy, which clamps it to
   * [1 minute, 24 hours]. See terminal-reap-policy.ts.
   */
  terminalIdleSuspendMinutes: number
  /**
   * Recency floor for the idle-terminal pauser: the N most recently used agent
   * terminals are always left running, even once idle past the threshold, so
   * the reaper can never pause the user's whole active set. 0 disables the
   * floor. Synced to the main reap policy, which clamps it to [0, 20].
   */
  terminalKeepRecentAlive: number
  /**
   * Settle a chat once its pull requests have landed (Settings ▸ Settled
   * chats), for chats with Auto-settle switched on (`autoSettleEnabled`). On
   * by default: a merged pull request is the clearest sign a chat's work is
   * done. See `pullRequestsLanded`.
   */
  settleOnPullRequestMerge: boolean
  /**
   * Keep a chat with an open pull request out of the three-quiet-days rule
   * (Settings ▸ Settled chats), for chats with Auto-settle switched on. On by
   * default: a pull request waiting on review is work still in flight, however
   * long the chat itself has been quiet. Settle on merge is separate.
   */
  keepChatsWithOpenPullRequest: boolean
  /**
   * Fold chats whose agent is working into a Working section at the top of
   * the list, and put each back where it was once it finishes or needs the
   * person (sidebar/workingSection.ts). Off by default: rows otherwise never
   * move on their own (owner ruling 2026-09-09), and this is the opt-in.
   */
  sidebarWorkingSection: boolean
  /**
   * With the sidebar collapsed, resting the pointer at the window's left edge
   * shows it over the workspace until the pointer moves away
   * (workspace/sidebarHoverReveal.ts). Settings ▸ Appearance. On by default:
   * it only ever acts in a state the person chose, at an edge they reach for
   * on purpose, and it never changes whether the sidebar is collapsed.
   */
  sidebarHoverReveal: boolean
  /** How many quiet days settle a chat with Auto-settle on (Settings ▸ Settled chats), 1 to 90. */
  autoSettleAfterDays: number
  /**
   * Float the pane's browser over the workspace when an agent opens or drives
   * a page while the pane is closed, so the person sees what it is doing
   * without giving up the chat's width. On by default. Off, an agent's
   * `browser.open` opens the pane, as it did before the player existed, and
   * driving a tab in a closed pane shows nothing.
   */
  browserAutoFloatAgentPreview: boolean
  /**
   * Where each kind of tool tab was last docked in a chat's layout (Files on
   * the left, the terminal along the bottom, and so on), learnt from where the
   * person drags them. A tool opened in any chat goes to the same place. A
   * kind with no entry goes to its default place (`DEFAULT_PANE_DOCKS`).
   */
  paneDocks: Partial<Record<PaneDockKind, PaneDock>>
  /**
   * The chat layouts that the person saved as templates, in order of their
   * names. They are main's (`AgentLaunchSettings.layoutTemplates`), kept the
   * same on the owner's desktops. New chat offers them after the ones that
   * ship with the app.
   */
  layoutTemplates: ChatLayoutTemplate[]
  /**
   * The layout template that New chat last started a chat with, which it
   * starts on next time: a template that ships with the app, or a saved one.
   * It is this device's own.
   */
  lastLayoutTemplateId: string
  /**
   * What Enter does in a chat whose agent is working (Settings ▸ Agents).
   * `queue`, the default and every message's rule before the choice existed,
   * holds the message and sends it when the turn ends; `steer` hands it to the
   * running turn, where the chat's provider takes one, and queues it anywhere
   * else. Primary+Enter, or a Primary-click on the send button, does the other
   * for one message.
   */
  followUpBehavior: FollowUpBehavior
  /**
   * Where New chat starts a chat at first (Settings ▸ Machines): null, the
   * default, runs it on this computer; a place has a fresh container made for
   * it there. Read only while SSH machines are on, and only when that place
   * can make one at the time.
   */
  newChatContainer?: ContainerHost | null
  /**
   * Keep the app running when its last window closes, on every platform.
   * Off by default, which is byte-for-byte the rule before background mode existed:
   * quit on Windows/Linux, survive on macOS. On, the process stays up with a
   * tray presence, so running agents, the scheduler and the Studio gateway keep
   * working with no window open. Mirrored to main (`setBackgroundMode`), which
   * reads it at last-window-close when no renderer is left to ask.
   */
  keepRunningInBackground: boolean
}

/**
 * Live outcome of the first-run config adoption, read out as one line in
 * Settings → Agents. Transient app state (not persisted): set when adoption runs
 * at workspace creation, never resumed.
 */
export type AgentConfigAdoptionResult =
  | { status: 'adopting' }
  | { status: 'adopted'; mcpServerCount: number; skillCount: number; warnings: string[] }
  | { status: 'failed'; message: string }

export type DiagnosticLevel = 'info' | 'warning' | 'error'
// `module` is a capability module's own `notify` row (the rows
// shared/modules/notifications.ts delivers); which module is `sourceModule`.
export type DiagnosticSource =
  | 'agents'
  | 'auth'
  | 'cli'
  | 'filesystem'
  | 'marketplace'
  | 'models'
  | 'module'
  | 'settings'
  | 'terminal'
  | 'update'
  | 'workspace'

// A typed, serializable deep-focus target for a notification's Open action. The
// shell treats it as opaque (it only knows how to reveal the workspace); the
// owning module interprets `kind`/`ref` and resolves it to a selection of its
// own. Must stay plain data — notifications persist to localStorage, so this
// never carries a callback.
export type NotificationNavigationTarget = {
  kind: string
  ref: string
}

export type DiagnosticLogInput = {
  level: DiagnosticLevel
  source: DiagnosticSource
  title: string
  message: string
  details?: string
  workspaceId?: string
  workspaceName?: string
  agentId?: string
  sessionId?: string
  navigationTarget?: NotificationNavigationTarget
  /**
   * The part of Extensions this news belongs to (`ExtensionsRowId`: plugins
   * or skills), when the emitter
   * knows. Absent, the row is read off `source` (`extensionsRowOfNotification`).
   * A string rather than the row type because this shape is shared with the
   * main process and persists to localStorage; unknown values fall back to the
   * source rule.
   */
  extensionsRow?: string
  /**
   * Set only on a capability module's `notify` row (source `module`): the
   * module that sent it, stamped by the host kernel from the module's scope —
   * never taken from the module — so the row can say who it is from and only
   * that module's action provider can add to it.
   */
  sourceModule?: { id: string; name: string }
  /**
   * The module door the row opens: one of `sourceModule`'s own global surfaces,
   * and optionally the view to land on. Opening refuses a surface another
   * module registered.
   */
  surfaceTarget?: { surfaceId: string; viewId?: string }
  /**
   * A message the person wrote that never reached its agent CLI, kept so the
   * log row can give it back (Copy message). Only the undelivered-first-message
   * notice sets it, and that notice goes straight to the window's stored log
   * rather than through the diagnostics log on disk: the text lives in this
   * window's storage, beside the copy its chat shows, and is never written to
   * a log file.
   */
  returnedPrompt?: string
}

export type DiagnosticLogEntry = DiagnosticLogInput & {
  id: string
  timestamp: string
  logPath?: string
}

export type AppNotification = DiagnosticLogEntry & {
  read: boolean
}

type OpenFile = {
  path: string
  name: string
  content?: string
  language: string
  isDirty: boolean
}

export type EditorState = {
  openFiles: OpenFile[]
  activeFilePath: string | null
}

// What a folder IS, as declared through "Mark Directory As". Canonically defined here, beside the state that
// persists it, because the node tsconfig project sees this module, and the renderer-only util that owns the behaviour
// (utils/folderRoles.ts, which re-exports this as FolderRole) it does not.
export type WorkspaceFolderRole = 'sources' | 'test-sources' | 'resources' | 'test-resources' | 'generated' | 'excluded'

export type WorkspaceFileExplorerState = {
  expandedPaths: string[]
  // Absolute folder path -> the role declared ON it. Descendants inherit and
  // are never stored, so this stays as small as the number of folders actually
  // marked — a handful, against a tree of thousands.
  folderRoles?: Record<string, WorkspaceFolderRole>
  // The file the user last clicked in the tree, restored as the highlighted row
  // after a reload/restart. Only the focused/lead path is persisted, never the
  // whole multi-select set. Best-effort: it highlights only when the row is
  // visible, which works because expandedPaths restores its ancestor folders.
  selectedPath?: string | null
}

export type GitPanelView = 'changes' | 'worktrees' | 'log' | 'stashes' | 'terminal'

// The Git panel's per-workspace view state. Commit-message drafts are keyed by
// scope id (per worktree/main checkout) so a half-written message can never
// bleed across worktrees and is cleared once that scope commits.
export type WorkspaceGitPanelState = {
  activeView: GitPanelView
  activeScopeId: string
  commitDraftsByScopeId: Record<string, string>
}

// The workspace pane (browser-pane epic): the full-height tabbed column on the
// right that hosts a browser, terminals, Files, Git and Diff. Tabs are a plain per-workspace record rather than a FlexLayout
// tabset because the pane mixes kinds FlexLayout used to scatter across two
// exclusive rails.
/**
 * Where a tool tab sits in a chat's layout. `left`, `right` and `bottom` are
 * columns at the layout's edges; `beside` is a column next to the chats, and
 * `center` is in among them, as one more tab of their strip.
 */
export type PaneDock = StudioChatLayoutDock

// The layout a template keeps, and a chat started on one carries, is the
// Studio protocol's (`packages/studio-protocol/src/chat-layout.ts`), so that
// every machine and every desktop reads it alike.
export type ChatLayoutTool = StudioChatLayoutTool
export type ChatLayoutStrip = StudioChatLayoutStrip
export type ChatLayoutRow = StudioChatLayoutRow

/**
 * A chat's layout, saved so that a new chat can open with it: which strips
 * there are, where they stand, their sizes, and which kinds of tool sit in
 * each. It holds no open file, terminal session, page address or chat.
 */
export type ChatLayoutTemplate = { id: string; name: string; layout: ChatLayoutRow }

/** The layout template that opens no tools: the conversation alone, and New chat's first pick. */
export const CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID = 'conversation-only'

/** The tool tab kinds, and open files, which dock like them. */
export type PaneDockKind = WorkspacePaneTabKind | 'editor'

export type WorkspacePaneTabKind =
  'browser' | 'terminal' | 'files' | 'diff' | 'git' | 'document' | 'library' | 'extension' | 'work' | 'artifact'

export type WorkspacePaneTab = {
  id: string
  kind: WorkspacePaneTabKind
  // A browser tab's page title or a terminal's pty title; absent, the tab
  // reads as its kind.
  title?: string
  // Browser only: the URL the tab is on, persisted so a restart reloads it.
  url?: string
  // Browser only: the page favicon as a data URL. Session-only — partialize
  // strips it; a favicon is fetched again on load.
  faviconUrl?: string
  // Terminal only: the pty id the tab owns; closing the tab kills it.
  terminalId?: string
  // Terminal only: the tab was read back from storage, so it shows its shell
  // if that still runs and never starts one by itself (PaneTerminal.tsx).
  // Partialize sets it; the person starting a new shell clears it.
  attachOnly?: boolean
  // Diff only: the repository the viewer reads, the file it opened on, and
  // which side. `repoRoot` is the opener's repository — the Git panel's active
  // scope, which is not always the workspace's own worktree — and the pane
  // honours it rather than re-deriving one; absent, the workspace's worktree
  // is the repository (a Diff tab opened from the pane's own + menu).
  diff?: {
    repoRoot?: string
    /**
     * A chat on another machine whose changes the tab reads, from that
     * machine (`conversation-changes`), in place of a repository here: the chat
     * as its machine names it, and that machine's name for words. `route` is
     * the machine's (an SSH machine's, a WSL distribution's); absent, the
     * pairing `connectionId` names. Kept across a restart, as the tab is;
     * opening a local diff retargets the tab off it.
     */
    paired?: { connectionId: string; workspaceId: string; agentId: string; machineName: string; route?: string }
    focusPath: string | null
    focusKind: 'staged' | 'unstaged' | null
    /** Filter the viewer to one changelist (an agent's is `changelistOwnerId`); absent = all. */
    changelistId?: string
    /**
     * An agent's reveal (editor.open_diff), session-only — the normalizer
     * drops these on restore. `reveal.key` is new per request, so the same
     * narrowing or range can be asked for twice.
     */
    reveal?: {
      key: string
      paths?: string[]
      step?: DiffScopeSelection
      range?: EditorRange
      side?: 'modified' | 'original'
      /** In a repository other than the chat's own checkout, which a paired tab cannot read yet. */
      elsewhere?: boolean
      /**
       * The chat whose turns the filter offers: a turn's changes card names
       * its own chat, as its checkpoints are keyed. Absent, the diff looks for
       * the workspace's chat itself.
       */
      chat?: { agentId: string; workspaceRoot: string }
    }
    /**
     * Diff tours. `tour` is the tour the viewer has open and whether it was
     * playing, so switching tabs does not lose it; `tourOffer` is a tour an
     * agent has just written (`tour.create`) and the owner has not yet seen —
     * the tab's "tour ready" mark.
     */
    tour?: { id: string; playing: boolean }
    tourOffer?: string
    /**
     * The branch step the viewer has open, so switching to another pane tab
     * and back does not put it back on the whole branch; `afterReveal` is the
     * agent reveal it was chosen after, which a remount does not apply again.
     * Session-only, like `reveal`.
     */
    kept?: { step: DiffScopeSelection; afterReveal: string | null }
  }
  // Document only: the markdown file the tab reads, absolute. Required — a
  // document tab is always opened ON something (a plan an agent proposed), so
  // the normalizer drops one without it. One tab per file.
  document?: { path: string }
  // Extension only: the installed extension (its install key) and the panel of
  // its extension.json the tab draws. Required; one tab per panel.
  extension?: { key: string; panel: string }
  // Artifact only: which one, and the agent of this chat that made it: the
  // chat's own (`rootAgentId`), or one of its sub-agents, with the ones between
  // the two in `under`. Required; one tab per artifact. `asked` is what it was
  // last opened on, with a new key each time. It is this session's alone.
  artifact?: {
    rootAgentId: string
    under: string[]
    agentId: string
    artifactId: string
    asked?: { key: string; version: number | null; turnId: string | null }
  }
  // Browser only: the device toolbar's viewport; absent means fill.
  viewport?: BrowserViewport
  // Browser only: where the floating player sits, in viewport pixels. Persisted
  // — the rect is the thing worth remembering across a restart. Keyed on the
  // TAB rather than the workspace so two agents floating previews do not fight
  // over one rectangle: a floating player is keyed per thread, and a tab is this
  // app's equivalent grain now that agents hold tabs of their own.
  float?: { x: number; y: number; width: number; height: number }
  // Browser only: whether the tab is floating right now. Session-only —
  // partialize strips it, because a cold start showing a collapsed pane and a
  // window floating over the workspace is a confusing first frame, and the
  // spec only promises the RECT across restarts.
  floating?: boolean
  // Shown in a window of its own: the id of the pop-out window holding it. The
  // pane keeps the tab in its strip and draws a placeholder where the body
  // would be; the pop-out window mounts the body instead. Session-only —
  // partialize strips it, because the window does not survive a restart and a
  // tab left marked would come back as a placeholder pointing at nothing.
  poppedOut?: string
}

export type WorkspacePaneState = {
  /** The right side of the chat is shown (chatSide.ts). */
  open: boolean
  /** A project's chat was given its Work tab, once: a person who closes it is not given it again. */
  workSeeded?: true
  /** The same for a chat that is no project's, whose right side starts hidden. */
  sideSeeded?: true
  activeTabId: string | null
  tabs: WorkspacePaneTab[]
  // The URLs this workspace's browser tabs visited last, newest first, for the
  // new-tab surface. Optional: records written before the browser child exist.
  recentUrls?: string[]
}

/**
 * Marks a standard workspace as living in a git worktree — set when a worktree
 * is opened as a workspace from the Worktree manager. The workspace's
 * `folderPath` already points at the worktree in this case, so this only carries
 * display info (branch/base) and flags the workspace as worktree-backed.
 * Normalized by `resolveWorkspaceWorktree` (utils/workspaceWorktree.ts).
 */
export type WorkspaceWorktree = {
  branch?: string
  baseRef?: string
  /**
   * The project this worktree was cut from — the folder header the workspace
   * files under in the sidebar, in the app's own spelling of that path rather
   * than git's realpath (a symlinked root would otherwise not string-match the
   * open parent workspace and would found a second header). Absent on rows
   * written before this field existed, where it is instead derived from the
   * container convention (`repoRootFromWorktreePath`).
   */
  repoRoot?: string
  /**
   * When the agent worktree cleanup gave this chat's worktree back: removed
   * from disk once the chat had settled and its work was merged and clean,
   * with its branch kept. Its absent folder is then expected rather than
   * broken, and opening the chat checks the worktree out again from that
   * branch at the same path (`utils/chatWorktreeRestore.ts`), which clears
   * this. Absent on every worktree still on disk.
   */
  reclaimedAt?: number
}

/**
 * Per-module workspace state, keyed by module id. The canonical home
 * for state a module keeps on a workspace: entries persist with the workspace
 * registry and ride workspace-sync exactly like sibling fields, and modules
 * reach their own entry through the SDK accessors
 * (`RendererHost.getWorkspaceModuleState` / `setWorkspaceModuleState`).
 */
export type WorkspaceModuleStateBag = Record<string, unknown>

export type Workspace = {
  id: WorkspaceId
  name: string
  mode: WorkspaceMode
  folderPath: string | null
  folderMissing?: boolean
  // Where this computer runs this chat's terminals (its terminal agents
  // included) and git (shared/execution-host): absent or `local` runs them
  // here; `wsl:<distro>` runs them in that WSL distribution, through `wsl.exe`. It never says
  // which machine the chat belongs to: every record is this computer's own
  // chat, and another machine's chats are read from that machine's list.
  // Set when the chat is created and never changed after.
  hostId?: import('./execution-host').ExecutionHostId | null
  worktree?: WorkspaceWorktree | null
  // The scheduled agent whose run started this chat (shared/scheduled-agents).
  // Set once, by main, when a run's workspace is created, and never changed:
  // the chat is otherwise an ordinary chat, and this is how the sidebar marks
  // it, the schedule's editor lists it, and a run is kept from starting while
  // the one before it is still working. Absent on every chat a person or an
  // agent started, which is the unmarked default.
  scheduledAgentId?: string | null
  // The project that this chat was made as the one chat of (`projects.*`,
  // server/projects). Set once, when the chat is made. The project's own
  // `chatId` has the last word: a copy of this record, or a chat that outlived
  // its project, names one here and is an ordinary chat.
  projectId?: string | null
  // The layout that the chat was started to open with (a layout template's
  // layout, shared/workspace's `ChatLayoutRow`): a scheduled run's, or a new
  // chat's that another desktop asked this machine for. A window that makes a
  // view of the chat that has not been laid out yet lays it out on this
  // before the view is first drawn, on this desktop and on any desktop that
  // opens the chat from this machine's list. Set once, when the chat is made.
  // Absent on every other chat, which opens on its conversation alone.
  openLayout?: ChatLayoutRow | null
  templateId: string
  // How a window arranges the chat (its layout, pane tabs, open files, module
  // state) is not the record's: it is a view of the chat at its address
  // (`ChatView`, shared/chat-views.ts), which a window lists by key.
  agents: Record<AgentId, AgentState>
  worktreeState: WorkspaceWorktreeState
  highlight?: WorkspaceHighlight
  createdAt: number
  lastTerminalActivityAt?: number | null
  // When the person last SENT A MESSAGE to an agent in this chat — the
  // `UserPromptSubmit` hook, mirrored off the session snapshots' `lastPrompt`
  // by WorkspaceManager. Monotonic like the clocks around it.
  //
  // This is the sidebar's ordering key (`workspaceLastUserMessageAt`), and the
  // reason it exists apart from `lastTerminalActivityAt`: that one moves on
  // every keystroke — an arrow key, a `y` at a permission prompt, a `git log`
  // in a plain shell — so the list reordered under the cursor of someone who
  // had not said anything. A submitted message is the one event a person
  // performs on purpose and expects to reorder their chats.
  //
  // Absent until the first prompt, and for a runtime whose reporter forwards
  // none (a plain shell, a hookless CLI) — for those rows the ordering key
  // falls back to `workspaceLastWorkedAt`, which is all that is knowable.
  lastUserMessageAt?: number | null
  // When an agent in this workspace last finished a turn (hook-reported Stop),
  // monotonic like `lastTerminalActivityAt`. The sidebar's idle time for a
  // parked chat with no live session, so it says when the agent finished
  // rather than when the person last typed — or nothing.
  lastTurnEndedAt?: number | null
  // When a person last had this chat on screen, on any device: a window here
  // that is focused and showing it, a phone, or another desktop following it
  // (those two through the `conversation.visit` tool). Monotonic like the clocks
  // above. A chat whose agent finished after this has a finish nobody has
  // seen yet, and every device reads its "finished, unseen" mark from that one
  // comparison, so reading a chat anywhere clears the mark everywhere. Absent
  // until the first visit after this was kept.
  lastVisitedAt?: number | null
  // When the visit clock was last moved back on purpose: Mark unread, on any
  // device (`conversation.mark_unread`), sets `lastVisitedAt` to just before
  // the chat's latest finish and stamps this beside it. It is the one way the
  // visit clock moves back: a patch may lower `lastVisitedAt` only together
  // with a newer stamp here (`applyWorkspaceFieldsPatch`), so a lagging
  // window's older reading still cannot. Monotonic itself.
  visitRewoundAt?: number | null
  // When set, the chat has come to rest: it renders as a compact row in its
  // folder's Settled shelf rather than in the active list. Set by the
  // sidebar's reconcile sweep after three idle days, or by hand from the row
  // menu; cleared by input into the chat, by the agent working or blocking
  // on input again, or by hand. Settling kills the chat's terminals (owner
  // ruling 2026-09-07) — the agent record, its CLI session id and the run
  // state are untouched, so opening the chat resumes it. See
  // `utils/workspaceSettle.ts`.
  settledAt?: number | null
  // A hand decision about rest that outranks the sweep. `'settled'` is a
  // manual Settle; `'active'` is a manual Un-settle, which holds the row in
  // the active list until new input into it clears it — otherwise
  // the sweep would settle it straight back on its next tick. The sweep never
  // touches a row carrying either value.
  settledOverride?: 'settled' | 'active' | null
  // The person switched Auto-settle on for this chat from its menu: three
  // quiet days, or its pull requests landing, settles it without a hand
  // Settle. Absent or null is the default, auto-settle OFF — a chat only ever
  // leaves the list because someone asked it to.
  autoSettleEnabled?: boolean | null
  // Auto compact, from the chat's menu: Studio compacts the chat by itself
  // while it sits idle, just before its prompt cache expires. `true` or
  // `false` is the person's choice for this chat; absent or null follows the
  // app-wide default (Settings ▸ Agents, `autoCompactChats`), which is off.
  // Acted on in main (conversation-auto-compact.ts); a window reads it only to
  // say a chat will compact by itself (chatAutoCompact.ts).
  autoCompactEnabled?: boolean | null
  // When set, the chat is asleep until this instant: it renders in its folder's
  // Snoozed shelf rather than in the active list, wearing the countdown to its
  // wake. Set from the row menu's Snooze presets; cleared by opening the chat,
  // by Wake, and by settling.
  //
  // Snoozing SUSPENDS the chat's terminals, so a sleeping chat sits like every
  // other non-live chat — no agent process — and the wake returns the row with
  // them still paused; the person's first keystroke resumes the agent with
  // `--resume`. Suspend and not kill is the difference from `settledAt`, which
  // drops the ptys for good: a snoozed chat is coming back on a known clock.
  //
  // Nothing schedules that wake — a row is asleep while this stamp is in the
  // future and awake when it is not, so a wake missed while the app was closed
  // simply never happens. See `utils/workspaceSnooze.ts`.
  snoozedUntil?: number | null
  // True once this workspace's name is settled and auto-titling must never touch
  // it again. Set by the auto-title itself (a name derived from the first real
  // prompt), by a manual rename, and at creation for any workspace given an
  // explicit name (the wizard, a chained run).
  //
  // This is what makes the name stop moving: a second prompt, a second terminal,
  // or a resumed session all find the lock set and leave the name alone. Absent
  // on workspaces created before the field existed, which reads as unlocked —
  // correct, since those are sitting on a default "Chat 44" name.
  titleLocked?: boolean
  // The agent whose terminal was last selected in this workspace's layout.
  // It is the DEFAULT the Diff surfaces open on:
  // a Diff tab asked for with no file and no changelist shows that agent's
  // changelist, because "show me the diff" in a workspace where an agent has
  // been working means that agent's diff far more often than it means the
  // whole repository's.
  //
  // Only a default, and only when the list is really there: the helper that
  // reads it (`utils/diffChangelistDefault.ts`) checks the repository's lists
  // first, so an agent that exited and had its list reconciled away leaves the
  // Diff tab unfiltered rather than empty.
  //
  // Null once nothing qualifies; absent on every workspace written before the
  // field existed, which reads the same way. Persisted like its siblings — it
  // is a remembered choice, and forgetting it on every restart would make the
  // first Diff of a session the one that never obeys.
  lastActiveAgentId?: string | null
}
