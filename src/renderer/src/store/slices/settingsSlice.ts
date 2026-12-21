import { isDogFolder } from '../../../../shared/dog'
import { isFolderOpenTargetId } from '../../../../shared/folder-open-targets'
import { DEFAULT_AUTO_SETTLE_AFTER_DAYS, normalizeAutoSettleAfterDays } from '../../utils/workspaceSettle'
import { normalizeSettledChatsSettings } from '../../../../shared/workspace-settlement'
import type { ExecutionHostId, ExecutionHostSettings } from '../../../../shared/execution-host'
import {
  normalizeAgentLaunchHosts,
  normalizeCliPermissionModes,
  normalizeCliPermissionPresets,
} from '../../../../shared/launch-settings'
import { normalizeMachineMarkSettings, type MachineMarkSetting } from '../../../../shared/machine-identity'
import { normalizeProjectUsageMap } from '../../../../shared/project-frecency'
import { normalizeProjectNewChatWorktree } from '../../../../shared/new-chat-memory'
import {
  AGENT_BRANCH_PREFIX,
  effectiveWorktreeBranchPrefix,
  sanitizeWorktreeBranchPrefix,
} from '../../../../shared/worktree-branch'
import { normalizeTextGenerationSettings } from '../../../../shared/text-generation/contract'
import {
  DEFAULT_WRITING_STYLE,
  normalizeWritingStyle,
  type TextGenerationWritingStyle,
} from '../../../../shared/text-generation/writing-style'
import { normalizeMcpSourceRef } from '../../../../shared/mcp/normalize-server'
import { normalizeProjectKnowledgeRoots } from './knowledgeSlice'
import { launchSettingsClient } from '../launchSettingsClient'
import { isProjectColorSetting, type ProjectColorSetting } from '../../utils/projectColor'
import { isProjectIconSetting, normalizeProjectIcons, type ProjectIconSetting } from '../../../../shared/project-icon'
import { normalizeFolderKey } from '../../../../shared/project-hue'
import { isConnectorsFoldedSettingsTab } from '../../components/settings/extensionsRoute'
import {
  dispatchExtensionsSurfaceTarget,
  CATALOGUE_VIEWS,
  type CatalogueView,
} from '../../components/workspace/globalSurface/extensions/extensionsSurfaceTarget'
import { EXTENSIONS_CATALOGUE_SURFACE_ID, EXTENSIONS_PAGE_SURFACE_ID } from '../../components/workspace/extensionsPage'
import { EXTENSIONS_FILTERS, type ExtensionsFilter } from '../../components/extensions/extensionsPageModel'
import type {
  AgentCli,
  AgentCliModelSelection,
  AgentConfigAdoptionResult,
  AppSettings,
  ChatLayoutRow,
  ChatLayoutStrip,
  ChatLayoutTemplate,
  ChatLayoutTool,
  CliRuntimeSettings,
  KeybindingSettings,
  McpServerConfig,
  McpSettings,
  NewChatAgentChoice,
  CliPermissionPreset,
  FollowUpBehavior,
  PaneDock,
  PaneDockKind,
  Workspace,
} from '../../../../shared/workspace'
import { CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID } from '../../../../shared/workspace'
import { parseContainerHost, type ContainerHost } from '../../../../shared/containers'
import type { DiscoveredCliModel, DiscoveredCliModelCatalog } from '../../../../shared/cli-model-catalog'
import {} from '../onboardingState'
import { SIDEBAR_DEFAULT_WIDTH, clampSidebarWidth } from '../../components/workspace/sidebarWidth'
import {
  DEFAULT_CHAT_ROW_LAYOUT,
  chatRowLayoutsEqual,
  normalizeChatRowLayout,
  type ChatRowLayout,
} from '../../components/workspace/sidebar/chatRowLayout'
import { isSelectableAgentCli } from '../../components/workspace/newWorkspace/cliRuntimeOptions'
import {
  DEFAULT_CHAT_CONTRAST,
  DEFAULT_CHAT_WIDTH,
  isAppTheme,
  DEFAULT_SYSTEM_DARK_THEME,
  DEFAULT_SYSTEM_LIGHT_THEME,
  normalizeSystemTheme,
  isChatWidth,
  isClockFormat,
  isReplyStreaming,
  DEFAULT_REPLY_STREAMING,
  DEFAULT_CLOCK_FORMAT,
  isWindowMaterial,
  normalizeChatContrast,
  type AppearanceSettings,
  type AppTheme,
  type ChatWidth,
  type ClockFormat,
  type ReplyStreaming,
  type ResolvedAppTheme,
  type WindowMaterial,
} from '../../../../shared/app-theme'
import { normalizeModuleOverrides } from '../../../../shared/modules/manifest'
import { normalizeFontFamilyPreference } from '../../utils/fontFamilyPreference'
import { collapseDuplicateKeybindings } from '../../commands/keybindings'

export const MAX_RECENT_WORKSPACE_FOLDERS = 50

// Settings is a PAGE (owner, 2026-11-30, restated 2026-12-03: "the sidebar is
// the navigation menu and the right hand side is the actual display"). It is
// the door `SETTINGS_SURFACE_ID`: its sections take the sidebar's column and
// the selected section fills the main area. It was a modal from 2026-09-01,
// and a door before that. What lives here is the page's REQUEST: which section
// it shows, and whether the opener asked for an update check. The section is
// written back as the person moves between sections, so the window's history
// can name it and Back can return to it.
export type SettingsOverlayState = {
  /**
   * The section the Settings page shows: the opener's deep link at first, then
   * whichever section the person picked. Null shows the first one, General.
   */
  initialTab: string | null
  checkForUpdatesRequestId: number | null
  /**
   * The machine Settings ▸ Agents should show, when the opener knows which one
   * its news is about — a CLI update is this machine's, so its toast, its log
   * row and a card that names the retired Agent CLIs view all land on This PC
   * rather than on whichever machine the tab last showed. `requestId` makes a
   * second open for the same machine a new request, so an Agents tab already
   * showing another machine still moves. Absent for a plain open.
   */
  agentsMachineRequest?: { hostId: ExecutionHostId; requestId: number }
  /**
   * The section was reached with the arrow keys, where the selection follows
   * focus. History then moves its Settings entry to that section instead of
   * adding one, so arrowing past a dozen sections leaves one Back stop and
   * does not push the chats out of the history. A click or Enter clears it.
   */
  sectionMovedInPlace?: boolean
}

/** Options for `openSettingsOverlay`. */
export type SettingsOverlayOptions = {
  initialTab?: string | null
  checkForUpdates?: boolean
  /** Select this machine on the Agents tab (see `agentsMachineRequest`). */
  agentsMachine?: ExecutionHostId
}

/**
 * The app's own pages, which no module may register or gate: Settings holds
 * the switches that turn modules on, and Usage is opened from the account
 * menu. Both were pop-ups until they became pages (owner, 2026-12-03).
 */
export const SETTINGS_SURFACE_ID = 'settings'
export const USAGE_SURFACE_ID = 'usage'

// A monotonic request id: two opens in the same millisecond are still two.
let lastAgentsMachineRequestId = 0

export function defaultAppearanceSettings(): AppearanceSettings {
  return {
    theme: 'system',
    systemLightTheme: DEFAULT_SYSTEM_LIGHT_THEME,
    systemDarkTheme: DEFAULT_SYSTEM_DARK_THEME,
    windowMaterial: 'glass',
    chatContrast: DEFAULT_CHAT_CONTRAST,
    chatWidth: DEFAULT_CHAT_WIDTH,
    clockFormat: DEFAULT_CLOCK_FORMAT,
    replyStreaming: DEFAULT_REPLY_STREAMING,
    agentCharacters: true,
    dog: false,
    usageLimits: true,
    chatPills: true,
    composerTrayMinimised: false,
    quietProjectIcons: false,
    interfaceFont: '',
    codeFont: '',
  }
}

export function normalizeAppearanceSettings(value: unknown): AppearanceSettings {
  const defaults = defaultAppearanceSettings()
  if (!value || typeof value !== 'object') return defaults
  const candidate = value as Partial<AppearanceSettings>
  return {
    theme: isAppTheme(candidate.theme) ? candidate.theme : defaults.theme,
    systemLightTheme: normalizeSystemTheme(candidate.systemLightTheme, 'light'),
    systemDarkTheme: normalizeSystemTheme(candidate.systemDarkTheme, 'dark'),
    windowMaterial: isWindowMaterial(candidate.windowMaterial) ? candidate.windowMaterial : defaults.windowMaterial,
    chatContrast: normalizeChatContrast(candidate.chatContrast),
    chatWidth: isChatWidth(candidate.chatWidth) ? candidate.chatWidth : defaults.chatWidth,
    clockFormat: isClockFormat(candidate.clockFormat) ? candidate.clockFormat : defaults.clockFormat,
    replyStreaming: isReplyStreaming(candidate.replyStreaming) ? candidate.replyStreaming : defaults.replyStreaming,
    agentCharacters:
      typeof candidate.agentCharacters === 'boolean' ? candidate.agentCharacters : defaults.agentCharacters,
    dog: typeof candidate.dog === 'boolean' ? candidate.dog : defaults.dog,
    usageLimits: typeof candidate.usageLimits === 'boolean' ? candidate.usageLimits : defaults.usageLimits,
    chatPills: typeof candidate.chatPills === 'boolean' ? candidate.chatPills : defaults.chatPills,
    composerTrayMinimised:
      typeof candidate.composerTrayMinimised === 'boolean'
        ? candidate.composerTrayMinimised
        : defaults.composerTrayMinimised,
    // A new name rather than the old `projectIconColors` turned over: that one
    // was written false into every profile, which would have kept the rows gray.
    quietProjectIcons:
      typeof candidate.quietProjectIcons === 'boolean' ? candidate.quietProjectIcons : defaults.quietProjectIcons,
    interfaceFont: normalizeFontFamilyPreference(candidate.interfaceFont),
    codeFont: normalizeFontFamilyPreference(candidate.codeFont),
  }
}

export function defaultMcpSettings(): McpSettings {
  return {
    syncEnabled: false,
    servers: {},
  }
}

export function normalizeMcpId(value: unknown): string {
  return typeof value === 'string'
    ? value
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9_-]/g, '-')
        .replace(/-+/g, '-')
        .replace(/^-|-$/g, '')
    : ''
}

function normalizeMcpStringList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return value
    .filter((item): item is string => typeof item === 'string')
    .map((item) => item.trim())
    .filter(Boolean)
}

function normalizeMcpRecord(value: unknown): Record<string, string> | undefined {
  if (!value || typeof value !== 'object') return undefined
  const entries = Object.entries(value as Record<string, unknown>)
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string' && Boolean(entry[0].trim()))
    .map(([key, item]) => [key.trim(), item] as const)
  return entries.length ? Object.fromEntries(entries) : undefined
}

export function normalizeMcpServer(value: unknown): McpServerConfig | null {
  if (!value || typeof value !== 'object') return null
  const candidate = value as Partial<McpServerConfig>
  const id = normalizeMcpId(candidate.id)
  const name = typeof candidate.name === 'string' && candidate.name.trim() ? candidate.name.trim() : id
  const transport = candidate.transport === 'http' || candidate.transport === 'sse' ? candidate.transport : 'stdio'
  const clients = normalizeMcpStringList(candidate.clients).map(normalizeMcpId).filter(Boolean)
  const scope = candidate.scope === 'user' ? 'user' : 'workspace'
  // Provenance survives the round trip through the store, or Sync loses track
  // of every server a source installed the moment the app restarts. A 'source'
  // server without a usable reference is a hand-maintained one — 'custom' —
  // which is also what keeps a sync off entries it never wrote.
  const sourceRef = normalizeMcpSourceRef(candidate.sourceRef)
  const source =
    candidate.source === 'source' && sourceRef
      ? 'source'
      : candidate.source === 'custom' || candidate.source === 'source'
        ? 'custom'
        : 'bundled'
  const riskLevel =
    candidate.riskLevel === 'network' || candidate.riskLevel === 'local-command' || candidate.riskLevel === 'secrets'
      ? candidate.riskLevel
      : 'low'

  if (!id || !name || clients.length === 0) return null
  if (transport === 'stdio' && !(typeof candidate.command === 'string' && candidate.command.trim())) return null
  if ((transport === 'http' || transport === 'sse') && !(typeof candidate.url === 'string' && candidate.url.trim()))
    return null

  return {
    id,
    name,
    ...(typeof candidate.description === 'string' && candidate.description.trim()
      ? { description: candidate.description.trim() }
      : {}),
    transport,
    ...(typeof candidate.command === 'string' && candidate.command.trim() ? { command: candidate.command.trim() } : {}),
    args: normalizeMcpStringList(candidate.args),
    ...(typeof candidate.url === 'string' && candidate.url.trim() ? { url: candidate.url.trim() } : {}),
    ...(normalizeMcpRecord(candidate.env) ? { env: normalizeMcpRecord(candidate.env) } : {}),
    envVarNames: normalizeMcpStringList(candidate.envVarNames),
    ...(normalizeMcpRecord(candidate.headers) ? { headers: normalizeMcpRecord(candidate.headers) } : {}),
    enabled: candidate.enabled === true,
    required: candidate.required === true,
    clients,
    scope,
    source,
    ...(source === 'source' && sourceRef ? { sourceRef } : {}),
    riskLevel,
  }
}

export function normalizeMcpSettings(value: unknown): McpSettings {
  const defaults = defaultMcpSettings()
  if (!value || typeof value !== 'object') return defaults
  const candidate = value as Partial<McpSettings>
  const servers: Record<string, McpServerConfig> = {}
  if (candidate.servers && typeof candidate.servers === 'object') {
    for (const server of Object.values(candidate.servers)) {
      const normalized = normalizeMcpServer(server)
      if (normalized) servers[normalized.id] = normalized
    }
  }
  return {
    syncEnabled: candidate.syncEnabled === true,
    servers,
  }
}

export function defaultKeybindingSettings(): KeybindingSettings {
  return { overrides: {}, disabled: {} }
}

function normalizeCommandKeybindings(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  return collapseDuplicateKeybindings(value.filter((entry): entry is string => typeof entry === 'string'))
}

// Keybinding deltas are stored by command id and filtered at consumption, so
// validation here is shape-only. Ids outside the static shell registry are
// kept on purpose: module commands (`<moduleId>.<commandId>`) must keep their
// user customizations across module disable/enable cycles and even across
// uninstall/reinstall — the merge point (RendererKernel.getCommandContributions)
// decides what is currently bindable, not this normalizer.
export function normalizeKeybindingSettings(value: unknown): KeybindingSettings {
  if (!value || typeof value !== 'object') return defaultKeybindingSettings()
  const candidate = value as Partial<KeybindingSettings>
  const overrides: Record<string, string[]> = {}
  if (candidate.overrides && typeof candidate.overrides === 'object') {
    for (const [commandId, rawBindings] of Object.entries(candidate.overrides as Record<string, unknown>)) {
      const id = commandId.trim()
      if (!id) continue
      const normalized = normalizeCommandKeybindings(rawBindings)
      if (normalized.length > 0) overrides[id] = normalized
    }
  }

  const disabled: Record<string, boolean> = {}
  if (candidate.disabled && typeof candidate.disabled === 'object') {
    for (const [commandId, rawDisabled] of Object.entries(candidate.disabled as Record<string, unknown>)) {
      const id = commandId.trim()
      if (!id || rawDisabled !== true) continue
      disabled[id] = true
    }
  }

  return { overrides, disabled }
}

export function normalizeRecentWorkspaceFolders(folders: unknown, additionalFolders: unknown = []): string[] {
  const candidates = [
    ...(Array.isArray(folders) ? folders : []),
    ...(Array.isArray(additionalFolders) ? additionalFolders : []),
  ]
  const seen = new Set<string>()
  const normalized: string[] = []

  candidates.forEach((folder) => {
    if (typeof folder !== 'string') return
    const value = folder.trim()
    // Dog's working directory is not a project: it is never remembered.
    if (!value || isDogFolder(value)) return

    const key = value.replace(/\\/g, '/').replace(/\/+$/u, '').toLowerCase() || value
    if (seen.has(key)) return
    seen.add(key)
    normalized.push(value)
  })

  return normalized.slice(0, MAX_RECENT_WORKSPACE_FOLDERS)
}

/**
 * One colour per project (utils/projectColor): the overrides a person chose.
 * Persisted state is other people's data by the time it is read back — a
 * hand-edited settings file, say — so a key that is not a non-empty string,
 * and a value that is not a whole-degree hue or `'none'`, is dropped rather
 * than carried into the map the glyph reads. A hue name such as `'blue'` is
 * dropped too, and its project returns to its hashed hue.
 */
export function normalizeProjectColors(value: unknown): Record<string, ProjectColorSetting> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const out: Record<string, ProjectColorSetting> = {}
  for (const [key, setting] of Object.entries(value as Record<string, unknown>)) {
    if (typeof key !== 'string' || key.trim() === '') continue
    if (!isProjectColorSetting(setting)) continue
    out[key] = setting
  }
  return out
}

// Relocated to shared so main can normalize the preset when it composes
// a launch); re-exported so every existing renderer import site is unchanged.
import { normalizeCliPermissionPreset } from '../../../../shared/cli-permission-preset'
import { parseCliPermissionModeId } from '../../../../shared/cli-permission-mode'

export { normalizeCliPermissionPreset }

// The app defaults for a never-chosen CLI and spawn preset live in shared, so
// main launches on exactly what this window shows (see
// effectiveAgentLaunchSettings); re-exported so the renderer import sites are
// unchanged.
import { DEFAULT_AGENT_LAUNCH_CLI, DEFAULT_AGENT_SPAWN_PERMISSION_PRESET } from '../../../../shared/launch-settings'

export { DEFAULT_AGENT_SPAWN_PERMISSION_PRESET }

// A remembered model + reasoning-effort pick. Kept only when it names a CLI and
// carries at least one choice for it; a partial blob drops back to "no
// override" so resolution falls through to the CLI's own default (no model and
// no effort flag). A level with no model is kept on purpose — "the CLI's
// default model at high effort" is a real selection — so `model` may normalize
// to an empty string while `reasoning` survives.
export function normalizeCliModelSelection(
  input: AgentCliModelSelection | null | undefined,
): AgentCliModelSelection | null {
  if (!input || typeof input !== 'object') return null
  const selection = input as Partial<AgentCliModelSelection>
  const cli = typeof selection.cli === 'string' ? selection.cli.trim() : ''
  const model = typeof selection.model === 'string' ? selection.model.trim() : ''
  const reasoning = typeof selection.reasoning === 'string' ? selection.reasoning.trim() : ''
  if (!cli || (!model && !reasoning)) return null
  return { cli, model, ...(reasoning ? { reasoning } : {}) }
}

export function normalizeSelectedCli(
  input: AgentCli | null | undefined,
  fallback: AgentCli = DEFAULT_AGENT_LAUNCH_CLI,
): AgentCli {
  const safeFallback = isSelectableAgentCli(fallback) ? fallback : DEFAULT_AGENT_LAUNCH_CLI
  if (typeof input === 'string' && input.trim()) {
    const trimmed = input.trim()
    // A persisted selection naming a CLI that is not agent-selectable (muse,
    // generic-shell — the hooks-only rule) normalizes to the fallback HERE, at
    // read time, so every picker shows the real default before any spawn —
    // instead of the value being silently swapped at spawn time by the catalog
    // clamp. Unknown ids pass through: a user plugin may well be eligible, and
    // the catalog/availability layers own that question.
    return isSelectableAgentCli(trimmed) ? trimmed : safeFallback
  }
  return safeFallback
}

function normalizeCliRuntimes(
  cliRuntimes: Partial<Record<AgentCli, Partial<CliRuntimeSettings>>> | undefined,
  defaults: AppSettings,
): AppSettings['cliRuntimes'] {
  const canonicalClaude = cliRuntimes?.['claude-code']
  const merged: AppSettings['cliRuntimes'] = {
    ...defaults.cliRuntimes,
    ...cliRuntimes,
    'claude-code': {
      ...defaults.cliRuntimes['claude-code'],
      ...canonicalClaude,
    },
  }
  delete merged.claude
  // Rebuild entries rather than mutating them: the spread above shares object
  // references with the caller's persisted settings, which may be frozen.
  const result: AppSettings['cliRuntimes'] = {}
  for (const [id, runtime] of Object.entries(merged)) {
    const models = normalizeUserModelList(runtime.models)
    const removedModels = normalizeUserModelList(runtime.removedModels)
    const { models: _dropped, removedModels: _droppedRemoved, ...rest } = runtime
    result[id] = { ...rest, ...(models ? { models } : {}), ...(removedModels ? { removedModels } : {}) }
  }
  return result
}

// User-added model ids for one CLI: trimmed, non-empty, deduped.
export function normalizeUserModelList(input: unknown): string[] | undefined {
  if (!Array.isArray(input)) return undefined
  const seen = new Set<string>()
  const models: string[] = []
  for (const entry of input) {
    if (typeof entry !== 'string') continue
    const model = entry.trim()
    if (!model || seen.has(model)) continue
    seen.add(model)
    models.push(model)
  }
  return models.length > 0 ? models : undefined
}

// One model row as a CLI reported it. Everything but `id` is optional and
// dropped when it is not the type the shape declares, so a probe parser that
// grows a field cannot inject a wrong-typed value into every picker.
function normalizeDiscoveredModel(input: unknown): DiscoveredCliModel | null {
  if (!input || typeof input !== 'object') return null
  const candidate = input as Partial<DiscoveredCliModel>
  const id = typeof candidate.id === 'string' ? candidate.id.trim() : ''
  if (!id) return null
  const model: DiscoveredCliModel = { id }
  const text = (value: unknown): string | undefined => {
    const trimmed = typeof value === 'string' ? value.trim() : ''
    return trimmed || undefined
  }
  const displayName = text(candidate.displayName)
  if (displayName) model.displayName = displayName
  const description = text(candidate.description)
  if (description) model.description = description
  const resolvedModel = text(candidate.resolvedModel)
  if (resolvedModel) model.resolvedModel = resolvedModel
  if (
    typeof candidate.contextWindow === 'number' &&
    Number.isFinite(candidate.contextWindow) &&
    candidate.contextWindow > 0
  ) {
    model.contextWindow = candidate.contextWindow
  }
  if (Array.isArray(candidate.effortLevels)) {
    const levels = candidate.effortLevels.map((level) => text(level)).filter((level): level is string => Boolean(level))
    if (levels.length > 0) model.effortLevels = levels
  }
  const defaultEffort = text(candidate.defaultEffort)
  if (defaultEffort) model.defaultEffort = defaultEffort
  if (typeof candidate.supportsFastMode === 'boolean') model.supportsFastMode = candidate.supportsFastMode
  // Kept only as a parseable ISO timestamp: the "New" chip does date arithmetic
  // on it, and a garbled value would either light a row up forever or never.
  const firstSeenAt = text(candidate.firstSeenAt)
  if (firstSeenAt && Number.isFinite(Date.parse(firstSeenAt))) model.firstSeenAt = firstSeenAt
  return model
}

// What each CLI last reported about its own models, keyed by plugin id. Wholly
// app-owned: an entry that does not carry the recorded shape (models array,
// known source, a fetch timestamp) is dropped rather than repaired, because a
// half-parsed catalog would put rows the CLI never listed into every picker.
// An entry whose models array is empty is kept — "probed, listed nothing" is a
// state the Settings CLI detail has to be able to tell from "never probed".
export function normalizeCliModelCatalogs(
  input: unknown,
): Partial<Record<AgentCli, DiscoveredCliModelCatalog>> | undefined {
  if (!input || typeof input !== 'object') return undefined
  const result: Partial<Record<AgentCli, DiscoveredCliModelCatalog>> = {}
  for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
    const cli = key.trim()
    if (!cli || !value || typeof value !== 'object') continue
    const candidate = value as Partial<DiscoveredCliModelCatalog>
    if (!Array.isArray(candidate.models)) continue
    if (candidate.source !== 'argv-probe' && candidate.source !== 'agent-sdk') continue
    const fetchedAt = typeof candidate.fetchedAt === 'string' ? candidate.fetchedAt.trim() : ''
    if (!fetchedAt) continue
    const seen = new Set<string>()
    const models: DiscoveredCliModel[] = []
    for (const entry of candidate.models) {
      const model = normalizeDiscoveredModel(entry)
      if (!model || seen.has(model.id)) continue
      seen.add(model.id)
      models.push(model)
    }
    const catalog: DiscoveredCliModelCatalog = { models, fetchedAt, source: candidate.source }
    const cliVersion = typeof candidate.cliVersion === 'string' ? candidate.cliVersion.trim() : ''
    if (cliVersion) catalog.cliVersion = cliVersion
    result[cli] = catalog
  }
  return Object.keys(result).length > 0 ? result : undefined
}

// What "New chat in project" opens on before the person has ever picked:
// Conversation, the chat agent (owner ruling 2026-12-10). It replaces two
// earlier rulings: a plain Terminal on a fresh profile (2026-09-26), and
// Terminal agent after first-run setup (2026-12-09). The chat runs on an
// installed agent that has a chat runtime, the remembered one when it has one
// (`useAgentComposer`). With none installed, Conversation stays chosen and the
// panel shows how to install one, rather than starting something else in its
// place. After the first pick the launcher remembers the last one.
const FIRST_RUN_NEW_CHAT_AGENT: NewChatAgentChoice = { kind: 'conversation' }

// What the New chat that first-run setup hands back on opens: the same choice,
// even when Run setup again finds another one remembered, because the first
// thing a person sees after setup is New chat, ready to type to an agent.
export const AFTER_SETUP_NEW_CHAT_AGENT: NewChatAgentChoice = FIRST_RUN_NEW_CHAT_AGENT

// Persisted "New chat in project" agent choice. Anything that is not one of the
// three spawn kinds — a malformed blob — falls
// back to the first-run choice. A remembered explicit choice still wins.
export function normalizeNewChatAgentChoice(input: unknown): NewChatAgentChoice {
  if (!input || typeof input !== 'object') return { ...FIRST_RUN_NEW_CHAT_AGENT }
  const choice = input as Partial<NewChatAgentChoice>
  if (choice.kind === 'terminal' || choice.kind === 'general' || choice.kind === 'conversation')
    return { kind: choice.kind }
  return { ...FIRST_RUN_NEW_CHAT_AGENT }
}

// Module-contributed settings sections persist their values in a `module:<id>`
// namespace inside app settings (see AppSettings.moduleSettings). The prefix is
// the collision guard between module keyspaces and shell settings keys.
export const MODULE_SETTINGS_NAMESPACE_PREFIX = 'module:'

export function moduleSettingsNamespace(moduleId: string): string {
  return `${MODULE_SETTINGS_NAMESPACE_PREFIX}${moduleId.trim()}`
}

export function normalizeModuleSettings(value: unknown): Record<string, Record<string, unknown>> {
  if (!value || typeof value !== 'object') return {}
  const result: Record<string, Record<string, unknown>> = {}
  for (const [namespace, entry] of Object.entries(value as Record<string, unknown>)) {
    const key = namespace.trim()
    if (!key.startsWith(MODULE_SETTINGS_NAMESPACE_PREFIX)) continue
    if (key.length === MODULE_SETTINGS_NAMESPACE_PREFIX.length) continue
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) continue
    result[key] = { ...(entry as Record<string, unknown>) }
  }
  return result
}

// Idle-terminal pause threshold, in minutes. Default 15. Bounds mirror the main
// reap policy's clamp ([1 min, 24 h]) so the UI and the runtime agree.
export const DEFAULT_TERMINAL_IDLE_SUSPEND_MINUTES = 15
export const MIN_TERMINAL_IDLE_SUSPEND_MINUTES = 1
export const MAX_TERMINAL_IDLE_SUSPEND_MINUTES = 24 * 60

export function normalizeTerminalIdleSuspendMinutes(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TERMINAL_IDLE_SUSPEND_MINUTES
  }
  return Math.max(MIN_TERMINAL_IDLE_SUSPEND_MINUTES, Math.min(MAX_TERMINAL_IDLE_SUSPEND_MINUTES, Math.round(value)))
}

// Recency floor for the idle-terminal pauser: the N most recently used agent
// terminals are always left running, even once idle past the threshold. Bounds
// mirror the main reap policy's clamp ([0, 20]); 0 means pause everything idle.
export const DEFAULT_TERMINAL_KEEP_RECENT_ALIVE = 3
export const MIN_TERMINAL_KEEP_RECENT_ALIVE = 0
export const MAX_TERMINAL_KEEP_RECENT_ALIVE = 20

export function normalizeTerminalKeepRecentAlive(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    return DEFAULT_TERMINAL_KEEP_RECENT_ALIVE
  }
  return Math.max(MIN_TERMINAL_KEEP_RECENT_ALIVE, Math.min(MAX_TERMINAL_KEEP_RECENT_ALIVE, Math.round(value)))
}

/** A stored place for new chats' fresh containers; null for anything that is not one. */
export function normalizeNewChatContainer(value: unknown): ContainerHost | null {
  return value ? parseContainerHost(value) : null
}

export function normalizeFollowUpBehavior(value: unknown): FollowUpBehavior {
  return value === 'steer' ? 'steer' : 'queue'
}

const PANE_DOCKS: ReadonlySet<string> = new Set<PaneDock>(['left', 'right', 'bottom', 'beside', 'center'])
const PANE_DOCK_KINDS: ReadonlySet<string> = new Set<PaneDockKind>([
  'browser',
  'terminal',
  'files',
  'diff',
  'git',
  'document',
  'library',
  'extension',
  'agent',
  'editor',
])

/** The remembered places of the tool tabs, keeping only known kinds and places. */
export function normalizePaneDocks(value: unknown): Partial<Record<PaneDockKind, PaneDock>> {
  if (!value || typeof value !== 'object') return {}
  const docks: Partial<Record<PaneDockKind, PaneDock>> = {}
  for (const [kind, dock] of Object.entries(value as Record<string, unknown>)) {
    if (PANE_DOCK_KINDS.has(kind) && typeof dock === 'string' && PANE_DOCKS.has(dock))
      docks[kind as PaneDockKind] = dock as PaneDock
  }
  return docks
}

const LAYOUT_TEMPLATE_TOOLS: ReadonlySet<string> = new Set<ChatLayoutTool>([
  'files',
  'git',
  'library',
  'terminal',
  'browser',
  'agent',
])
// The tools that a chat opens at most once. A second one in a template would
// be the same tab, so it cannot stand in a second place.
const SINGLE_LAYOUT_TOOLS: ReadonlySet<ChatLayoutTool> = new Set<ChatLayoutTool>(['files', 'git', 'library', 'agent'])
// A saved template's id, as `nanoid` makes them. The templates that ship with
// the app use words, so an id from settings can never take the place of one.
const SAVED_LAYOUT_TEMPLATE_ID = /^[A-Za-z0-9_-]{1,64}$/u
const MAX_LAYOUT_TEMPLATES = 50
const MAX_LAYOUT_TEMPLATE_NAME_LENGTH = 80
// As many tools as a chat can have open (workspacePaneSlice's MAX_PANE_TABS).
const MAX_LAYOUT_TEMPLATE_TOOLS = 24
const MAX_LAYOUT_TEMPLATE_DEPTH = 8

type LayoutTemplateWalk = { strips: number; chatStrips: number; tools: number; single: Set<ChatLayoutTool> }

function layoutWeight(value: unknown): { weight?: number } {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? { weight: value } : {}
}

function normalizeLayoutStrip(raw: Record<string, unknown>, walk: LayoutTemplateWalk): ChatLayoutStrip | null {
  if (!Array.isArray(raw.tools)) return null
  const tools: ChatLayoutTool[] = []
  for (const tool of raw.tools) {
    if (typeof tool !== 'string' || !LAYOUT_TEMPLATE_TOOLS.has(tool)) continue
    if (walk.tools >= MAX_LAYOUT_TEMPLATE_TOOLS) break
    const kind = tool as ChatLayoutTool
    if (SINGLE_LAYOUT_TOOLS.has(kind)) {
      if (walk.single.has(kind)) continue
      walk.single.add(kind)
    }
    tools.push(kind)
    walk.tools += 1
  }
  const chats = raw.chats === true
  // A strip with nothing to open would be an empty strip in every new chat.
  if (!chats && tools.length === 0) return null
  if (chats) walk.chatStrips += 1
  walk.strips += 1
  const selected = raw.selected
  return {
    type: 'tabset',
    ...layoutWeight(raw.weight),
    ...(typeof raw.dock === 'string' && PANE_DOCKS.has(raw.dock) ? { dock: raw.dock as PaneDock } : {}),
    ...(chats ? { chats: true as const } : {}),
    tools,
    ...(typeof selected === 'number' && Number.isInteger(selected) && selected > 0 && selected < tools.length
      ? { selected }
      : {}),
  }
}

function normalizeLayoutRow(value: unknown, depth: number, walk: LayoutTemplateWalk): ChatLayoutRow | null {
  if (!value || typeof value !== 'object' || depth > MAX_LAYOUT_TEMPLATE_DEPTH) return null
  const raw = value as Record<string, unknown>
  if (raw.type !== 'row' || !Array.isArray(raw.children)) return null
  const children: ChatLayoutRow['children'] = []
  for (const child of raw.children) {
    if (!child || typeof child !== 'object') continue
    const node =
      (child as { type?: unknown }).type === 'tabset'
        ? normalizeLayoutStrip(child as Record<string, unknown>, walk)
        : normalizeLayoutRow(child, depth + 1, walk)
    if (node) children.push(node)
  }
  if (children.length === 0) return null
  return { type: 'row', ...layoutWeight(raw.weight), children }
}

/**
 * A saved chat layout's arrangement, or null when it is not one: its root is
 * a row, and exactly one strip holds the chats. A tool of a kind this build
 * does not know, a second copy of a tool that a chat opens once, and a strip
 * or row left with nothing in it are dropped.
 */
export function normalizeChatLayout(value: unknown): ChatLayoutRow | null {
  const walk: LayoutTemplateWalk = { strips: 0, chatStrips: 0, tools: 0, single: new Set() }
  const layout = normalizeLayoutRow(value, 0, walk)
  return layout && walk.chatStrips === 1 ? layout : null
}

/** A template's name as it is kept: trimmed and not too long, or null for none. */
export function normalizeLayoutTemplateName(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const name = value.trim().slice(0, MAX_LAYOUT_TEMPLATE_NAME_LENGTH).trim()
  return name.length > 0 ? name : null
}

/** The saved layout templates, keeping only the well-formed ones, each id once. */
export function normalizeLayoutTemplates(value: unknown): ChatLayoutTemplate[] {
  if (!Array.isArray(value)) return []
  const templates: ChatLayoutTemplate[] = []
  const ids = new Set<string>()
  for (const candidate of value) {
    if (templates.length >= MAX_LAYOUT_TEMPLATES) break
    if (!candidate || typeof candidate !== 'object') continue
    const raw = candidate as Partial<Record<keyof ChatLayoutTemplate, unknown>>
    if (typeof raw.id !== 'string' || !SAVED_LAYOUT_TEMPLATE_ID.test(raw.id) || ids.has(raw.id)) continue
    const name = normalizeLayoutTemplateName(raw.name)
    const layout = normalizeChatLayout(raw.layout)
    if (!name || !layout) continue
    ids.add(raw.id)
    templates.push({ id: raw.id, name, layout })
  }
  return templates
}

/** The template New chat last started a chat with; New chat reads one it no longer has as Conversation only. */
export function normalizeLastLayoutTemplateId(value: unknown): string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64
    ? value
    : CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID
}

export const defaultAppSettings = (): AppSettings => ({
  cliRuntimes: {
    codex: { command: 'codex' },
    'claude-code': {
      command: 'claude',
    },
  },
  hosts: {},
  machineMarks: {},
  keybindings: defaultKeybindingSettings(),
  mcp: defaultMcpSettings(),
  lastSelectedCli: DEFAULT_AGENT_LAUNCH_CLI,
  textGeneration: { enabled: true, engine: null, writingStyle: { ...DEFAULT_WRITING_STYLE } },
  lastNewChatAgent: { ...FIRST_RUN_NEW_CHAT_AGENT },
  // No default editor: the control resolves the first target the machine
  // actually has. Naming one here would claim an install we have not probed.
  lastFolderOpenTarget: null,
  lastAgentSpawnPermissionPreset: DEFAULT_AGENT_SPAWN_PERMISSION_PRESET,
  // No CLI chosen for yet: every one reads the app-wide default above.
  cliPermissionPresets: {},
  cliPermissionModes: {},
  projectUsage: {},
  worktreeBranchPrefix: AGENT_BRANCH_PREFIX,
  autoCompactChats: false,
  // Every project's New chat opens in a worktree until it is turned off there.
  projectNewChatWorktree: {},
  lastSelectedAgentModel: null,
  projectKnowledgeRoots: {},
  // Nothing seen yet. Every project in the map got there by being shown once,
  // so a fresh profile allocates as its first sidebar renders rather than
  // pre-colouring projects it has never opened.
  projectColors: {},
  projectIcons: {},
  recentWorkspaceFolders: [],
  appearance: defaultAppearanceSettings(),
  modules: {},
  moduleSettings: {},
  modulesChosen: false,
  firstRunCliCardDismissed: false,
  hasAdoptedAgentConfig: false,
  conversationImportOffered: false,
  firstRunSetupDone: false,
  terminalIdleSuspendMinutes: DEFAULT_TERMINAL_IDLE_SUSPEND_MINUTES,
  terminalKeepRecentAlive: DEFAULT_TERMINAL_KEEP_RECENT_ALIVE,
  settleOnPullRequestMerge: true,
  keepChatsWithOpenPullRequest: true,
  sidebarWorkingSection: false,
  sidebarHoverReveal: true,
  autoSettleAfterDays: DEFAULT_AUTO_SETTLE_AFTER_DAYS,
  browserAutoFloatAgentPreview: true,
  paneDocks: {},
  layoutTemplates: [],
  // A new chat opens on its conversation alone until the person picks a layout.
  lastLayoutTemplateId: CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID,
  // A message sent mid-turn waits for the turn, as every one did before the
  // choice: a steer is something a person asks for.
  followUpBehavior: 'queue',
  // New chats run on this computer unless the person picks a place for fresh containers.
  newChatContainer: null,
  // Off is the rule from before background mode exactly; keeping a process alive is a choice
  // the user has to make, never one an upgrade makes for them.
  keepRunningInBackground: false,
})

export function normalizeAppSettings(settings: Partial<AppSettings> | undefined, workspaces: Workspace[]): AppSettings {
  const defaults = defaultAppSettings()
  return {
    ...defaults,
    cliRuntimes: normalizeCliRuntimes(settings?.cliRuntimes, defaults),
    hosts: normalizeAgentLaunchHosts(settings?.hosts),
    machineMarks: normalizeMachineMarkSettings(settings?.machineMarks),
    cliModelCatalog: normalizeCliModelCatalogs(settings?.cliModelCatalog),
    keybindings: normalizeKeybindingSettings(settings?.keybindings),
    mcp: normalizeMcpSettings(settings?.mcp),
    lastSelectedCli: normalizeSelectedCli(settings?.lastSelectedCli, defaults.lastSelectedCli),
    textGeneration: normalizeTextGenerationSettings(settings?.textGeneration),
    lastNewChatAgent: normalizeNewChatAgentChoice(settings?.lastNewChatAgent),
    lastFolderOpenTarget: isFolderOpenTargetId(settings?.lastFolderOpenTarget) ? settings.lastFolderOpenTarget : null,
    lastAgentSpawnPermissionPreset: normalizeCliPermissionPreset(settings?.lastAgentSpawnPermissionPreset),
    cliPermissionPresets: normalizeCliPermissionPresets(settings?.cliPermissionPresets),
    cliPermissionModes: normalizeCliPermissionModes(settings?.cliPermissionModes),
    projectUsage: normalizeProjectUsageMap(settings?.projectUsage),
    worktreeBranchPrefix: effectiveWorktreeBranchPrefix(settings?.worktreeBranchPrefix),
    autoCompactChats: settings?.autoCompactChats === true,
    projectNewChatWorktree: normalizeProjectNewChatWorktree(settings?.projectNewChatWorktree),
    // Every field here is built explicitly and `settings` is never spread, so a
    // key this build does not know drops on every hydration.
    lastSelectedAgentModel: normalizeCliModelSelection(settings?.lastSelectedAgentModel),
    projectKnowledgeRoots: normalizeProjectKnowledgeRoots(settings?.projectKnowledgeRoots),
    // Not pruned against the open workspaces: a project's colour has to
    // survive closing every chat in it and opening one again next week, or "it
    // never changes behind your back" is untrue for exactly the projects a
    // person comes back to.
    projectColors: normalizeProjectColors(settings?.projectColors),
    projectIcons: normalizeProjectIcons(settings?.projectIcons),
    recentWorkspaceFolders: normalizeRecentWorkspaceFolders(
      settings?.recentWorkspaceFolders,
      workspaces.map((ws) => ws.folderPath),
    ),
    appearance: normalizeAppearanceSettings(settings?.appearance),
    modules: normalizeModuleOverrides(settings?.modules),
    moduleSettings: normalizeModuleSettings(settings?.moduleSettings),
    modulesChosen: settings?.modulesChosen === true,
    firstRunCliCardDismissed: settings?.firstRunCliCardDismissed === true,
    hasAdoptedAgentConfig: settings?.hasAdoptedAgentConfig === true,
    conversationImportOffered: settings?.conversationImportOffered === true,
    firstRunSetupDone: settings?.firstRunSetupDone === true,
    terminalIdleSuspendMinutes: normalizeTerminalIdleSuspendMinutes(settings?.terminalIdleSuspendMinutes),
    terminalKeepRecentAlive: normalizeTerminalKeepRecentAlive(settings?.terminalKeepRecentAlive),
    // Settings ▸ Settled chats, read the way main's copy of them is read
    // (`normalizeSettledChatsSettings`), so a window and main cannot disagree
    // about a default.
    ...normalizeSettledChatsSettings(settings),
    sidebarWorkingSection: settings?.sidebarWorkingSection === true,
    // Only an explicit stored `false` turns it off: a profile from before the
    // switch existed gets the default, like every other window behaviour here.
    sidebarHoverReveal: settings?.sidebarHoverReveal !== false,
    // Only an explicit stored `false` turns the player off: it is the
    // feature's default, and an unreadable value should not hide an agent.
    browserAutoFloatAgentPreview: settings?.browserAutoFloatAgentPreview !== false,
    paneDocks: normalizePaneDocks(settings?.paneDocks),
    layoutTemplates: normalizeLayoutTemplates(settings?.layoutTemplates),
    lastLayoutTemplateId: normalizeLastLayoutTemplateId(settings?.lastLayoutTemplateId),
    // Only an explicit stored `steer` steers. A profile from before the choice
    // has none, and keeps queueing, which is what its Enter always did.
    followUpBehavior: normalizeFollowUpBehavior(settings?.followUpBehavior),
    newChatContainer: normalizeNewChatContainer(settings?.newChatContainer),
    // Only an explicit stored `true` keeps the app alive past its last window;
    // anything else (fresh profile, corrupt value) reads as off.
    keepRunningInBackground: settings?.keepRunningInBackground === true,
  }
}

// Where files open: the editor window, beside its own file tree (owner ruling
// 2026-09-25: the in-app editor tab is too much going on around the file). The
// in-app editor stays a choice in Settings → Appearance, and Settings is the
// only thing that moves this value — docking one file back, or dragging one
// tab out, moves that file and leaves the preference alone.
export const DEFAULT_OPEN_FILES_IN_EXTERNAL_WINDOW = true
// Where a Git diff opens. A separate OS window is
// the default; the
// pane's Diff tab is the in-app home the person can flip back to. Sticky, like
// the file preference above: the band's two buttons are what write it.
export const DEFAULT_DIFF_OPENS_IN_WINDOW = true
/**
 * How a diff is drawn: two panes or one. The
 * default is side by side; the diff window's icon-only toggle is
 * the only thing that writes it, and it is app-wide rather than per window
 * because it is how this person reads a diff, not a property of one file.
 */
export type DiffViewMode = 'side-by-side' | 'unified'
export const DEFAULT_DIFF_VIEW: DiffViewMode = 'side-by-side'
export const DEFAULT_CHECK_CLI_VERSIONS = true

/**
 * What the Extensions page shows: its filter and its search. The store holds
 * them, as it holds the Settings page's section, because the page unmounts
 * whenever another page opens (the catalogue, say). Back and the catalogue's
 * back chevron then return to the filter and the search that the person left.
 * The filter is also the page's history view, so each filter is a stop of its
 * own. The search is not: a stop for every letter typed would push the chats
 * out of the history.
 */
export interface ExtensionsPageState {
  filter: ExtensionsFilter
  query: string
}

export function isExtensionsFilter(value: unknown): value is ExtensionsFilter {
  return typeof value === 'string' && (EXTENSIONS_FILTERS as readonly string[]).includes(value)
}

export interface SettingsSliceState {
  appSettings: AppSettings
  settingsOverlay: SettingsOverlayState
  extensionsPage: ExtensionsPageState
  // The active door-routed full-page surface for this window (global-surfaces
  // epic 1704): a registered surface id (e.g. 'design') or null when a
  // workspace — not a door — owns the card region. Per-window and transient
  // (omitted from extractSettingsFields / partializeWorkspaceStoreState, so
  // never persisted and never replicated across windows). Unlike the Settings
  // overlay this is a MOUNT KIND that pre-empts the workspace card region
  // rather than floating a dialog over it, so opening a door and activating a
  // workspace are mutually exclusive — the sidebar selection invariant.
  activeGlobalSurface: string | null
  // The active modal surface for this window (doors→modals, 2026-09-01): a
  // registered modal-surface id (a module's) or null. Automations, Design and
  // Plugins left this field for `activeGlobalSurface` (Extensions drawer
  // ruling, 2026-09-05), and Settings, Usage and the plugins and skills
  // catalogue followed (pages, not pop-ups, 2026-12-03): the product's own
  // destinations route the card region rather than floating over it. Per-window and transient like
  // activeGlobalSurface, but a FLOAT, not a mount kind: the modal shell sits
  // over whatever owns the card region — a workspace or a door — and closing
  // it lands exactly where the user was. One modal at a time: opening one
  // replaces another. Activating a workspace clears it (workspacesSlice), so
  // a reveal always lands on a visible workspace.
  activeModalSurface: string | null
  // The workspace the open modal was opened FROM, when its opener had one (the
  // pane strip passes its own; a command or a notification passes none). A
  // sibling field rather than a shape change on `activeModalSurface`, so every
  // existing reader of "which modal is open?" keeps reading one string. It is
  // set, cleared and survived exactly as that field is — the two are only ever
  // written together.
  activeModalSurfaceWorkspaceId: string | null
  // How the chat rail lists conversations by default (2026-09-07): `projects`
  // is the folder tree — a header per project over its
  // chats; `all` is one stream of every chat, newest activity first, with each
  // row naming the project it belongs to; `status` is that stream with every
  // chat whose agent is at work folded into a closed Working shelf at its
  // foot, so the list leads with what is waiting on the person; `date` is that
  // stream cut into Today, Yesterday, the previous seven and thirty days and
  // Older by the person's last message (`sidebar/dateSections.ts`). The stream is
  // what a fresh profile opens on. Persisted in the settings envelope, and set
  // both in Settings ▸ Sidebar and from the rail's grouping menu beside New
  // chat: it is how this person reads their work, so a pick from either is
  // kept, and every window opens in it (owner request 2026-12-06).
  // `machines` is the stream cut into a fold per connection, this computer's
  // chats first and then each machine they run on (owner request 2026-12-10).
  chatListView: ChatListView
  // What each chat's row draws, line by line (owner request 2026-12-13): the
  // project's icon and name, the machine, the title and the agents' lines, in
  // the order and on the lines the person chose (`sidebar/chatRowLayout.ts`).
  // It replaced a row style and a one-line detail, and a stored pair of those
  // is read as the layout it drew. Kept beside `chatListView` for the same
  // reason, and set from the same two places.
  chatRowLayout: ChatRowLayout
  sidebarCollapsed: boolean
  // User-resizable expanded width of the workspace sidebar, in px. Persisted so
  // the rail reopens at the width the user dragged it to. Only meaningful while
  // expanded; the collapsed rail is a fixed icon width.
  sidebarWidth: number
  // Sticky "where do files open" preference. When true, opening a file routes to
  // the external editor window (a tabbed pop-up) instead of a workspace tab.
  // Set by user action — popping a tab out turns it on, docking a file back
  // turns it off — and remembered so the next file reuses the last surface.
  openFilesInExternalWindow: boolean
  // Sticky "where does a diff open" preference. True (the default) routes a
  // Git row to the standalone diff window; false routes it to the workspace
  // pane's Diff tab. Written by user action alone — the pane band's "Open in
  // separate window" turns it on, the window's "Show in the app" turns it off
  // — so the next diff opens where the last one was left.
  diffOpensInWindow: boolean
  // How a diff is DRAWN, once it is open: side by side or unified. Persisted in
  // the settings envelope beside the preference above, applied to Monaco with
  // `updateOptions` so the toggle never remounts the editor.
  diffView: DiffViewMode
  // Ask each CLI's package registry for its newest version (the Settings
  // switch "Check for CLI updates"). Mirrored into main, which runs the check.
  checkCliVersions: boolean
  // Live outcome of the deferred first-run agent-config adoption, shown on the
  // first-run overlay. Transient (not persisted via extractSettingsFields) — it
  // describes an action that ran this session, never a resumed one.
  agentConfigAdoptionResult: AgentConfigAdoptionResult | null
}

// The shapes the chat rail can take. See `chatListView` above.
export type ChatListView = 'projects' | 'status' | 'date' | 'machines' | 'all'

export function isChatListView(value: unknown): value is ChatListView {
  return value === 'projects' || value === 'status' || value === 'date' || value === 'machines' || value === 'all'
}

export interface SettingsSliceActions {
  setChatListView: (view: ChatListView) => void
  setChatRowLayout: (layout: ChatRowLayout) => void
  setSidebarCollapsed: (collapsed: boolean) => void
  setSidebarWidth: (width: number) => void
  setOpenFilesInExternalWindow: (enabled: boolean) => void
  setDiffOpensInWindow: (enabled: boolean) => void
  setDiffView: (view: DiffViewMode) => void
  setCheckCliVersions: (enabled: boolean) => void
  // Opens the Settings page (the name is older than the page).
  openSettingsOverlay: (opts?: SettingsOverlayOptions) => void
  /**
   * The person picked another section on the Settings page. `inPlace` says it
   * was by the arrow keys (see `sectionMovedInPlace`).
   */
  setSettingsSection: (section: string, opts?: { inPlace?: boolean }) => void
  closeSettingsOverlay: () => void
  // Opens the plugins and skills catalogue on the requested view, in the main
  // area: every caller (the command palette, Settings ▸ Extensions, the agent
  // "Manage skills" footers, a notification's Open) lands on it with its
  // deep link latched.
  openExtensionsSurface: (opts?: { view?: CatalogueView; installed?: boolean }) => void
  // Opens the Extensions page. A caller that names a filter lands on it with
  // the search cleared, so the rows it means are all in view. A plain open
  // (the rail's glyph) starts on All, unless the page is already showing.
  openExtensionsPage: (opts?: { filter?: ExtensionsFilter }) => void
  /** The person picked another filter on the Extensions page. */
  setExtensionsPageFilter: (filter: ExtensionsFilter) => void
  /** The person typed in the Extensions page's search. */
  setExtensionsPageQuery: (query: string) => void
  // Open/close the door-routed full-page surface (global-surfaces epic 1704).
  // `openGlobalSurface` is the generic entry a module's door calls with its own
  // registered surface id; `closeGlobalSurface` returns the card region to the
  // active workspace. Activating a workspace clears it too (see workspacesSlice).
  openGlobalSurface: (surfaceId: string) => void
  closeGlobalSurface: () => void
  // Open/close the modal surface registered under `surfaceId` (doors→modals,
  // 2026-09-01). The generic entry for the surfaces that stayed modals —
  // Reviews from the pane strip, a third party's. Settings and Usage are pages
  // now, and an old caller that still names one lands on the page. One
  // modal at a time — opening one replaces another — and opening a DOOR closes
  // the modal (see openGlobalSurface), so a routed destination is never hidden
  // behind the scrim.
  // `options.workspaceId` records the workspace the opener acted from; the
  // shell hands it to the surface's body, which is how a modal that acts on a
  // workspace knows which one without guessing at the active row.
  openModalSurface: (surfaceId: string, options?: { workspaceId?: string }) => void
  closeModalSurface: () => void
  setCliRuntime: (cli: AgentCli, update: Partial<CliRuntimeSettings>) => void
  setHostSettings: (hostId: ExecutionHostId, settings: ExecutionHostSettings | null) => void
  /** One machine's kind and colour (Settings › Machines); `null` returns it to the defaults. */
  setMachineMark: (machineId: string, mark: MachineMarkSetting | null) => void
  // Record (or clear) what one CLI reported about its own models. Replaces that
  // CLI's entry wholesale — a model the CLI no longer lists is gone from the
  // discovered layer — and never touches `cliRuntimes[cli].models`.
  setCliModelCatalog: (cli: AgentCli, catalog: DiscoveredCliModelCatalog | null) => void
  setMcpSyncEnabled: (enabled: boolean) => void
  upsertMcpServer: (server: McpServerConfig) => void
  /**
   * Write back the servers a source's Sync refreshed. Distinct from
   * `upsertMcpServer` in exactly one way: it leaves `syncEnabled` as it is.
   * Adding a server is a person saying "wire this up"; refreshing one they
   * already have is not, and turning their MCP config sync back on because
   * they pressed Sync on a source would undo a setting they chose.
   */
  refreshMcpServersFromSource: (servers: McpServerConfig[]) => void
  removeMcpServer: (serverId: string) => void
  /**
   * Switch one of the app's MCP servers on or off (the Extensions page's
   * switch). Switching one on is asking for it to reach the agents, so it turns
   * MCP sync back on, as adding a server does: with sync off no launch gets any
   * server, and the switch would do nothing. Switching one off leaves sync as
   * it is.
   */
  setMcpServerEnabled: (serverId: string, enabled: boolean) => void
  setLastSelectedCli: (cli: AgentCli) => void
  /** The prefix new worktree branches start with (Settings ▸ Worktrees); sanitized, `''` for none. */
  setWorktreeBranchPrefix: (prefix: string) => void
  /** Auto compact for chats that leave it to the default (Settings ▸ Agents). */
  setAutoCompactChats: (enabled: boolean) => void
  /**
   * Count a new chat started in the project at `folderPath`, for the project
   * pickers' order. Main records it and the store follows main's broadcast;
   * nothing is applied here first, because no picker is open while it lands.
   */
  recordProjectUse: (folderPath: string) => void
  /** Turn model-written chat titles on or off. The engine choice survives an off. */
  setTextGenerationEnabled: (enabled: boolean) => void
  /**
   * Choose the CLI/model/effort that writes chat titles, or `null` for "the
   * first supported installed CLI at its default". Same effort rule as
   * setLastSelectedAgentModel: a level outlives a model change within the CLI
   * and is dropped when the CLI changes.
   */
  setTextGenerationEngine: (selection: AgentCliModelSelection | null) => void
  /**
   * How drafted commit messages and pull requests are written: the mode, the
   * person's own instructions, or both. The instructions are kept when another
   * mode is chosen, so switching back finds them.
   */
  setTextGenerationWritingStyle: (style: Partial<TextGenerationWritingStyle>) => void
  setLastNewChatAgent: (choice: NewChatAgentChoice) => void
  /**
   * Set (or clear) one project's colour override, keyed by `projectColorKey`.
   *
   * A hue or `'none'` (the person choosing no colour) is stored as chosen.
   * `null` deletes the entry, which returns the project to the hue hashed from
   * its key — "Automatic" in the picker.
   */
  setProjectColor: (key: string, color: ProjectColorSetting | null) => void
  /** Set one project's icon, keyed by its folder; `null` returns it to the detected one. */
  setProjectIcon: (folderPath: string, icon: ProjectIconSetting | null) => void
  setLastAgentSpawnPermissionPreset: (preset: CliPermissionPreset) => void
  /** The preset spawns on one CLI launch with; `null` returns it to the app-wide default. */
  setCliPermissionPreset: (cli: AgentCli, preset: CliPermissionPreset | null, mode?: string | null) => void
  /**
   * Write (or clear with `null`) the model an agent spawn is remembered on. A
   * stored reasoning-effort level survives a model change within the same CLI
   * and is dropped when the CLI changes, per the per-CLI effort ruling; pass
   * `model: ''` for "the CLI's own default model" so the level survives that
   * choice too. `null` clears the whole selection, level included.
   */
  setLastSelectedAgentModel: (selection: AgentCliModelSelection | null) => void
  /**
   * Drop `modelIds` from the remembered launch default for `cli`, so a spawn
   * whose default named one of them falls back to the CLI's own default model
   * (no `--model` flag) rather than launching an id nothing offers.
   *
   * Called when the user RETIRES an id from `cliRuntimes[cli].models` and the
   * CLI's own list does not supply it either. Deliberately not driven by the
   * catalog going quiet: a CLI may accept an id it does not advertise, so a
   * persisted model the CLI merely stopped listing keeps launching — that is
   * the "Not listed" row in CliModelPicker. An explicit removal is a different
   * fact from a probe that no longer lists an id, and only it forgets.
   *
   * A reasoning-effort level survives, per the per-CLI effort ruling: the level
   * was chosen for the CLI, not for the model that just went away.
   */
  forgetCliModels: (cli: AgentCli, modelIds: readonly string[]) => void
  /**
   * Write (or clear with `null`) the remembered reasoning-effort level for
   * `cli`, keeping the model already chosen for that CLI. A level set while a
   * different CLI is stored replaces the selection, since levels do not
   * transfer between CLIs.
   */
  setLastSelectedAgentReasoning: (cli: AgentCli, reasoning: string | null) => void
  // Command ids are open strings: shell registry ids plus namespaced module
  // command ids (`<moduleId>.<commandId>`). The Shortcuts tab only offers rows
  // the merged registry currently exposes.
  setCommandKeybindings: (commandId: string, keybindings: string[]) => void
  setCommandKeybindingDisabled: (commandId: string, disabled: boolean) => void
  resetCommandKeybindings: (commandId: string) => void
  resetAllKeybindings: () => void
  setModuleEnabled: (moduleId: string, enabled: boolean) => void
  /**
   * Forget uninstalled modules: their enablement override and their settings
   * namespace. A later module that takes the same id starts from its own
   * manifest default, not from the choices made for the one before it.
   */
  forgetModules: (moduleIds: readonly string[]) => void
  /**
   * Write one value in a module's settings namespace (`module:<moduleId>`).
   * `undefined` deletes the key. Module enablement never touches this state,
   * so values survive a disable/enable cycle.
   */
  setModuleSettingValue: (moduleId: string, key: string, value: unknown) => void
  /** Record the user's "not now" on the first-run CLI card. One way only —
   *  there is no affordance that brings the card back, and none should be. */
  dismissFirstRunCliCard: () => void
  /** Mark this profile's one-time agent-config adoption as done. */
  markAgentConfigAdopted: () => void
  /** Record that the first-run import card was answered, by an import or by "not now". */
  markConversationImportOffered: () => void
  /** Record that first-run setup has opened, which counts as done (see
   *  `AppSettings.firstRunSetupDone`). Setup makes the import offer itself, so
   *  the first-run import card is recorded as answered too. */
  markFirstRunSetupDone: () => void
  /** Set (or clear with `null`) the live outcome of the first-run adoption,
   *  read out as one line in Settings → Agents. */
  setAgentConfigAdoptionResult: (result: AgentConfigAdoptionResult | null) => void
  /** Set how long an idle agent terminal waits before it is paused (minutes). */
  setTerminalIdleSuspendMinutes: (minutes: number) => void
  setTerminalKeepRecentAlive: (count: number) => void
  /**
   * Put a folder at the head of the recent folders, which New chat's project
   * picker lists. A chat started in a folder does this as it is made; a project
   * cloned or created from the picker does it straight away, so that it stays
   * listed even when no chat is started in it.
   */
  rememberProjectFolder: (folderPath: string) => void
  setSettleOnPullRequestMerge: (enabled: boolean) => void
  /** Keep a chat with an open pull request out of the idle rule (Settings ▸ Agents). */
  setKeepChatsWithOpenPullRequest: (enabled: boolean) => void
  setSidebarWorkingSection: (enabled: boolean) => void
  /** Show the collapsed sidebar while the pointer rests at the window's left edge. */
  setSidebarHoverReveal: (enabled: boolean) => void
  setAutoSettleAfterDays: (days: number) => void
  setBrowserAutoFloatAgentPreview: (enabled: boolean) => void
  setPaneDock: (kind: PaneDockKind, dock: PaneDock) => void
  /** Keep a chat's layout as a template that New chat offers. */
  addLayoutTemplate: (template: ChatLayoutTemplate) => void
  renameLayoutTemplate: (id: string, name: string) => void
  deleteLayoutTemplate: (id: string) => void
  /** The layout template that New chat starts on next time. */
  setLastLayoutTemplate: (id: string) => void
  setFollowUpBehavior: (behavior: FollowUpBehavior) => void
  /** Where new chats start: null for this computer, or a place that makes each a fresh container. */
  setNewChatContainer: (place: ContainerHost | null) => void
  /** Keep the app (and its running agents) alive after the last window closes. */
  setKeepRunningInBackground: (enabled: boolean) => void
  setAppearanceTheme: (theme: AppTheme) => void
  /** The theme `system` uses on one side of the OS's light/dark switch. */
  setAppearanceSystemTheme: (side: 'light' | 'dark', theme: ResolvedAppTheme) => void
  setAppearanceWindowMaterial: (material: WindowMaterial) => void
  setAppearanceChatContrast: (contrast: number) => void
  setAppearanceChatWidth: (width: ChatWidth) => void
  setAppearanceClockFormat: (format: ClockFormat) => void
  setAppearanceReplyStreaming: (mode: ReplyStreaming) => void
  setAppearanceAgentCharacters: (enabled: boolean) => void
  setAppearanceDog: (enabled: boolean) => void
  setAppearanceUsageLimits: (enabled: boolean) => void
  setAppearanceChatPills: (shown: boolean) => void
  setAppearanceComposerTrayMinimised: (minimised: boolean) => void
  setAppearanceQuietProjectIcons: (enabled: boolean) => void
  /** A family name (or comma-separated list); empty restores the bundled face. */
  setAppearanceInterfaceFont: (family: string) => void
  setAppearanceCodeFont: (family: string) => void
}

export type SettingsSlice = SettingsSliceState & SettingsSliceActions

type SettingsSliceCarrier = SettingsSliceState & { workspaces: Workspace[] }
type SettingsSliceSet = (mutator: (state: SettingsSliceCarrier) => void) => void

// The one place the settings REQUEST is cleared (which section, update
// check). Closing the page and a plain open of it run this, so a later plain
// open starts clean rather than on a stale section. Leaving the page any other
// way (a chat, another page, Back) keeps it, and every way back in writes its
// own request over it.
function clearSettingsRequest(state: SettingsSliceCarrier): void {
  state.settingsOverlay.initialTab = null
  state.settingsOverlay.checkForUpdatesRequestId = null
  delete state.settingsOverlay.agentsMachineRequest
  delete state.settingsOverlay.sectionMovedInPlace
}

export function createSettingsSlice(set: SettingsSliceSet): SettingsSlice {
  // Hoisted out of the object literal so the named conveniences below can call
  // it rather than restate it: a restated copy is how two openers drift.
  const showGlobalSurface = (state: SettingsSliceCarrier, surfaceId: string): void => {
    // A plain open of Settings starts clean, on General, with no update check
    // or machine left over from an earlier request; `openSettingsOverlay`
    // writes its own request after this.
    if (surfaceId === SETTINGS_SURFACE_ID && state.activeGlobalSurface !== SETTINGS_SURFACE_ID) {
      clearSettingsRequest(state)
    }
    // Every page opens here, the plugins and skills catalogue included (owner,
    // 2026-12-03: no pop-up windows). The sidebar keeps the chats beside every
    // page but Settings, whose sections take its column, so a page names no
    // sidebar of its own.
    state.activeGlobalSurface = surfaceId
    // A door open closes any modal (doors→modals, 2026-09-01): the door
    // routes the card region, and leaving it under the modal's scrim made
    // history back/forward look dead — the destination mounted invisibly.
    state.activeModalSurface = null
    state.activeModalSurfaceWorkspaceId = null
  }
  const openGlobalSurface = (surfaceId: string) => set((state) => showGlobalSurface(state, surfaceId))
  return {
    appSettings: defaultAppSettings(),
    settingsOverlay: { initialTab: null, checkForUpdatesRequestId: null },
    extensionsPage: { filter: 'all', query: '' },
    activeGlobalSurface: null,
    activeModalSurface: null,
    activeModalSurfaceWorkspaceId: null,
    chatListView: 'all',
    chatRowLayout: DEFAULT_CHAT_ROW_LAYOUT,
    sidebarCollapsed: false,
    sidebarWidth: SIDEBAR_DEFAULT_WIDTH,
    openFilesInExternalWindow: DEFAULT_OPEN_FILES_IN_EXTERNAL_WINDOW,
    diffOpensInWindow: DEFAULT_DIFF_OPENS_IN_WINDOW,
    diffView: DEFAULT_DIFF_VIEW,
    checkCliVersions: DEFAULT_CHECK_CLI_VERSIONS,
    agentConfigAdoptionResult: null,

    setChatListView: (view) =>
      set((state) => {
        state.chatListView = view
      }),

    // Every layout is made drawable on its way in, so a builder that dropped
    // the title or put the agents mid-row cannot leave a row with nothing to
    // say. An equal layout keeps the one in the store, so the rows that read
    // it do not redraw.
    setChatRowLayout: (layout) =>
      set((state) => {
        const next = normalizeChatRowLayout(layout) ?? DEFAULT_CHAT_ROW_LAYOUT
        if (!chatRowLayoutsEqual(state.chatRowLayout, next)) state.chatRowLayout = next
      }),

    setSidebarCollapsed: (collapsed) =>
      set((state) => {
        state.sidebarCollapsed = collapsed
      }),

    setSidebarWidth: (width) =>
      set((state) => {
        state.sidebarWidth = clampSidebarWidth(width)
      }),

    setOpenFilesInExternalWindow: (enabled) =>
      set((state) => {
        state.openFilesInExternalWindow = enabled
      }),

    setDiffOpensInWindow: (enabled) =>
      set((state) => {
        state.diffOpensInWindow = enabled
      }),

    setDiffView: (view) =>
      set((state) => {
        state.diffView = view
      }),

    setCheckCliVersions: (enabled) =>
      set((state) => {
        state.checkCliVersions = enabled
      }),

    openSettingsOverlay: (opts) => {
      // The Extensions browse deep-link lands on the Extensions catalogue
      // page, not on a settings section. The latch dispatch stays outside the
      // producer — its listeners run synchronously and must never observe a
      // mid-update store.
      if (isConnectorsFoldedSettingsTab(opts?.initialTab)) {
        dispatchExtensionsSurfaceTarget({ view: CATALOGUE_VIEWS.plugins })
        // Through the one opener, not a second copy of it.
        openGlobalSurface(EXTENSIONS_CATALOGUE_SURFACE_ID)
        return
      }
      set((state) => {
        // A plain open of the page already showing (the rail glyph, the
        // shortcut) stays on the section the person is on.
        const keptSection = state.activeGlobalSurface === SETTINGS_SURFACE_ID ? state.settingsOverlay.initialTab : null
        // The page is a door like any other, so it opens by the one rule doors
        // open by (which closes any modal), in the same change as the section
        // it shows: the window never draws the page on the section it is
        // leaving.
        showGlobalSurface(state, SETTINGS_SURFACE_ID)
        state.settingsOverlay.initialTab = opts?.initialTab ?? keptSection
        state.settingsOverlay.checkForUpdatesRequestId = opts?.checkForUpdates ? Date.now() : null
        delete state.settingsOverlay.sectionMovedInPlace
        if (opts?.agentsMachine) {
          lastAgentsMachineRequestId = Math.max(lastAgentsMachineRequestId + 1, Date.now())
          state.settingsOverlay.agentsMachineRequest = {
            hostId: opts.agentsMachine,
            requestId: lastAgentsMachineRequestId,
          }
        } else {
          delete state.settingsOverlay.agentsMachineRequest
        }
      })
    },

    setSettingsSection: (section, opts) =>
      set((state) => {
        state.settingsOverlay.initialTab = section
        if (opts?.inPlace) state.settingsOverlay.sectionMovedInPlace = true
        else delete state.settingsOverlay.sectionMovedInPlace
      }),

    closeSettingsOverlay: () =>
      set((state) => {
        // Only ever closes SETTINGS: a caller that means "leave settings" must
        // not close another page someone opened in the meantime.
        if (state.activeGlobalSurface === SETTINGS_SURFACE_ID) state.activeGlobalSurface = null
        clearSettingsRequest(state)
      }),

    openExtensionsSurface: (opts) => {
      // Latch the deep-link first (the surface drains it on mount or live),
      // then open the door — the same order the automations deep-link uses.
      // The dispatch stays outside the producer so its synchronous listeners
      // never observe a mid-update store.
      dispatchExtensionsSurfaceTarget({
        view: opts?.view ?? CATALOGUE_VIEWS.plugins,
        installed: opts?.installed,
      })
      // Through `openGlobalSurface`, the one opener every page uses. A caller
      // inside Settings (Settings ▸ Extensions, "Browse marketplace") leaves
      // its section behind as a history entry, so Back returns to it.
      openGlobalSurface(EXTENSIONS_CATALOGUE_SURFACE_ID)
    },

    openExtensionsPage: (opts) =>
      set((state) => {
        if (opts?.filter) {
          state.extensionsPage = { filter: opts.filter, query: '' }
        } else if (state.activeGlobalSurface !== EXTENSIONS_PAGE_SURFACE_ID) {
          state.extensionsPage = { filter: 'all', query: '' }
        }
        showGlobalSurface(state, EXTENSIONS_PAGE_SURFACE_ID)
      }),

    setExtensionsPageFilter: (filter) =>
      set((state) => {
        state.extensionsPage.filter = filter
      }),

    setExtensionsPageQuery: (query) =>
      set((state) => {
        state.extensionsPage.query = query
      }),

    openGlobalSurface,

    closeGlobalSurface: () =>
      set((state) => {
        state.activeGlobalSurface = null
      }),

    openModalSurface: (surfaceId, options) => {
      // Settings and Usage are pages, not pop-ups (owner, 2026-12-03). A caller
      // that still asks for either as a modal gets the page rather than
      // nothing: a modal by these ids would have no body to show.
      if (surfaceId === SETTINGS_SURFACE_ID || surfaceId === USAGE_SURFACE_ID) {
        openGlobalSurface(surfaceId)
        return
      }
      set((state) => {
        state.activeModalSurface = surfaceId
        state.activeModalSurfaceWorkspaceId = options?.workspaceId ?? null
      })
    },

    closeModalSurface: () =>
      set((state) => {
        state.activeModalSurface = null
        state.activeModalSurfaceWorkspaceId = null
      }),

    // The five launch settings below (CLI runtimes, MCP, the last-selected CLI,
    // the spawn permission preset; knowledge roots live in knowledgeSlice) are
    // main's. Each setter applies its change here at once, then sends main the
    // part it changed; main's answer replaces this window's copy
    // (launchSettingsClient).
    setCliRuntime: (cli, update) => {
      let runtime: CliRuntimeSettings | null = null
      set((state) => {
        const defaults = defaultAppSettings()
        state.appSettings.cliRuntimes ??= defaults.cliRuntimes
        // Unknown plugin ids default to a blank command so a row the user only
        // adds a model to does not pin the command to the plugin id; a blank
        // command resolves to the plugin manifest binary at launch.
        const fallback = defaults.cliRuntimes[cli] ?? { command: '' }
        const next = {
          ...fallback,
          ...state.appSettings.cliRuntimes[cli],
          ...update,
        }
        state.appSettings.cliRuntimes[cli] = next
        // A plain copy for main: `next.models` can still be the draft's array.
        runtime = {
          ...next,
          ...(next.models ? { models: [...next.models] } : {}),
          ...(next.removedModels ? { removedModels: [...next.removedModels] } : {}),
        }
      })
      if (runtime) launchSettingsClient.update({ cliRuntimes: { [cli]: runtime } })
    },

    // One machine's settings (Settings ▸ Machines), replaced whole; `null`
    // forgets them. Main's answer replaces this copy, like every setter here.
    setHostSettings: (hostId, settings) => {
      set((state) => {
        const hosts = { ...state.appSettings.hosts }
        if (settings) hosts[hostId] = settings
        else delete hosts[hostId]
        state.appSettings.hosts = hosts
      })
      launchSettingsClient.update({ hosts: { [hostId]: settings } })
    },

    // One machine's mark, written the way a host's settings are: replaced
    // whole, `null` forgetting it, main's answer replacing this copy.
    setMachineMark: (machineId, mark) => {
      set((state) => {
        const marks = { ...state.appSettings.machineMarks }
        if (mark) marks[machineId] = mark
        else delete marks[machineId]
        state.appSettings.machineMarks = marks
      })
      launchSettingsClient.update({ machineMarks: { [machineId]: mark } })
    },

    setCliModelCatalog: (cli, catalog) =>
      set((state) => {
        // Only an explicit null clears. A payload that fails normalization is
        // not written at all: a probe that came back unusable must leave the
        // pickers rendering exactly what they rendered before, not wipe the
        // CLI's last good answer.
        const normalized = catalog ? normalizeCliModelCatalogs({ [cli]: catalog })?.[cli] : undefined
        if (catalog && !normalized) return
        const next = { ...state.appSettings.cliModelCatalog }
        if (normalized) {
          next[cli] = normalized
        } else {
          delete next[cli]
        }
        state.appSettings.cliModelCatalog = Object.keys(next).length > 0 ? next : undefined
      }),

    setMcpSyncEnabled: (enabled) => {
      set((state) => {
        state.appSettings.mcp = normalizeMcpSettings({
          ...state.appSettings.mcp,
          syncEnabled: enabled,
        })
      })
      launchSettingsClient.update({ mcp: { syncEnabled: enabled } })
    },

    upsertMcpServer: (server) => {
      const normalized = normalizeMcpServer(server)
      if (!normalized) return
      set((state) => {
        const current = normalizeMcpSettings(state.appSettings.mcp)
        state.appSettings.mcp = {
          ...current,
          syncEnabled: true,
          servers: {
            ...current.servers,
            [normalized.id]: normalized,
          },
        }
      })
      launchSettingsClient.update({ mcp: { syncEnabled: true, servers: { [normalized.id]: normalized } } })
    },

    refreshMcpServersFromSource: (servers) => {
      const refreshed: Record<string, McpServerConfig> = {}
      for (const server of servers) {
        const normalized = normalizeMcpServer(server)
        if (normalized) refreshed[normalized.id] = normalized
      }
      set((state) => {
        const current = normalizeMcpSettings(state.appSettings.mcp)
        state.appSettings.mcp = { ...current, servers: { ...current.servers, ...refreshed } }
      })
      if (Object.keys(refreshed).length > 0) launchSettingsClient.update({ mcp: { servers: refreshed } })
    },

    setMcpServerEnabled: (serverId, enabled) => {
      let changed: McpServerConfig | null = null
      set((state) => {
        const current = normalizeMcpSettings(state.appSettings.mcp)
        const server = current.servers[normalizeMcpId(serverId)]
        if (!server || server.enabled === enabled) return
        changed = { ...server, enabled }
        state.appSettings.mcp = {
          ...current,
          ...(enabled ? { syncEnabled: true } : {}),
          servers: { ...current.servers, [changed.id]: changed },
        }
      })
      const next = changed as McpServerConfig | null
      if (next) {
        launchSettingsClient.update({
          mcp: { ...(enabled ? { syncEnabled: true } : {}), servers: { [next.id]: next } },
        })
      }
    },

    removeMcpServer: (serverId) => {
      const id = normalizeMcpId(serverId)
      set((state) => {
        const current = normalizeMcpSettings(state.appSettings.mcp)
        delete current.servers[id]
        state.appSettings.mcp = { ...current, syncEnabled: true }
      })
      launchSettingsClient.update({ mcp: { syncEnabled: true, ...(id ? { servers: { [id]: null } } : {}) } })
    },

    setLastSelectedCli: (cli) => {
      set((state) => {
        state.appSettings.lastSelectedCli = cli
      })
      launchSettingsClient.update({ lastSelectedCli: cli })
    },

    setWorktreeBranchPrefix: (prefix) => {
      const worktreeBranchPrefix = sanitizeWorktreeBranchPrefix(prefix)
      set((state) => {
        state.appSettings.worktreeBranchPrefix = worktreeBranchPrefix
      })
      launchSettingsClient.update({ worktreeBranchPrefix })
    },

    setAutoCompactChats: (enabled) => {
      set((state) => {
        state.appSettings.autoCompactChats = enabled
      })
      launchSettingsClient.update({ autoCompactChats: enabled })
    },

    recordProjectUse: (folderPath) => {
      if (!folderPath.trim()) return
      launchSettingsClient.update({ projectUse: { folderPath, at: Date.now() } })
    },

    setTextGenerationEnabled: (enabled) =>
      set((state) => {
        state.appSettings.textGeneration = {
          ...normalizeTextGenerationSettings(state.appSettings.textGeneration),
          enabled,
        }
      }),

    setTextGenerationEngine: (selection) =>
      set((state) => {
        const current = normalizeTextGenerationSettings(state.appSettings.textGeneration)
        if (!selection) {
          state.appSettings.textGeneration = { ...current, engine: null }
          return
        }
        const stored = current.engine
        const reasoning = (
          selection.reasoning ?? (stored?.cli === selection.cli ? stored.reasoning : undefined)
        )?.trim()
        state.appSettings.textGeneration = {
          ...current,
          engine: { cli: selection.cli, model: selection.model.trim(), ...(reasoning ? { reasoning } : {}) },
        }
      }),

    setTextGenerationWritingStyle: (style) =>
      set((state) => {
        const current = normalizeTextGenerationSettings(state.appSettings.textGeneration)
        state.appSettings.textGeneration = {
          ...current,
          writingStyle: normalizeWritingStyle({ ...current.writingStyle, ...style }),
        }
      }),

    setLastNewChatAgent: (choice) =>
      set((state) => {
        state.appSettings.lastNewChatAgent = normalizeNewChatAgentChoice(choice)
      }),

    setProjectColor: (key, color) =>
      set((state) => {
        const projectKey = key.trim()
        if (!projectKey) return
        const current = state.appSettings.projectColors ?? {}
        if (color === null) {
          if (!Object.hasOwn(current, projectKey)) return
          const next = { ...current }
          delete next[projectKey]
          state.appSettings.projectColors = next
          return
        }
        if (!isProjectColorSetting(color)) return
        if (current[projectKey] === color) return
        state.appSettings.projectColors = { ...current, [projectKey]: color }
      }),

    setProjectIcon: (folderPath, icon) =>
      set((state) => {
        const key = folderPath.trim() ? normalizeFolderKey(folderPath) : ''
        if (!key) return
        const current = state.appSettings.projectIcons ?? {}
        if (icon === null) {
          if (!Object.hasOwn(current, key)) return
          const next = { ...current }
          delete next[key]
          state.appSettings.projectIcons = next
          return
        }
        if (!isProjectIconSetting(icon)) return
        state.appSettings.projectIcons = { ...current, [key]: icon }
      }),

    setLastAgentSpawnPermissionPreset: (preset) => {
      const normalized = normalizeCliPermissionPreset(preset)
      set((state) => {
        state.appSettings.lastAgentSpawnPermissionPreset = normalized
      })
      launchSettingsClient.update({ lastAgentSpawnPermissionPreset: normalized })
    },

    // One CLI's preset (the spawn footer's picker). Only that CLI's key goes to
    // main, so two windows setting two CLIs cannot overwrite each other, and
    // main's broadcast carries the result to every window.
    // The CLI's own mode goes with it, and is cleared with it: a choice that is
    // a preset's own mode stores no mode.
    setCliPermissionPreset: (cli, preset, mode) => {
      const normalized = preset === null ? null : normalizeCliPermissionPreset(preset)
      const ownMode = normalized ? parseCliPermissionModeId(mode) : null
      set((state) => {
        const presets = { ...state.appSettings.cliPermissionPresets }
        const modes = { ...state.appSettings.cliPermissionModes }
        if (normalized) presets[cli] = normalized
        else delete presets[cli]
        if (ownMode) modes[cli] = ownMode
        else delete modes[cli]
        state.appSettings.cliPermissionPresets = presets
        state.appSettings.cliPermissionModes = modes
      })
      launchSettingsClient.update({
        cliPermissionPresets: { [cli]: normalized },
        cliPermissionModes: { [cli]: ownMode },
      })
    },

    setLastSelectedAgentModel: (selection) =>
      set((state) => {
        if (!selection) {
          state.appSettings.lastSelectedAgentModel = null
          return
        }
        const model = selection.model.trim()
        const stored = state.appSettings.lastSelectedAgentModel
        // Effort is per-CLI: a level chosen for this CLI outlives a model
        // change (including a switch to the CLI's default model), and a level
        // chosen for a different CLI is dropped rather than carried onto a CLI
        // that may not accept it. An explicit `reasoning` on the incoming
        // selection wins over the stored one.
        const reasoning = (
          selection.reasoning ?? (stored?.cli === selection.cli ? stored.reasoning : undefined)
        )?.trim()
        if (!model && !reasoning) {
          state.appSettings.lastSelectedAgentModel = null
          return
        }
        state.appSettings.lastSelectedAgentModel = {
          cli: selection.cli,
          model,
          ...(reasoning ? { reasoning } : {}),
        }
      }),

    forgetCliModels: (cli, modelIds) =>
      set((state) => {
        const retired = new Set(modelIds.map((id) => id.trim()).filter(Boolean))
        if (retired.size === 0) return
        const stored = state.appSettings.lastSelectedAgentModel
        if (!stored || stored.cli !== cli || !retired.has(stored.model.trim())) return
        // Same shape the model setter writes for "the CLI's own default
        // model": an entry with no model and no level is nothing at all.
        const reasoning = stored.reasoning?.trim()
        state.appSettings.lastSelectedAgentModel = reasoning ? { cli, model: '', reasoning } : null
      }),

    setLastSelectedAgentReasoning: (cli, reasoning) =>
      set((state) => {
        const level = reasoning?.trim()
        const stored = state.appSettings.lastSelectedAgentModel
        // The model only survives when it belongs to the CLI the level was
        // picked for; a level for another CLI starts that CLI's selection on
        // its own default model.
        const model = stored?.cli === cli ? stored.model : ''
        if (!level && !model) {
          state.appSettings.lastSelectedAgentModel = null
          return
        }
        state.appSettings.lastSelectedAgentModel = {
          cli,
          model,
          ...(level ? { reasoning: level } : {}),
        }
      }),

    // The setters accept any non-empty command id: the Shortcuts tab only
    // offers rows from the merged shell + enabled-module registry, and stored
    // deltas for ids that are not currently registered are inert until the
    // owning module is enabled again.
    setCommandKeybindings: (commandId, keybindings) =>
      set((state) => {
        if (!commandId.trim()) return
        const current = normalizeKeybindingSettings(state.appSettings.keybindings)
        const normalized = normalizeCommandKeybindings(keybindings)
        if (normalized.length === 0) {
          delete current.overrides[commandId]
        } else {
          current.overrides[commandId] = normalized
        }
        state.appSettings.keybindings = current
      }),

    setCommandKeybindingDisabled: (commandId, disabled) =>
      set((state) => {
        if (!commandId.trim()) return
        const current = normalizeKeybindingSettings(state.appSettings.keybindings)
        if (disabled) {
          current.disabled[commandId] = true
        } else {
          delete current.disabled[commandId]
        }
        state.appSettings.keybindings = current
      }),

    resetCommandKeybindings: (commandId) =>
      set((state) => {
        if (!commandId.trim()) return
        const current = normalizeKeybindingSettings(state.appSettings.keybindings)
        delete current.overrides[commandId]
        delete current.disabled[commandId]
        state.appSettings.keybindings = current
      }),

    resetAllKeybindings: () =>
      set((state) => {
        state.appSettings.keybindings = defaultKeybindingSettings()
      }),

    setModuleEnabled: (moduleId, enabled) =>
      set((state) => {
        const id = moduleId.trim()
        if (!id) return
        state.appSettings.modules = {
          ...normalizeModuleOverrides(state.appSettings.modules),
          [id]: enabled,
        }
      }),

    forgetModules: (moduleIds) =>
      set((state) => {
        const modules = { ...normalizeModuleOverrides(state.appSettings.modules) }
        const moduleSettings = { ...normalizeModuleSettings(state.appSettings.moduleSettings) }
        for (const moduleId of moduleIds) {
          const id = moduleId.trim()
          if (!id) continue
          delete modules[id]
          delete moduleSettings[moduleSettingsNamespace(id)]
        }
        state.appSettings.modules = modules
        state.appSettings.moduleSettings = moduleSettings
      }),

    setModuleSettingValue: (moduleId, key, value) =>
      set((state) => {
        const id = moduleId.trim()
        const settingKey = key.trim()
        if (!id || !settingKey) return
        const namespace = moduleSettingsNamespace(id)
        const current = normalizeModuleSettings(state.appSettings.moduleSettings)
        const entry = { ...current[namespace] }
        if (value === undefined) {
          delete entry[settingKey]
        } else {
          entry[settingKey] = value
        }
        state.appSettings.moduleSettings = { ...current, [namespace]: entry }
      }),

    dismissFirstRunCliCard: () =>
      set((state) => {
        state.appSettings.firstRunCliCardDismissed = true
      }),

    markAgentConfigAdopted: () =>
      set((state) => {
        state.appSettings.hasAdoptedAgentConfig = true
      }),

    markConversationImportOffered: () =>
      set((state) => {
        state.appSettings.conversationImportOffered = true
      }),

    markFirstRunSetupDone: () =>
      set((state) => {
        state.appSettings.firstRunSetupDone = true
        state.appSettings.conversationImportOffered = true
      }),

    setAgentConfigAdoptionResult: (result) =>
      set((state) => {
        state.agentConfigAdoptionResult = result
      }),

    setTerminalIdleSuspendMinutes: (minutes) =>
      set((state) => {
        state.appSettings.terminalIdleSuspendMinutes = normalizeTerminalIdleSuspendMinutes(minutes)
      }),

    setSettleOnPullRequestMerge: (enabled) =>
      set((state) => {
        state.appSettings.settleOnPullRequestMerge = enabled
      }),

    setKeepChatsWithOpenPullRequest: (enabled) =>
      set((state) => {
        state.appSettings.keepChatsWithOpenPullRequest = enabled === true
      }),

    setSidebarWorkingSection: (enabled) =>
      set((state) => {
        state.appSettings.sidebarWorkingSection = enabled === true
      }),

    setSidebarHoverReveal: (enabled) =>
      set((state) => {
        state.appSettings.sidebarHoverReveal = enabled === true
      }),

    setAutoSettleAfterDays: (days) =>
      set((state) => {
        state.appSettings.autoSettleAfterDays = normalizeAutoSettleAfterDays(days)
      }),

    setBrowserAutoFloatAgentPreview: (enabled) =>
      set((state) => {
        state.appSettings.browserAutoFloatAgentPreview = enabled === true
      }),

    setPaneDock: (kind, dock) =>
      set((state) => {
        if (state.appSettings.paneDocks[kind] === dock) return
        state.appSettings.paneDocks = { ...state.appSettings.paneDocks, [kind]: dock }
      }),

    addLayoutTemplate: (template) =>
      set((state) => {
        const [kept] = normalizeLayoutTemplates([template])
        if (!kept || state.appSettings.layoutTemplates.some((saved) => saved.id === kept.id)) return
        state.appSettings.layoutTemplates = normalizeLayoutTemplates([...state.appSettings.layoutTemplates, kept])
      }),

    renameLayoutTemplate: (id, name) =>
      set((state) => {
        const kept = normalizeLayoutTemplateName(name)
        const template = state.appSettings.layoutTemplates.find((saved) => saved.id === id)
        if (!kept || !template || template.name === kept) return
        template.name = kept
      }),

    deleteLayoutTemplate: (id) =>
      set((state) => {
        state.appSettings.layoutTemplates = state.appSettings.layoutTemplates.filter((saved) => saved.id !== id)
        // New chat was going to start on it: it starts on the conversation alone instead.
        if (state.appSettings.lastLayoutTemplateId === id)
          state.appSettings.lastLayoutTemplateId = CONVERSATION_ONLY_LAYOUT_TEMPLATE_ID
      }),

    setLastLayoutTemplate: (id) =>
      set((state) => {
        state.appSettings.lastLayoutTemplateId = normalizeLastLayoutTemplateId(id)
      }),

    setTerminalKeepRecentAlive: (count) =>
      set((state) => {
        state.appSettings.terminalKeepRecentAlive = normalizeTerminalKeepRecentAlive(count)
      }),

    rememberProjectFolder: (folderPath) =>
      set((state) => {
        state.appSettings.recentWorkspaceFolders = normalizeRecentWorkspaceFolders(
          [folderPath],
          state.appSettings.recentWorkspaceFolders,
        )
      }),

    setFollowUpBehavior: (behavior) =>
      set((state) => {
        state.appSettings.followUpBehavior = normalizeFollowUpBehavior(behavior)
      }),

    setNewChatContainer: (place) =>
      set((state) => {
        state.appSettings.newChatContainer = normalizeNewChatContainer(place)
      }),

    setKeepRunningInBackground: (enabled) =>
      set((state) => {
        state.appSettings.keepRunningInBackground = enabled === true
      }),

    setAppearanceTheme: (theme) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          theme,
        })
      }),

    setAppearanceSystemTheme: (side, theme) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          [side === 'light' ? 'systemLightTheme' : 'systemDarkTheme']: theme,
        })
      }),

    setAppearanceWindowMaterial: (material) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          windowMaterial: material,
        })
      }),

    setAppearanceChatContrast: (contrast) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          chatContrast: contrast,
        })
      }),

    setAppearanceChatWidth: (width) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          chatWidth: width,
        })
      }),

    setAppearanceClockFormat: (format) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          clockFormat: format,
        })
      }),

    setAppearanceReplyStreaming: (mode) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          replyStreaming: mode,
        })
      }),

    setAppearanceAgentCharacters: (enabled) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          agentCharacters: enabled,
        })
      }),

    setAppearanceDog: (enabled) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          dog: enabled,
        })
      }),

    setAppearanceUsageLimits: (enabled) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          usageLimits: enabled,
        })
      }),

    setAppearanceChatPills: (shown) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          chatPills: shown,
        })
      }),

    setAppearanceComposerTrayMinimised: (minimised) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          composerTrayMinimised: minimised,
        })
      }),

    setAppearanceQuietProjectIcons: (enabled) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          quietProjectIcons: enabled,
        })
      }),

    setAppearanceInterfaceFont: (family) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          interfaceFont: family,
        })
      }),

    setAppearanceCodeFont: (family) =>
      set((state) => {
        state.appSettings.appearance = normalizeAppearanceSettings({
          ...state.appSettings.appearance,
          codeFont: family,
        })
      }),
  }
}
