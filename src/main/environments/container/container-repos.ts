import { createHash } from 'node:crypto'

// The repository cache in containers (docs/design/container-chats.md): one
// Docker volume for each Docker host, beside the logins volume, holding a bare
// mirror of each repository that a container there has cloned. A short-lived
// helper container fetches into a mirror, with the host's sign-ins and the
// cache mounted writable; every container mounts the cache read-only, clones
// from the mirror (a copy, never linked to it) and points the clone's remote
// at the real repository. The scripts are in container-scripts.ts.

/** The volume's name on every host. */
export const REPOS_VOLUME = 'sprintengine-repos'
/** The label it carries: Studio's, and never removed with a container. */
export const REPOS_LABEL = 'sprintengine.studio.repos'
/** Where it is mounted, read-only in a container and writable only in the helper. */
export const REPOS_ROOT = '/studio-repos'
/**
 * The lock that Clear takes alone, and every use of the cache takes shared: the
 * helper while it fetches, and a container while it copies a mirror. So the
 * cache is never cleared under a clone; Clear waits for it.
 */
export const REPOS_LOCK = `${REPOS_ROOT}/.cache.lock`

/**
 * A mirror's folder in the cache for an address: the repository's own name,
 * for a person reading the volume, and a digest of the address, so two
 * repositories of one name never share a mirror. Nothing of the address but
 * its name is kept, so a token typed in it is not written to the cache.
 */
export function mirrorName(address: string, folder: string): string {
  return `${folder}-${createHash('sha256').update(address).digest('hex').slice(0, 16)}.git`
}
