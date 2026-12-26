import { normalizeRecentWorkspaceFolders } from '../../store/slices/settingsSlice'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { rememberSetupNewChatWorktree } from './setupBehave'

/**
 * Make the folders projects, the way that a chat started in one does. With the
 * behaviour step's answer to "every chat gets its own copy of the code", which
 * is kept for each project and was given before these existed.
 */
export function addSetupProjects(paths: readonly string[], newChatWorktree: boolean | null): void {
  if (paths.length === 0) return
  useWorkspaceStore.setState((state) => {
    state.appSettings.recentWorkspaceFolders = normalizeRecentWorkspaceFolders(
      paths,
      state.appSettings.recentWorkspaceFolders,
    )
  })
  // A project with no entry starts with the switch on, so only "off" needs writing.
  if (newChatWorktree === false) rememberSetupNewChatWorktree(paths, false)
}
