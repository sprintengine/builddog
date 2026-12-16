export const WORKSPACE_STORAGE_KEY = 'sprintengine-workspaces'
export const APP_SETTINGS_STORAGE_KEY = 'sprintengine-app-settings'
export const WORKSPACE_STORE_VERSION = 78

export type HydrationStorageSource = 'localStorage' | 'backup' | 'fresh'

export type HydrationDiagnostic = {
  hydratedWorkspaceCount: number
  activeWorkspaceId: string | null
  storageSource: HydrationStorageSource
  parseError?: string
  recoveryError?: string
}
