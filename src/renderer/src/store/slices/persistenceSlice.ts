import type { IJsonModel } from 'flexlayout-react'
import type {
  AppSettings,
  EditorState,
  Workspace,
  WorkspaceBacklogState,
  WorkspaceFileExplorerState,
  WorkspaceGitPanelState,
  WorkspaceId,
  WorkspaceModuleStateBag,
  WorkspacePaneState,
  WorkspaceWindowId,
  WorkspaceWindowState,
} from '../../../../shared/workspace'

export const WORKSPACE_STORAGE_KEY = 'sprintengine-workspaces'
export const APP_SETTINGS_STORAGE_KEY = 'sprintengine-app-settings'
export const WORKSPACE_STORE_VERSION = 78
export const PRIMARY_WORKSPACE_WINDOW_ID: WorkspaceWindowId = 'primary'

/**
 * A window's stored settings, as an older or newer build left them: read as
 * they are, through the normalizers every hydration runs. One step stays:
 * before version 77 nobody had chosen where files open (a stored `false` was a
 * sticky accident), so an older profile opens them in the editor window, as a
 * new one does.
 */
export function migrateWindowSettings(persisted: unknown, version: number): unknown {
  return version < 77 && persisted && typeof persisted === 'object'
    ? { ...persisted, openFilesInExternalWindow: true }
    : persisted
}

/**
 * A record as the frozen legacy key (`sprintengine-workspaces`, v78) holds it:
 * with the arrangement a chat's view keeps now.
 * Read at hydration only, and offered to main in this shape.
 */
export type LegacyWorkspace = Workspace & {
  layoutModel: IJsonModel
  editorState?: EditorState
  fileExplorerState?: WorkspaceFileExplorerState
  backlogState?: WorkspaceBacklogState
  gitPanelState?: WorkspaceGitPanelState
  paneState?: WorkspacePaneState
  moduleState?: WorkspaceModuleStateBag
}

/** A window as the frozen legacy key holds it: its chats by record id. */
export type LegacyWorkspaceWindowState = Omit<WorkspaceWindowState, 'chats' | 'activeChat'> & {
  workspaceIds: WorkspaceId[]
  activeWorkspaceId: WorkspaceId | null
}

export type WorkspaceMigrationState = {
  workspaces: LegacyWorkspace[]
  activeWorkspaceId?: WorkspaceId | null
  workspaceWindows?: LegacyWorkspaceWindowState[]
  primaryWorkspaceWindowId?: WorkspaceWindowId
  appSettings?: Partial<AppSettings>
  sidebarCollapsed?: boolean
  openFilesInExternalWindow?: boolean
  workspaceRegistryEmptyState?: import('../../../../shared/workspace').WorkspaceRegistryEmptyState | null
}

export function readPersistedWorkspaceState(): Partial<WorkspaceMigrationState> | null {
  if (typeof window === 'undefined') return null

  try {
    const raw = window.localStorage.getItem(WORKSPACE_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { state?: Partial<WorkspaceMigrationState> }
    return parsed.state && typeof parsed.state === 'object' ? parsed.state : null
  } catch {
    return null
  }
}

export function nonEmptyPersistedWorkspaceState(): Partial<WorkspaceMigrationState> | null {
  const persisted = readPersistedWorkspaceState()
  return Array.isArray(persisted?.workspaces) && persisted.workspaces.length > 0 ? persisted : null
}

// The persisted-state classifier moved to `src/shared/workspace-registry.ts`
// so main's registry hydration and this window's wipe guard share one
// implementation instead of two that can drift — main refuses to seed on
// exactly the classifications the guard refuses to overwrite on. Re-exported
// here because the renderer's import sites (and the store's public surface)
// name it from this module.
export { classifyPersistedWorkspaceState, isDangerousEmptyClassification } from '../../../../shared/workspace-registry'
import type { PersistedStateClassification } from '../../../../shared/workspace-registry'
export type { PersistedStateClassification }

// The T22 one-shot intent flag was removed in T23 — intent now lives in
// state.workspaceRegistryEmptyState (an explicit record set by removeWorkspace
// when the splice leaves workspaces=[], cleared by addWorkspace and
// importWorkspace, and persisted into the registry storage key). Partialize
// reads the field directly; no module-local flag coordination is needed.

export type HydrationStorageSource = 'localStorage' | 'backup' | 'fresh'

export type HydrationDiagnostic = {
  persistedWorkspaceCount: number
  hydratedWorkspaceCount: number
  activeWorkspaceId: string | null
  storageSource: HydrationStorageSource
  classification: PersistedStateClassification
  parseError?: string
  migrationError?: string
  recoveryError?: string
}
