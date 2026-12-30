import { existsSync } from 'node:fs'
import { join, resolve } from 'node:path'

// Whether this server is a build that people install, or one that runs from a
// checkout. An installed build reads the machine's managed policy and nothing
// else. Only a build from a checkout may be pointed at a policy file by
// `BUILDDOG_POLICY_FILE`, because anyone can set a variable.

/**
 * Baked in by scripts/build-server.mjs: true for the WSL tree, which inlines
 * every dependency. The installed app carries that tree, and so does every
 * WSL distribution, SSH machine and container.
 */
declare const __STUDIO_SERVER_SELF_CONTAINED__: boolean | undefined

export function isSelfContainedBuild(): boolean {
  return typeof __STUDIO_SERVER_SELF_CONTAINED__ !== 'undefined' && __STUDIO_SERVER_SELF_CONTAINED__
}

/** The checkout that this server runs from, two levels above it, or null. */
export function defaultAppRoot(): string | null {
  const candidate = resolve(__dirname, '..', '..')
  return existsSync(join(candidate, 'resources', 'automation')) ? candidate : null
}

/**
 * Whether the server's commands read the policy as an installed build does.
 * The folders alone cannot tell, because an installed app also has
 * `resources/automation` two levels above its server. The installed app's
 * binary, run as Node, always counts as installed.
 */
export function runsAsInstalledBuild(): boolean {
  return isSelfContainedBuild() || process.versions.electron !== undefined || defaultAppRoot() === null
}
