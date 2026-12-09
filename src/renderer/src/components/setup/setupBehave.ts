import type { CliPermissionPreset } from '../../../../shared/cli-permission-preset'
import { workspaceProjectRootOf } from '../../../../shared/worktree-paths'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { WINDOW_STUDIO_ROUTE } from '../../studio/environmentStudio'
import { rememberNewChatWorktree } from '../../studio/newChatMemory'

// What the behaviour step of first-run setup writes beyond the setters that
// Settings calls.

/** The three presets that setup offers, strictest first. `none` is left to Settings. */
export const SETUP_PERMISSION_PRESETS = ['manual', 'auto', 'bypass'] as const satisfies readonly CliPermissionPreset[]

export type SetupPermissionPreset = (typeof SETUP_PERMISSION_PRESETS)[number]

/** The preset that setup shows as picked: the stored one when setup offers it, else Decide for me. */
export function shownPermissionPreset(stored: CliPermissionPreset | null | undefined): SetupPermissionPreset {
  return (SETUP_PERMISSION_PRESETS as readonly string[]).includes(stored ?? '')
    ? (stored as SetupPermissionPreset)
    : 'auto'
}

/**
 * The setup state key that holds the person's answer to "Give every chat its
 * own copy of the code", or null while they have not changed it. Projects are
 * added after this step, so the step that adds them has to apply it to them
 * (`rememberSetupNewChatWorktree`). Continue here applies it to the projects
 * that exist already.
 */
export const SETUP_NEW_CHAT_WORKTREE_KEY = 'behave.newChatWorktree'

/** Each project's root once, from the window's workspace records. A worktree counts as its repository. */
export function projectRootsOf(
  workspaces: readonly { folderPath?: string | null; worktree?: { repoRoot?: string } | null }[],
): string[] {
  const roots = new Set<string>()
  for (const workspace of workspaces) {
    const root = workspaceProjectRootOf(workspace)
    if (root) roots.add(root)
  }
  return [...roots]
}

/**
 * Set where New chat's Worktree switch starts for each project root given,
 * on this computer, as the switch itself remembers it. A project with no
 * entry starts with it on, so only "off" needs writing for a new project.
 */
export function rememberSetupNewChatWorktree(roots: readonly string[], on: boolean): void {
  for (const root of roots) void rememberNewChatWorktree({ route: WINDOW_STUDIO_ROUTE, name: '' }, root, on)
}

/** The same for every project that this window has now. */
export function rememberNewChatWorktreeForEveryProject(on: boolean): void {
  rememberSetupNewChatWorktree(projectRootsOf(useWorkspaceStore.getState().workspaces), on)
}
