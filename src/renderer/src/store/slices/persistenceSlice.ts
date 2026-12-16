export const WORKSPACE_STORAGE_KEY = 'sprintengine-workspaces'
export const APP_SETTINGS_STORAGE_KEY = 'sprintengine-app-settings'
export const WORKSPACE_STORE_VERSION = 78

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
  recoveryError?: string
}
