// The names of BuildDog's own folders on a machine, and the names an earlier
// build gave them. String-only, so main, the server, the renderer and the
// scripts that copy them all agree.
//
// Each folder used to carry the app's old name. The first start of a build that
// knows the new name moves the old folder to the new one and leaves a link
// behind at the old path (`main/data-folders/`), so a path that was written
// down earlier, in the app's own records or in another tool's config, still
// leads to the same files. Code that builds a path now spells the new name;
// code that recognises a path the app wrote accepts both.

/** The folder in the home folder: launcher, extensions, chats, workspace stores, the managed Node. */
export const STUDIO_HOME_DIR = '.builddog'
/** What the home folder was called before. */
export const LEGACY_STUDIO_HOME_DIR = '.sprintengine'
/** Both spellings, newest first, for code that recognises a path either build wrote. */
export const STUDIO_HOME_DIR_NAMES = [STUDIO_HOME_DIR, LEGACY_STUDIO_HOME_DIR] as const

/** Whether one path segment is the home folder's name, in either spelling. */
export function isStudioHomeDirName(segment: string): boolean {
  return (STUDIO_HOME_DIR_NAMES as readonly string[]).includes(segment)
}

/** A regular-expression alternative that matches either spelling of the home folder's name. */
export const STUDIO_HOME_DIR_PATTERN = '\\.(?:builddog|sprintengine)'

/**
 * Electron's `userData` folder, inside the platform's application data folder.
 * macOS and Windows name an application's folder after the product, as the app
 * shows it. Linux keeps lower-case names under `~/.config`.
 */
export function userDataDirName(platform: NodeJS.Platform | string): string {
  return platform === 'darwin' || platform === 'win32' ? 'BuildDog' : 'builddog'
}

/**
 * What `userData` was called before: Electron's default, the package name. A
 * packaged build and a development run from source both used it.
 */
export const LEGACY_USER_DATA_DIR_NAME = 'sprintengine-studio'

/** A parallel development instance's profile, beside `userData` (`scripts/dev.js`). */
export const DEV_PROFILE_PREFIX = 'builddog-dev-'
export const LEGACY_DEV_PROFILE_PREFIX = 'sprintengine-dev-'

/** The name a development profile had before, or null for a folder that is not one. */
export function legacyDevProfileName(name: string): string | null {
  if (!name.startsWith(DEV_PROFILE_PREFIX) || name.length === DEV_PROFILE_PREFIX.length) return null
  return `${LEGACY_DEV_PROFILE_PREFIX}${name.slice(DEV_PROFILE_PREFIX.length)}`
}

/**
 * On Windows, the managed Node and its shims live in `%LOCALAPPDATA%`, which
 * is the place for files a machine can download again, rather than in the
 * roaming profile.
 */
export const WINDOWS_LOCAL_DIR_NAME = 'BuildDog'
export const LEGACY_WINDOWS_LOCAL_DIR_NAME = 'SprintEngine'
