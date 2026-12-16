// The names of BuildDog's own folders on a machine. String-only, so main, the
// server, the renderer and the scripts that copy them all agree.

/** The folder in the home folder: launcher, extensions, chats, workspace stores, the managed Node. */
export const STUDIO_HOME_DIR = '.builddog'

/** A regular-expression alternative that matches the home folder's name. */
export const STUDIO_HOME_DIR_PATTERN = '\\.builddog'

/**
 * The folder that holds the agent-state reporter's script: the home folder's
 * `hooks`, or, where a launch cannot carry the app's plugin and the reporter is
 * copied into a checkout instead, that checkout's `.sprintengine/hooks`.
 */
export const HOOK_SCRIPT_DIR_PATTERN = '\\.(?:builddog|sprintengine)'

/**
 * The folder in a checkout that the app writes into when a launch cannot carry
 * its plugin: the agent-state reporter's scripts (`hooks/`) and the
 * materialised plugin (`studio-plugin/`). Everything in it is the app's, so the
 * worktree cleanup, the pull request's change count and the file watcher leave
 * it out.
 */
export const CHECKOUT_APP_DIR = '.sprintengine'

/**
 * Electron's `userData` folder, inside the platform's application data folder.
 * macOS and Windows name an application's folder after the product, as the app
 * shows it. Linux keeps lower-case names under `~/.config`.
 */
export function userDataDirName(platform: NodeJS.Platform | string): string {
  return platform === 'darwin' || platform === 'win32' ? 'BuildDog' : 'builddog'
}

/**
 * On Windows, the managed Node and its shims live in `%LOCALAPPDATA%`, which
 * is the place for files a machine can download again, rather than in the
 * roaming profile.
 */
export const WINDOWS_LOCAL_DIR_NAME = 'BuildDog'
