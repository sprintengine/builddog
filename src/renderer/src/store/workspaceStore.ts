import { create, type Mutate, type StoreApi, type UseBoundStore } from 'zustand'
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware'
import { immer } from 'zustand/middleware/immer'
import {
  chatViewOfWorkspace,
  layerIdOfChatView,
  ownEnvironmentIdOf,
  selectActiveWorkspaceId,
  windowChatView,
  windowLeftEmpty,
} from './windowChatViews'
import { renamePendingAgentReveals, requestAgentReveal } from '../utils/pendingAgentReveals'
import type { Workspace, WorkspaceId, WorkspaceWindowState, AppSettings } from '../../../shared/workspace'
import { noteLaunchedAgentArrived } from '../utils/launchedAgentProjection'
import {
  createSettingsSlice,
  isChatListView,
  isSidebarShows,
  normalizeAppSettings,
  type SettingsSlice,
} from './slices/settingsSlice'
import { clampSidebarWidth } from '../components/workspace/sidebarWidth'
import { normalizeChatRowLayout } from '../components/workspace/sidebar/chatRowLayout'
import { createWorkspacePaneSlice, type WorkspacePaneSliceActions } from './slices/workspacePaneSlice'
import { createFocusedAgentSlice, type FocusedAgentSlice } from './slices/focusedAgentSlice'
import { createWorkspacesSlice, type WorkspacesSlice } from './slices/workspacesSlice'
import { createLayoutSlice, type LayoutSlice } from './slices/layoutSlice'
import { saveToolChanges } from './saveToolChanges'
import { createAgentsSlice, type AgentsSlice, defaultAgent } from './slices/agentsSlice'
import { createWorktreesSlice, type WorktreesSlice } from './slices/worktreesSlice'
import { createCliAvailabilitySlice, type CliAvailabilitySlice } from './slices/cliAvailabilitySlice'
import { createPluginsSlice, type PluginsSlice } from './slices/pluginsSlice'
import { createCliVersionAdvisorySlice, type CliVersionAdvisorySlice } from './slices/cliVersionAdvisorySlice'
import { nameGenericWorkspaceAgents } from './slices/normalizers'
import { keepLaterWorkspaceClocks } from '../utils/workspaceRecency'
import { isSettledWorkspace } from '../utils/workspaceSettle'
import { isSnoozeUnexpired } from '../utils/workspaceSnooze'
import { noteWorkspaceSettledElsewhere, noteWorkspaceSnoozedElsewhere } from '../utils/settledElsewhere'
import { isPlaceholderAgentName } from '../utils/agentNames'
import { applyAgentPatch, applyWorkspaceFieldsPatch } from '../../../shared/workspace-sync'
import {
  configureWorkspaceSyncClient,
  getCurrentWorkspaceWindowIdForSlice,
  workspaceSyncClient,
  type AgentTerminalLaunchStateApply,
  type AgentTerminalSessionApply,
  type WorkspaceActiveChangedApply,
  type WorkspaceClosedApply,
  type WorkspaceCreatedApply,
  type WorkspaceMovedApply,
  type WorkspacePlacementApply,
} from './workspaceSyncClient'
import {
  APP_SETTINGS_STORAGE_KEY,
  WORKSPACE_STORAGE_KEY,
  WORKSPACE_STORE_VERSION,
  type HydrationDiagnostic,
  type HydrationStorageSource,
} from './slices/persistenceSlice'
import { launchSettingsApiFromWindow, launchSettingsClient } from './launchSettingsClient'
import { moveLayoutTemplatesToMain, setAsideLayoutTemplates } from './layoutTemplateMove'
import { showToast } from './toastStore'
import { onWindowVisibilityChange } from '../utils/windowActivity'
import {
  launchSettingsFieldsEqual,
  launchSettingsFromAppSettings,
  withLaunchSettings,
  withoutLaunchSettings,
} from './launchSettingsReadModel'
import { windowModuleSwitches, type ModuleSwitchStore } from '../studio/moduleSwitches'
import { windowHasStudio } from '../studio/extensions'
import { configureTerminals, listTerminals } from '../studio/terminals'
import { watchWindowStudio, windowStudioState } from '../studio/windowStudioClient'
import { workspaceSyncApi, workspaceSyncReachable } from '../studio/workspaceSync'
import { copy as appCopy } from '../../../shared/copy'
import { forgetRemovedMachine, reconcileRemovedEnvironments } from '../studio/environmentOwnedData'

/** Everything the store holds; each slice declares and documents its own part. */
export interface WorkspaceStore
  extends
    SettingsSlice,
    LayoutSlice,
    AgentsSlice,
    WorktreesSlice,
    PluginsSlice,
    CliAvailabilitySlice,
    CliVersionAdvisorySlice,
    WorkspacePaneSliceActions,
    FocusedAgentSlice,
    WorkspacesSlice {}

// Module-level hydration context: getItem populates it during async hydrate;
// onRehydrateStorage reads it once after the store finishes hydrating and emits
// a single structured diagnostic log entry so persistence failures and recoveries
// are observable instead of silent.
type HydrationContext = {
  storageSource: HydrationStorageSource
  parseError?: string
  recoveryError?: string
}

const hydrationContext: HydrationContext = {
  storageSource: 'fresh',
}

// The data folder's backup of this window's settings
// (`src/main/workspace-backup.ts`): the copy recovery restores them from when
// this window's own storage is lost. Only the settings: the workspace list is
// the server's, which every window mirrors from it.
//
// The backup is refreshed when the settings change, coalesced so that a burst
// of changes costs one call.
const BACKUP_WRITE_DEBOUNCE_MS = 1000
let backupWriteTimer: ReturnType<typeof setTimeout> | null = null

// A pane pop-out window (`?aux=pane`) writes neither the settings key nor the
// backup. It mounts the pane's own tab bodies, so any setter they reach runs
// in it, and its store holds the settings as they were when it opened: a
// write from it would put that snapshot back over everything the workspace
// window has changed since (the hazard auxWindows/auxSettingsWrite.ts exists
// for). Its workspace list moves on every registry broadcast and every pane
// state its owner pushes, and each of those would otherwise ask for a backup
// carrying the same stale settings. The settings its bodies do change go to
// the owner, which writes them (panePopOutRedirect.ts).
const PERSISTS_NOTHING = readAuxWindowKind() === 'pane'

function readAuxWindowKind(): string | null {
  if (typeof window === 'undefined') return null
  try {
    return new URL(window.location.href).searchParams.get('aux')
  } catch {
    return null
  }
}

function scheduleBackupWrite(): void {
  if (typeof window === 'undefined' || PERSISTS_NOTHING) return
  if (!workspaceSyncReachable('workspaceBackupWrite')) return
  const api = workspaceSyncApi

  if (backupWriteTimer) clearTimeout(backupWriteTimer)
  backupWriteTimer = setTimeout(() => {
    backupWriteTimer = null
    const state = useWorkspaceStore.getState()
    void api
      .workspaceBackupWrite({
        version: WORKSPACE_STORE_VERSION,
        writtenAt: new Date().toISOString(),
        data: { settings: serializeSettingsEnvelope(partializeWorkspaceStoreState(state), WORKSPACE_STORE_VERSION) },
      })
      .catch((error: unknown) => {
        console.warn('[workspaceStore] backup write failed', {
          message: error instanceof Error ? error.message : 'unknown',
        })
      })
  }, BACKUP_WRITE_DEBOUNCE_MS)
}

// The custom storage adapter is the only place the app-settings key is read or
// written. `builddog-app-settings` is written when a settings field
// changes, and then only on a coalesced timer (see setItem). Main owns the
// workspace registry, so this window never reads or writes it here.
// Partialize hands setItem the settings fields by reference, so a store write
// that leaves them alone (a tab click, a terminal clock, a focus change) costs
// a handful of reference comparisons and serializes nothing.

type SettingsEnvelopeState = Record<(typeof SETTINGS_ENVELOPE_FIELDS)[number], unknown>

let lastWrittenSettingsSerialized: string | null = null

/**
 * The hydrated `appSettings`: the persisted envelope normalized with its
 * launch fields ignored, and the launch fields taken from this window's own
 * read model.
 */
function mergePersistedAppSettings(
  persisted: Partial<AppSettings> | undefined,
  current: AppSettings,
  workspaces: Workspace[],
): AppSettings {
  const normalized = normalizeAppSettings(persisted ? withoutLaunchSettings(persisted) : undefined, workspaces)
  return withLaunchSettings(normalized, launchSettingsFromAppSettings(current), workspaces)
}

/**
 * The state with a stored settings envelope laid over it, whether it was read
 * from this window's storage or from the backup. The registry fields that an
 * older envelope still holds are main's, and `workspacePaneWidth` is the width
 * of a pane column that is gone: only the settings fields are taken.
 */
function mergeStoredSettings(stored: unknown, current: WorkspaceStore): WorkspaceStore {
  const settings = (stored ?? {}) as Partial<SettingsEnvelopeState>
  const kept = Object.fromEntries(
    SETTINGS_ENVELOPE_FIELDS.filter((key) => settings[key] !== undefined).map((key) => [key, settings[key]]),
  )
  return {
    ...current,
    ...kept,
    sidebarCollapsed:
      typeof settings.sidebarCollapsed === 'boolean' ? settings.sidebarCollapsed : current.sidebarCollapsed,
    // A value this build does not know (an older or newer name for a rail
    // shape) falls back to the default rather than leaving the rail in a shape
    // nothing renders.
    chatListView: isChatListView(settings.chatListView) ? settings.chatListView : current.chatListView,
    sidebarShows: isSidebarShows(settings.sidebarShows) ? settings.sidebarShows : current.sidebarShows,
    // A stored layout is repaired rather than dropped, so one piece a later
    // build added does not cost the person the rest of their rows.
    chatRowLayout: normalizeChatRowLayout(settings.chatRowLayout) ?? current.chatRowLayout,
    sidebarWidth:
      typeof settings.sidebarWidth === 'number' ? clampSidebarWidth(settings.sidebarWidth) : current.sidebarWidth,
    appSettings: mergePersistedAppSettings(
      settings.appSettings as Partial<AppSettings> | undefined,
      current.appSettings,
      current.workspaces,
    ),
  }
}

function preserveAgentTerminalMetadata(
  incomingWorkspace: Workspace,
  currentWorkspace: Workspace | undefined,
): Workspace {
  if (!currentWorkspace) return incomingWorkspace
  let changed = false
  const nextAgents = { ...incomingWorkspace.agents }
  for (const [agentId, currentAgent] of Object.entries(currentWorkspace.agents)) {
    const incomingAgent = nextAgents[agentId]
    // A session event could seed main with only an id before the window sent
    // its agent config. Keep a recoverable name until it is written back.
    if (
      incomingAgent &&
      isPlaceholderAgentName(incomingAgent.name, agentId) &&
      !isPlaceholderAgentName(currentAgent.name, agentId)
    ) {
      nextAgents[agentId] = { ...incomingAgent, name: currentAgent.name }
      changed = true
    }
    if (
      !currentAgent.cliStartRequested &&
      !currentAgent.cliHasLaunched &&
      !currentAgent.cliSessionId &&
      !currentAgent.cliResumeAvailable &&
      !currentAgent.cliOnboardingPromptSent
    )
      continue
    nextAgents[agentId] = {
      ...(nextAgents[agentId] ?? currentAgent),
      cliSessionId: currentAgent.cliSessionId,
      cliStartRequested: currentAgent.cliStartRequested,
      cliHasLaunched: currentAgent.cliHasLaunched,
      cliOnboardingPromptSent: currentAgent.cliOnboardingPromptSent,
      cliResumeAvailable: currentAgent.cliResumeAvailable,
      cliUsesStableSessionId: currentAgent.cliUsesStableSessionId,
      cli: currentAgent.cli ?? incomingAgent?.cli,
    }
    changed = true
  }
  return changed ? { ...incomingWorkspace, agents: nextAgents } : incomingWorkspace
}

/**
 * Every field the settings envelope carries, and therefore the ONLY keys a
 * settings blob read back off disk may put into the store.
 *
 * Exported because an aux window merges that blob before writing its own field
 * (`auxWindows/auxSettingsWrite.ts`), and "the key holds settings and nothing
 * else" is an assumption about a file on disk rather than a fact about this
 * process. Named here so the allowlist and the writer cannot drift apart.
 */
export const SETTINGS_ENVELOPE_FIELDS = [
  'appSettings',
  'sidebarCollapsed',
  'chatListView',
  'sidebarShows',
  'chatRowLayout',
  'sidebarWidth',
  'openFilesInExternalWindow',
  'diffOpensInWindow',
  'diffView',
  'checkCliVersions',
  'checkCliVersionsChosen',
] as const

function extractSettingsFields(state: SettingsEnvelopeState): SettingsEnvelopeState {
  const fields: Record<string, unknown> = {}
  for (const key of SETTINGS_ENVELOPE_FIELDS) fields[key] = state[key]
  // Never the launch fields: main owns them (launchSettingsReadModel.ts), so
  // they are not written, and ignored in an envelope that an older build wrote.
  if (fields.appSettings && typeof fields.appSettings === 'object') {
    fields.appSettings = withoutLaunchSettings(fields.appSettings as Record<string, unknown>)
  }
  return fields as SettingsEnvelopeState
}

/**
 * What the persist middleware hands `setItem` on every store write: the
 * settings fields, by reference.
 *
 * Nothing here is copied or normalized. The write path decides from reference
 * equality whether anything it owns changed, and only then pays for
 * serialization. The registry is not in it: main persists the registry.
 */
function partializeWorkspaceStoreState(s: WorkspaceStore): SettingsEnvelopeState {
  return {
    appSettings: s.appSettings,
    sidebarCollapsed: s.sidebarCollapsed,
    chatListView: s.chatListView,
    sidebarShows: s.sidebarShows,
    chatRowLayout: s.chatRowLayout,
    sidebarWidth: s.sidebarWidth,
    openFilesInExternalWindow: s.openFilesInExternalWindow,
    diffOpensInWindow: s.diffOpensInWindow,
    diffView: s.diffView,
    checkCliVersions: s.checkCliVersions,
    checkCliVersionsChosen: s.checkCliVersionsChosen,
  }
}

function settingsFieldsUnchanged(previous: SettingsEnvelopeState, next: SettingsEnvelopeState): boolean {
  for (const key of SETTINGS_ENVELOPE_FIELDS) {
    if (previous[key] !== next[key]) return false
  }
  return true
}

/** The settings key's on-disk envelope, launch fields stripped (see extractSettingsFields). */
function serializeSettingsEnvelope(state: SettingsEnvelopeState, version: number): string {
  return JSON.stringify({ state: extractSettingsFields(state), version })
}

export const __workspaceStorePartializeForTests = partializeWorkspaceStoreState

function readSettingsKey(): { raw: string | null; envelope: { state: SettingsEnvelopeState; version: number } | null } {
  if (typeof window === 'undefined') return { raw: null, envelope: null }
  let raw: string | null = null
  try {
    raw = window.localStorage.getItem(APP_SETTINGS_STORAGE_KEY)
  } catch {
    return { raw: null, envelope: null }
  }
  if (!raw) return { raw, envelope: null }
  try {
    const parsed = JSON.parse(raw) as { state?: SettingsEnvelopeState; version?: number }
    if (!parsed?.state) return { raw, envelope: null }
    return { raw, envelope: { state: parsed.state, version: parsed.version ?? 0 } }
  } catch {
    return { raw, envelope: null }
  }
}

/**
 * The settings envelope a backup carries: `{ settings }` as a window writes
 * it. Null when it carries none.
 */
function backupSettingsOf(data: unknown): string | null {
  if (!data || typeof data !== 'object' || !('settings' in data)) return null
  const settings = (data as { settings?: unknown }).settings
  if (typeof settings === 'string') return settings
  if (settings === undefined || settings === null) return null
  try {
    return JSON.stringify(settings)
  } catch {
    return null
  }
}

function parseSettingsEnvelopeState(raw: string | null): SettingsEnvelopeState | null {
  if (!raw) return null
  try {
    const parsed = JSON.parse(raw) as { state?: SettingsEnvelopeState }
    return parsed?.state ?? null
  } catch {
    return null
  }
}

// A settings change reaches localStorage at most this long after it lands in
// the store. Long enough to fold a drag of the sidebar edge, or the handful of
// writes one click can make, into a single write; short enough that nothing a
// person could notice is lost if the process dies without a pagehide.
const SETTINGS_WRITE_COALESCE_MS = 250
let settingsWriteTimer: ReturnType<typeof setTimeout> | null = null
let pendingSettingsWrite: { state: SettingsEnvelopeState; version: number } | null = null
// The last slice setItem saw, for the reference comparison. Null until the
// first write after hydration, which is therefore always examined in full.
let lastPersistedSlice: SettingsEnvelopeState | null = null
// Set while `adoptStoredSettings` applies settings another window saved: they
// are already on disk, so the write the store would make of them is skipped.
let adoptingStoredSettings = false
// Set while the settings are being read back from the backup. Until they are,
// this window holds defaults, and saving those would put them where the
// person's settings belong: here, and a moment later in the backup itself.
let readingBackup = false

/**
 * Write the pending settings change now, if there is one. Runs on the coalesce
 * timer and when the window is hidden or unloads, so a change made just before
 * quitting or reloading still reaches disk. Exported for tests.
 */
export function flushWorkspaceSettingsWrite(): void {
  if (settingsWriteTimer !== null) {
    clearTimeout(settingsWriteTimer)
    settingsWriteTimer = null
  }
  // It stays pending, and is written once the backup has been read.
  if (readingBackup) return
  const pending = pendingSettingsWrite
  pendingSettingsWrite = null
  if (!pending || typeof window === 'undefined') return
  // Content dedup on top of the reference check: a setter that rebuilds
  // `appSettings` with the same values changes the reference, not the data.
  const settingsSerialized = JSON.stringify(extractSettingsFields(pending.state))
  if (settingsSerialized === lastWrittenSettingsSerialized) return
  try {
    window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, serializeSettingsEnvelope(pending.state, pending.version))
  } catch (error) {
    console.warn('[workspaceStore] localStorage settings write failed', {
      message: error instanceof Error ? error.message : 'unknown',
    })
  }
  lastWrittenSettingsSerialized = settingsSerialized
  // Kept in the data folder too, for a window whose storage is lost.
  scheduleBackupWrite()
}

function installSettingsFlushOnExit(): void {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return
  window.addEventListener('pagehide', flushWorkspaceSettingsWrite)
  window.addEventListener('beforeunload', flushWorkspaceSettingsWrite)
  // On hide, through the window's own visibility rather than
  // `document.visibilityState`, which stays 'visible' for a minimized macOS
  // window. A hidden window's timers are throttled, so a write left on the
  // 250 ms timer could otherwise sit there for as long as it stays hidden.
  onWindowVisibilityChange((visible) => {
    if (!visible) flushWorkspaceSettingsWrite()
  })
}
installSettingsFlushOnExit()

const workspaceStateStorage: PersistStorage<SettingsEnvelopeState> = {
  getItem: (_name: string): StorageValue<SettingsEnvelopeState> | null => {
    if (typeof window === 'undefined') {
      hydrationContext.storageSource = 'fresh'
      return null
    }

    const settings = readSettingsKey()
    const settingsState = settings.envelope?.state ?? null
    // If it is absent we treat this as a true cold-start. Zustand will create
    // the store from defaults; partialize will not write until a real
    // mutation happens. A later recovery may upgrade 'fresh' to 'backup'
    // before the canonical diagnostic emits.
    if (!settingsState) {
      hydrationContext.storageSource = 'fresh'
      return null
    }
    hydrationContext.storageSource = 'localStorage'
    // Saved layout templates are main's now; ones that this window still kept move there.
    if (settings.raw) {
      const kept = setAsideLayoutTemplates(settings.raw, window.localStorage)
      if (kept !== settings.raw) {
        try {
          window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, kept)
        } catch {
          // They are set aside; the envelope is written again with the next change.
        }
      }
    }

    const version = settings.envelope?.version ?? 0
    // Seed the settings dedup baseline so the first post-hydrate setItem can
    // decide whether to re-serialize that key.
    lastWrittenSettingsSerialized = JSON.stringify(extractSettingsFields(settingsState))
    return { state: settingsState, version }
  },

  // The persist middleware calls this after EVERY store write, including the
  // many that change nothing it persists: a tab click is about three writes.
  // So the fast path is reference comparison and nothing else, and the one
  // write that does change a setting is coalesced onto a short timer, flushed
  // early when the window goes away (`flushWorkspaceSettingsWrite`).
  //
  // Main owns the workspace registry, so this window writes only settings.
  setItem: (_name: string, value: StorageValue<SettingsEnvelopeState>): void => {
    if (typeof window === 'undefined') return
    if (PERSISTS_NOTHING) return
    const next = value.state
    const previous = lastPersistedSlice
    lastPersistedSlice = next
    if (adoptingStoredSettings) {
      // What is on disk now is what was just adopted. A write this window had
      // waiting carries its older copy, and would put it back over the newer.
      if (settingsWriteTimer !== null) clearTimeout(settingsWriteTimer)
      settingsWriteTimer = null
      pendingSettingsWrite = null
      lastWrittenSettingsSerialized = JSON.stringify(extractSettingsFields(next))
      return
    }

    if (previous && settingsFieldsUnchanged(previous, next)) return
    pendingSettingsWrite = { state: next, version: value.version ?? WORKSPACE_STORE_VERSION }
    if (settingsWriteTimer === null) {
      settingsWriteTimer = setTimeout(flushWorkspaceSettingsWrite, SETTINGS_WRITE_COALESCE_MS)
    }
  },

  removeItem: (_name: string): void => {
    if (typeof window === 'undefined') return
    try {
      window.localStorage.removeItem(WORKSPACE_STORAGE_KEY)
      window.localStorage.removeItem(APP_SETTINGS_STORAGE_KEY)
    } catch {
      // Removal is best-effort.
    }
    lastWrittenSettingsSerialized = null
    lastPersistedSlice = null
    pendingSettingsWrite = null
  },
}

// Run after the synchronous hydrate completes. When this window's settings
// key is missing or does not read (its storage was cleared or damaged), the
// settings come back from the backup in the data folder. A setting that this
// window changed while the backup was being read keeps its new value; the app
// itself changes some on every start, such as the modules it turns on, so a
// change is no reason to leave the rest behind. The workspace list is never
// taken from the backup: it is the server's, and this window mirrors it from
// the server. Either way exactly one `[workspaceStore] hydration` log entry
// fires per cold load, with the final storageSource (`localStorage`,
// `backup`, or `fresh`) and any parse or recovery error.
async function attemptBackupRecovery(): Promise<void> {
  if (typeof window === 'undefined') {
    emitHydrationDiagnostic()
    return
  }

  // Re-read from the current localStorage. The recovery function is
  // module-load-once in production, but tests rebind the storage mock between
  // cases and call it again; trusting the previous hydration context would
  // carry stale values into the new scenario.
  hydrationContext.storageSource = readSettingsKey().envelope ? 'localStorage' : 'fresh'
  hydrationContext.recoveryError = undefined

  if (readSettingsKey().envelope || !workspaceSyncReachable('workspaceBackupRead')) {
    emitHydrationDiagnostic()
    return
  }

  const before = partializeWorkspaceStoreState(useWorkspaceStore.getState())
  readingBackup = true
  try {
    const result = await workspaceSyncApi.workspaceBackupRead()
    if (!result.ok) {
      if (result.reason !== 'missing') {
        hydrationContext.recoveryError = `${result.reason}${result.message ? `:${result.message}` : ''}`
      }
      emitHydrationDiagnostic()
      return
    }
    const settings = backupSettingsOf(result.payload.data)
    const recovered = parseSettingsEnvelopeState(settings)
    // Settings that another window saved while the backup was being read are newer.
    if (!settings || !recovered || readSettingsKey().envelope) {
      emitHydrationDiagnostic()
      return
    }

    try {
      // Saved layout templates in the backup are main's now: they are set aside to move there.
      window.localStorage.setItem(APP_SETTINGS_STORAGE_KEY, setAsideLayoutTemplates(settings, window.localStorage))
    } catch {
      // Best-effort write-back; the in-memory recovery still proceeds.
    }
    hydrationContext.storageSource = 'backup'
    useWorkspaceStore.setState((current) =>
      keepSettingsChangedSince(before, current, mergeStoredSettings(recovered, current)),
    )
    // The dedup baseline is what is stored now, so the next settings write is compared with it.
    lastWrittenSettingsSerialized = null
  } catch (error) {
    hydrationContext.recoveryError = error instanceof Error ? error.message : 'unknown_recovery_error'
  } finally {
    readingBackup = false
    if (pendingSettingsWrite && settingsWriteTimer === null) {
      settingsWriteTimer = setTimeout(flushWorkspaceSettingsWrite, SETTINGS_WRITE_COALESCE_MS)
    }
  }

  emitHydrationDiagnostic()
}

/** `recovered`, with each setting that differs between `before` and `current` as `current` has it. */
function keepSettingsChangedSince(
  before: SettingsEnvelopeState,
  current: WorkspaceStore,
  recovered: WorkspaceStore,
): WorkspaceStore {
  const now = partializeWorkspaceStoreState(current)
  const kept = Object.fromEntries(
    SETTINGS_ENVELOPE_FIELDS.map((key) => [key, withChanges(before[key], now[key], recovered[key])]),
  )
  return { ...recovered, ...kept }
}

/**
 * `recovered` with what changed from `before` to `now` laid over it. Records
 * are compared entry by entry, so that one module turned on, say, does not
 * take the other modules' recovered settings with it.
 */
function withChanges(before: unknown, now: unknown, recovered: unknown): unknown {
  if (Object.is(before, now)) return recovered
  if (!isPlainRecord(before) || !isPlainRecord(now) || !isPlainRecord(recovered)) {
    return JSON.stringify(before) === JSON.stringify(now) ? recovered : now
  }
  const result = { ...recovered }
  for (const key of new Set([...Object.keys(before), ...Object.keys(now)])) {
    if (key in now) result[key] = withChanges(before[key], now[key], recovered[key])
    else delete result[key]
  }
  return result
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function emitHydrationDiagnostic(): void {
  const hydratedWorkspaceCount = useWorkspaceStore.getState().workspaces.length
  const activeWorkspaceId = selectActiveWorkspaceId(useWorkspaceStore.getState())
  const diagnostic: HydrationDiagnostic = {
    hydratedWorkspaceCount,
    activeWorkspaceId,
    storageSource: hydrationContext.storageSource,
    ...(hydrationContext.parseError ? { parseError: hydrationContext.parseError } : {}),
    ...(hydrationContext.recoveryError ? { recoveryError: hydrationContext.recoveryError } : {}),
  }
  console.info('[workspaceStore] hydration', diagnostic)
}

// Spelled out rather than inferred: the inferred type runs through immer's draft
// types, which immer 11 no longer exports, and this project emits declarations
// (`composite`), so an inferred type it cannot name fails the typecheck.
type WorkspaceStoreHook = UseBoundStore<
  Mutate<StoreApi<WorkspaceStore>, [['zustand/persist', unknown], ['zustand/immer', never]]>
>

export const useWorkspaceStore: WorkspaceStoreHook = create<WorkspaceStore>()(
  persist(
    immer((set, get) => ({
      ...createSettingsSlice(set),
      ...createLayoutSlice(set),
      ...createAgentsSlice(set),
      ...createWorktreesSlice(set),
      ...createPluginsSlice(set),
      ...createCliAvailabilitySlice(set),
      ...createCliVersionAdvisorySlice(set),
      ...createWorkspacePaneSlice(set),
      ...createFocusedAgentSlice(set),
      ...createWorkspacesSlice(set, get),
    })),
    {
      name: WORKSPACE_STORAGE_KEY,
      version: WORKSPACE_STORE_VERSION,
      // The middleware's option type is widened to `unknown` by the explicit
      // hook type above; partialize and this storage agree on the slice.
      storage: workspaceStateStorage as PersistStorage<unknown>,
      // Nothing converts stored settings: they are read as they are, through
      // the normalizers that every hydration runs. The middleware still needs
      // a migrate function, because without one it drops a stored state whose
      // version is not the current one.
      migrate: (persisted) => persisted,
      merge: (persisted, current) => mergeStoredSettings(persisted, current),
      partialize: partializeWorkspaceStoreState,
      // Hydration diagnostic emission moved to attemptBackupRecovery so the
      // single canonical entry reflects the final storageSource and any
      // recovery error. onRehydrateStorage only records sync-rehydrate parse
      // errors that arose before recovery; the diagnostic is emitted exactly
      // once when recovery completes (or is a no-op for non-dangerous states).
      onRehydrateStorage: () => (_state, error) => {
        if (error) {
          hydrationContext.parseError =
            hydrationContext.parseError ?? (error instanceof Error ? error.message : 'rehydrate_failed')
        }
      },
    },
  ),
)

function scheduleInitialPluginCatalogRefresh(): void {
  if (typeof window === 'undefined') return
  if (!windowHasStudio()) return
  queueMicrotask(() => {
    const store = useWorkspaceStore.getState()
    void store.refreshPluginCatalog()
    // Detect which agent CLI binaries are actually installed so deployment
    // pickers/defaults can hide and avoid defaulting to uninstalled agents.
    // After main's launch settings are in, so the probe runs each CLI's real
    // command and WSL switch rather than the defaults.
    void launchSettingsClient.ready.then(() => {
      const current = useWorkspaceStore.getState()
      return current.refreshCliAvailability({
        cliRuntimes: current.appSettings.cliRuntimes,
      })
    })
  })
}

scheduleInitialPluginCatalogRefresh()

// The person's module switches, as the window's Studio holds them: read at
// every open of the window's connection and every change of what is
// installed, and the Studio's choice taken for each module it lists
// (studio/moduleSwitches.ts). Settings switches a module through the same
// object, which waits for the Studio before the window's copy changes.
// Guarded for bundles with no Studio connection (node test harnesses).
export const studioModuleSwitchStore: ModuleSwitchStore = {
  overrides: () => useWorkspaceStore.getState().appSettings.modules ?? {},
  set: (moduleId, enabled) => useWorkspaceStore.getState().setModuleEnabled(moduleId, enabled),
}
windowModuleSwitches(studioModuleSwitchStore)

// Mirror the "Pause idle terminals after" setting (minutes → ms) and the
// "Number of recent terminals that are never paused" recency floor to the Studio's reaper (`terminal.configure`),
// so its next idle sweep uses the person's values. The window is the source of
// truth: they are sent on startup, on every change, and again whenever the
// window's connection opens (a restarted server starts from its defaults). A
// send that fails is sent again on the next. The Studio clamps both.
function syncTerminalPolicyToStudio(): void {
  if (typeof window === 'undefined') return
  const api = window.api as Parameters<typeof watchWindowStudio>[0] & { studioWindowTicket?: unknown }
  if (typeof api?.studioWindowTicket !== 'function') return
  let sent = ''
  const push = (force = false): void => {
    const { terminalIdleSuspendMinutes, terminalKeepRecentAlive } = useWorkspaceStore.getState().appSettings
    const policy = {
      idleSuspendMs: Math.round(terminalIdleSuspendMinutes * 60 * 1000),
      keepRecentAlive: terminalKeepRecentAlive,
    }
    const key = `${policy.idleSuspendMs}:${policy.keepRecentAlive}`
    if (key === sent && !force) return
    sent = key
    void configureTerminals(policy).catch(() => {
      if (sent === key) sent = ''
    })
  }
  push()
  useWorkspaceStore.subscribe(() => push())
  watchWindowStudio(api, () => {
    if (windowStudioState(api) === 'open') push(true)
  })
}
syncTerminalPolicyToStudio()

// Whether this window's own record of a chat's open tools stands against the
// registry's. The window that holds the chat has the live one, with what the
// registry never keeps (popped out, floating). An auxiliary window is given its
// tools by the window that opened it.
function keepsOwnTools(windows: readonly WorkspaceWindowState[], chat: string): boolean {
  if (readAuxWindowKind() !== null) return true
  const own = windows.find((windowState) => windowState.id === getCurrentWorkspaceWindowIdForSlice())
  return own?.chats.includes(chat) ?? false
}

// Adopt main's registry wholesale. This is the mirror's seed at start and its
// recovery after a sequence gap. Presentation state the renderer still owns
// (open editor files, the file-explorer and git panel view) is preserved
// per workspace: main strips those fields on write, so taking the snapshot
// verbatim would blank the panels of every workspace on every resync.
function adoptRegistrySnapshot(snapshot: import('../../../shared/workspace-sync').WorkspaceSyncSnapshot): void {
  // An empty registry never replaces a non-empty window. This is the same wipe
  // guard the localStorage path has carried since an empty snapshot overwrote a
  // real profile once, moved to the seam where the hazard now lives: on the
  // first boot the hydration offer and this seed race, and a corrupt registry
  // file reads as empty on purpose. Either way, blanking every open workspace
  // is never the right answer — main re-seeds from this window instead.
  if (snapshot.state.workspaces.length === 0 && useWorkspaceStore.getState().workspaces.length > 0) {
    console.warn('[workspaceStore] ignored an empty registry snapshot over a non-empty window', {
      localWorkspaceCount: useWorkspaceStore.getState().workspaces.length,
      snapshotSequence: snapshot.sequence,
    })
    resolveWorkspaceRegistryReady()
    return
  }
  useWorkspaceStore.setState((current) => {
    const currentById = new Map(current.workspaces.map((workspace) => [workspace.id, workspace] as const))
    const workspaces = snapshot.state.workspaces.map((incoming) => {
      const existing = currentById.get(incoming.id)
      if (!existing) return incoming
      return keepLaterWorkspaceClocks(existing, {
        ...incoming,
        // Live-only terminal metadata for agents this window owns.
        agents: preserveAgentTerminalMetadata(incoming, existing).agents,
      })
    })
    const currentViews = new Map(current.chatViews.map((view) => [view.key, view] as const))
    const chatViews = snapshot.state.chatViews.map((incoming) => {
      const existing = currentViews.get(incoming.key)
      if (!existing) return windowChatView(incoming)
      return windowChatView(
        {
          ...incoming,
          // The pane record is window-owned view state: a snapshot must not
          // blank it.
          paneState: keepsOwnTools(snapshot.state.workspaceWindows, incoming.key)
            ? (existing.paneState ?? incoming.paneState)
            : (incoming.paneState ?? existing.paneState),
          // A module's own cache in the state bag, which main keeps only
          // partly.
          moduleState: existing.moduleState ?? incoming.moduleState,
        },
        // Open files and the Files and Git panels' view are this
        // window's, by view: main never keeps them.
        existing,
      )
    })
    // This window shows its own window's active chat: the registry's
    // top-level one is the chat shown last in whichever window.
    const ownWindow = snapshot.state.workspaceWindows.find(
      (windowState) => windowState.id === getCurrentWorkspaceWindowIdForSlice(),
    )
    const activeChat = ownWindow?.activeChat ?? current.activeChat
    return {
      ...current,
      workspaces,
      chatViews,
      activeChat: activeChat && chatViews.some((view) => view.key === activeChat) ? activeChat : null,
      ownEnvironmentId: ownEnvironmentIdOf(snapshot.state.chatViews) ?? current.ownEnvironmentId,
      workspaceWindows: snapshot.state.workspaceWindows,
      primaryWorkspaceWindowId: snapshot.state.primaryWorkspaceWindowId,
      workspaceRegistryEmptyState: workspaces.length === 0 ? current.workspaceRegistryEmptyState : null,
    }
  })
  // A window may still remember a name that main lost. Persist that recovery
  // before consulting terminal metadata, which may carry an older launch name.
  const adopted = useWorkspaceStore.getState().workspaces
  for (const raw of snapshot.state.workspaces) {
    const workspace = adopted.find((candidate) => candidate.id === raw.id)
    for (const [id, agent] of Object.entries(workspace?.agents ?? {})) {
      if (isPlaceholderAgentName(raw.agents[id]?.name, id) && !isPlaceholderAgentName(agent.name, id)) {
        void workspaceSyncClient.dispatchUpdateWorkspaceAgent(raw.id, id, raw.agents[id] ? { name: agent.name } : agent)
      }
    }
  }
  if (
    adopted.some((workspace) =>
      Object.entries(workspace.agents).some(([id, agent]) => isPlaceholderAgentName(agent.name, id)),
    )
  ) {
    void repairRegistryAgentNames()
  }
  resolveWorkspaceRegistryReady()
}

async function repairRegistryAgentNames(): Promise<void> {
  // Read retained sessions too: a paused agent can still carry its original
  // name. Re-read the store after the await so a rename or removal wins.
  const sessions = (await listTerminals().catch(() => [])) ?? []
  const repairs: { workspaceId: string; agentId: string; name: string }[] = []
  useWorkspaceStore.setState((current) => {
    const workspaces = nameGenericWorkspaceAgents(current.workspaces, (workspaceId, agentId) => {
      const agent = current.workspaces.find((workspace) => workspace.id === workspaceId)?.agents[agentId]
      const matching = sessions.filter(
        (session) =>
          session.kind === 'agent' &&
          session.workspaceId === workspaceId &&
          session.agentId === agentId &&
          (!agent?.cliSessionId || agent.cliSessionId === session.sessionId),
      )
      for (const session of matching) {
        for (const name of [session.agentName, session.agentRecord?.name]) {
          if (!isPlaceholderAgentName(name, agentId)) return name
        }
      }
      return undefined
    })
    if (workspaces === current.workspaces) return current
    for (const workspace of workspaces) {
      const before = current.workspaces.find((candidate) => candidate.id === workspace.id)
      for (const [agentId, agent] of Object.entries(workspace.agents)) {
        if (agent.name !== before?.agents[agentId]?.name)
          repairs.push({ workspaceId: workspace.id, agentId, name: agent.name })
      }
    }
    return { ...current, workspaces }
  })
  for (const repair of repairs) {
    void workspaceSyncClient.dispatchUpdateWorkspaceAgent(repair.workspaceId, repair.agentId, { name: repair.name })
  }
}

// Module workspace launchers must see main's saved rows before deduplicating.
// A failed initial read deliberately leaves automatic creation pending.
let resolveWorkspaceRegistryReady: () => void = () => undefined
export const workspaceRegistryReady = new Promise<void>((resolve) => {
  resolveWorkspaceRegistryReady = resolve
  if (typeof window === 'undefined' || !workspaceSyncReachable('workspaceSyncGetSnapshot')) resolve()
})

// Wire the main-mediated workspace sync bus. The client asks main for every
// registry mutation and applies the accepted/broadcast events to this window's
// mirror. Main is the authority: an apply is not a local decision being
// recorded, it is main's decision being adopted.
function initWorkspaceSyncClient(): void {
  if (typeof window === 'undefined') return
  // Applying an imported (accepted or broadcast) event must not re-emit a
  // command: none of these handlers dispatches.
  const patchWorkspace = (workspaceId: WorkspaceId, patch: (workspace: Workspace) => Workspace): void => {
    useWorkspaceStore.setState((current) => ({
      ...current,
      workspaces: current.workspaces.map((workspace) => (workspace.id === workspaceId ? patch(workspace) : workspace)),
    }))
  }
  configureWorkspaceSyncClient({
    applyRegistrySnapshot: (snapshot) => {
      // A machine removed while this window was not open to hear it: its chats go first.
      void reconcileRemovedEnvironments(snapshot.state.removedEnvironments ?? [])
      adoptRegistrySnapshot(snapshot)
    },
    applyWorkspaceRenamed: (apply) =>
      patchWorkspace(apply.workspaceId, (workspace) => ({
        ...workspace,
        name: apply.name,
        ...(apply.titleLocked !== undefined ? { titleLocked: apply.titleLocked } : {}),
      })),
    applyWorkspaceLayoutUpdated: (apply) =>
      useWorkspaceStore.setState((current) => ({
        ...current,
        chatViews: current.chatViews.map((view) =>
          view.key === apply.chat
            ? {
                ...view,
                layoutModel: apply.layoutModel,
                ...(apply.paneState && !keepsOwnTools(current.workspaceWindows, apply.chat)
                  ? { paneState: apply.paneState }
                  : {}),
                layoutEditedAt: apply.editedAt,
              }
            : view,
        ),
      })),
    applyWorkspaceFieldsUpdated: (apply) => {
      let settled = false
      let snoozed = false
      patchWorkspace(apply.workspaceId, (workspace) => {
        // The shared patch contract: absent = no opinion, null = cleared, a
        // clock only advances (`applyWorkspaceFieldsPatch`).
        const next = { ...workspace } as Record<string, unknown>
        applyWorkspaceFieldsPatch(next, apply.patch)
        settled = !isSettledWorkspace(workspace) && isSettledWorkspace(next as Workspace)
        const now = Date.now()
        snoozed = !isSnoozeUnexpired(workspace, now) && isSnoozeUnexpired(next as Workspace, now)
        return next as Workspace
      })
      // Settled somewhere else: the sidebar ends its processes and moves
      // the person on, as a Settle made here does.
      if (settled) noteWorkspaceSettledElsewhere(apply.workspaceId)
      // Snoozed somewhere else (a paired desktop's row menu): the sidebar
      // pauses its processes, as a Snooze made here does.
      else if (snoozed) noteWorkspaceSnoozedElsewhere(apply.workspaceId)
    },
    applyWorkspaceAgentUpdated: (apply) =>
      patchWorkspace(apply.workspaceId, (workspace) => {
        if (apply.patch === null) {
          const { [apply.agentId]: _removed, ...agents } = workspace.agents
          return { ...workspace, agents }
        }
        // An agent that arrives on the bus while this window runs may be one
        // main just launched and registered; the session tick decides whether
        // it gets a tab. A snapshot never counts, so a reload reveals nothing.
        if (!workspace.agents[apply.agentId]) noteLaunchedAgentArrived(workspace.id, apply.agentId)
        const agent = { ...(workspace.agents[apply.agentId] ?? defaultAgent(apply.agentId)) }
        applyAgentPatch(agent, apply.patch)
        agent.configEditedAt = apply.configEditedAt
        return { ...workspace, agents: { ...workspace.agents, [apply.agentId]: agent } }
      }),
    applyWorkspaceRemoved: (apply) =>
      useWorkspaceStore.getState().applyWorkspaceRemovedEvent(apply.workspaceId, apply.droppedChats),
    applyChatViewsPlaced: (apply) => {
      // A detached window the place itself left with no chat closes, as one
      // whose last chat moved out does (`windowLeftEmpty`). One that held no
      // chat before it (a window Move to new window just made, whose entry the
      // registry has not answered with yet) was not emptied by it, and stays.
      const windowId = getCurrentWorkspaceWindowIdForSlice()
      const heldChats = !windowLeftEmpty(useWorkspaceStore.getState(), windowId)
      renamePendingAgentReveals(apply.becomes)
      useWorkspaceStore.getState().applyChatViewsPlacedEvent(apply)
      if (heldChats) closeWindowIfLeftEmpty(windowId)
    },
    applyChatViewsForgotten: (apply) => {
      // A machine removed: this window lets go of what it keeps of the chats of
      // the Studios whose last route went, as the shell named them (`environmentOwnedData.ts`).
      void forgetRemovedMachine(apply)
      useWorkspaceStore.getState().applyChatViewsForgottenEvent(apply)
    },
    // An open that took this detached window's last chat elsewhere closes it, as after a place.
    applyChatViewOpened: (apply) => {
      const windowId = getCurrentWorkspaceWindowIdForSlice()
      const heldChats = !windowLeftEmpty(useWorkspaceStore.getState(), windowId)
      useWorkspaceStore.getState().applyChatViewOpenedEvent(apply)
      if (heldChats) closeWindowIfLeftEmpty(windowId)
      // The agent asked for comes to the front in the window the chat opened in, whichever window asked.
      if (apply.isCurrentWindow && apply.revealAgent) {
        const state = useWorkspaceStore.getState()
        const view = state.chatViews.find((candidate) => candidate.key === apply.view.key)
        const layer = layerIdOfChatView(state, view)
        if (layer) requestAgentReveal(layer, apply.revealAgent.agentId, apply.revealAgent.name, apply.view.key)
      }
    },
    // A detached window whose last chat closed closes, as after a place.
    applyChatViewClosed: (apply) => {
      const windowId = getCurrentWorkspaceWindowIdForSlice()
      const heldChats = !windowLeftEmpty(useWorkspaceStore.getState(), windowId)
      useWorkspaceStore.getState().applyChatViewClosedEvent(apply)
      if (heldChats) closeWindowIfLeftEmpty(windowId)
    },
    applyActiveChanged: (apply: WorkspaceActiveChangedApply) =>
      useWorkspaceStore.getState().applyWorkspaceActiveChangedEvent(apply),
    applyWorkspaceMoved: (apply: WorkspaceMovedApply) => useWorkspaceStore.getState().applyWorkspaceMovedEvent(apply),
    applyWorkspaceClosed: (apply: WorkspaceClosedApply) =>
      useWorkspaceStore.getState().applyWorkspaceClosedEvent(apply),
    applyWorkspacePlacement: (apply: WorkspacePlacementApply) =>
      useWorkspaceStore.getState().applyWorkspacePlacementEvent(apply),
    applyWorkspaceCreated: (apply: WorkspaceCreatedApply) =>
      useWorkspaceStore.getState().applyWorkspaceCreatedEvent(apply),
    applyAgentTerminalSession: (apply: AgentTerminalSessionApply) =>
      useWorkspaceStore.getState().applyAgentTerminalSessionEvent(apply),
    applyAgentTerminalLaunchState: (apply: AgentTerminalLaunchStateApply) =>
      useWorkspaceStore.getState().applyAgentTerminalLaunchStateEvent(apply),
    // An unanswered create goes again as this window holds it now, with the
    // layout, pane tabs and module state its view has: the registry takes
    // them out into the view, as it did the first time.
    currentWorkspace: (workspaceId) => {
      const state = useWorkspaceStore.getState()
      const workspace = state.workspaces.find((candidate) => candidate.id === workspaceId)
      if (!workspace) return null
      const view = chatViewOfWorkspace(state, workspaceId)
      if (!view) return workspace
      return {
        ...workspace,
        layoutModel: view.layoutModel,
        ...(view.paneState ? { paneState: view.paneState } : {}),
        ...(view.moduleState ? { moduleState: view.moduleState } : {}),
      }
    },
    // A new chat Studio never took: said, with its first message, which went
    // nowhere else, so the words can be sent again.
    reportUnsavedWorkspace: (workspace, message) => {
      const firstMessage = Object.values(workspace.agents ?? {})
        .map((agent) => agent.chatStartupPrompt?.trim())
        .find(Boolean)
      showToast({
        tone: 'error',
        title: appCopy.store.workspaceStore.wasNotSaved(workspace.name),
        description: firstMessage ? appCopy.store.workspaceStore.firstMessage(message, firstMessage) : message,
        autoDismissMs: false,
      })
    },
  })
  // Subscribe immediately so no broadcast is missed.
  workspaceSyncClient.start()
}
initWorkspaceSyncClient()
if (readAuxWindowKind() === null) saveToolChanges(useWorkspaceStore)

// Main owns the agent-launch settings; this window's `appSettings` copy of them
// is a read model (launchSettingsClient.ts). Started after hydration so the
// migration offer, if this profile still has one, is already known.
function initLaunchSettingsClient(): void {
  void launchSettingsClient.start({
    api: launchSettingsApiFromWindow(),
    apply: (settings) =>
      useWorkspaceStore.setState((current) => {
        const appSettings = withLaunchSettings(current.appSettings, settings, current.workspaces)
        // An adoption that changes nothing leaves the store alone, so the
        // echo of this window's own write does not re-render every picker.
        if (launchSettingsFieldsEqual(appSettings, current.appSettings)) return current
        return { ...current, appSettings }
      }),
  })
}
initLaunchSettingsClient()

// Saved layout templates that this window kept before they were main's move
// there once main's settings are in (layoutTemplateMove.ts).
if (typeof window !== 'undefined' && window.localStorage) {
  const storage = window.localStorage
  void launchSettingsClient.ready.then(() =>
    moveLayoutTemplatesToMain({
      storage,
      held: () => useWorkspaceStore.getState().appSettings.layoutTemplates,
      update: launchSettingsClient.update,
    }),
  )
}

/**
 * Resolves once main's launch settings are in this window's store (or main
 * could not be asked). The workspace window renders after it, bounded, so no
 * picker shows a CLI or preset the person never chose.
 */
export const launchSettingsReady: Promise<void> = launchSettingsClient.ready

// Re-export so consumers (tests, devtools) can use a single import surface.
export { WORKSPACE_STORAGE_KEY, WORKSPACE_STORE_VERSION }
export type { HydrationDiagnostic }

export const __workspaceStoreBackupRecoveryPromise: Promise<void> = attemptBackupRecovery()
export const __workspaceStoreRunBackupRecoveryForTests = attemptBackupRecovery

/**
 * Take settings another window has just saved, without writing them back.
 *
 * An auxiliary window (a diff, the editor, a popped-out pane) hydrates its
 * settings once, when it opens. When a workspace window saves a change — a
 * theme, a window material — the aux window adopts it through here. Writing
 * the result back would be at best a copy of what is already saved and at
 * worst, should the workspace window save again meanwhile, an older copy over
 * the newer one, so the write it would cause is skipped.
 */
export function adoptStoredSettings(settings: Partial<WorkspaceStore>): void {
  adoptingStoredSettings = true
  try {
    useWorkspaceStore.setState(settings)
  } finally {
    adoptingStoredSettings = false
  }
}

// A detached window an event left with no chat closes itself, as one whose
// last chat moved out does. Not while this window's own Move to new window is
// in flight: the chat may come back to it if the new window cannot be made, so
// it decides once that settles (`holdWindowOpenWhile`).
let windowHolds = 0
let closeDeferred = false

function closeWindowIfLeftEmpty(windowId: string): void {
  if (!windowLeftEmpty(useWorkspaceStore.getState(), windowId)) return
  if (windowHolds > 0) {
    closeDeferred = true
    return
  }
  void window.api?.windowClose?.()
}

/** Keep this window open while `work` runs; then close it if it was left with no chat meanwhile. */
export async function holdWindowOpenWhile<T>(work: () => Promise<T>): Promise<T> {
  windowHolds += 1
  try {
    return await work()
  } finally {
    windowHolds -= 1
    if (windowHolds === 0 && closeDeferred) {
      closeDeferred = false
      closeWindowIfLeftEmpty(getCurrentWorkspaceWindowIdForSlice())
    }
  }
}
