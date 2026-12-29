import { randomUUID } from 'node:crypto'

import { presentStudioFailure, type StudioClient } from '../../../packages/client-runtime/src/public'
import type { RepositoryIdentity } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { stripRemoteCredentials } from '../../shared/repository-identity'

// The folder that a project's thread on another machine works in: the clone
// of the same repository that the machine has, found by its remote, and else
// one that is made there now. Asked as a window asks it: its lists, and the
// clone that New chat makes.

export type RepositoryThere = { ok: true; folder: string } | { ok: false; code: string; message: string }

/** The repository, and the fork of it that the agent pushes to, where it works in one. */
export type RepositoryWanted = RepositoryIdentity & { fork?: RepositoryIdentity }

type Client = Pick<StudioClient, 'request'>

/** A folder's name that only this repository has: `acme-storefront`. */
const ownFolderName = (canonicalKey: string): string =>
  canonicalKey
    .split('/')
    .slice(-2)
    .join('-')
    .replace(/[^A-Za-z0-9._-]+/gu, '-')

/** The folder of a clone that the machine works with already, or null. */
async function knownClone(client: Client, key: string): Promise<string | null> {
  const { workspaces } = await client.request('workspaces.list', {})
  const clones = workspaces.filter(
    // A folder in a distribution on that machine is that distribution's, whose own server answers for it.
    (each) => each.repository?.canonicalKey === key && !(each.hostId && each.hostId !== 'local'),
  )
  clones.sort((a, b) => (b.projectFrecency ?? 0) - (a.projectFrecency ?? 0) || (b.recencyAt ?? 0) - (a.recencyAt ?? 0))
  for (const { worktree, folderPath } of clones) {
    // A worktree that does not say what it was cut from is another chat's own.
    const folder = worktree ? worktree.projectFolder : folderPath
    if (folder) return folder
  }
  // The folders of its projects, which no chat may work in yet.
  const listed = await client.request('projects.list', {}).catch(() => ({ projects: [] }))
  for (const folder of new Set(listed.projects.flatMap((project) => project.repositories))) {
    const read = await client.request('git.repositoryIdentity', { folderPath: folder }).catch(() => null)
    if (read?.identity?.canonicalKey === key) return folder
  }
  return null
}

export async function repositoryThere(
  client: Client,
  machine: string,
  wanted: RepositoryWanted,
): Promise<RepositoryThere> {
  const words = copy.server.projects.elsewhere
  // What the agent pushed is in its fork, so that is what is cloned. A clone of
  // either is taken: one that has both remotes is known by the first repository.
  const { canonicalKey, remoteUrl, name } = wanted.fork ?? wanted
  const url = stripRemoteCredentials(remoteUrl)
  const known =
    (await knownClone(client, canonicalKey)) ?? (wanted.fork ? await knownClone(client, wanted.canonicalKey) : null)
  if (known) return { ok: true, folder: known }
  const cloneItThere = (): RepositoryThere => ({
    ok: false,
    code: 'repository_missing',
    message: words.cloneItThere(name, machine, url),
  })
  try {
    const { path: parentDir } = await client.request('files.defaultWorkspaceParent', {})
    if (!parentDir) return cloneItThere()
    const cloneInto = (folderName: string) =>
      client.request('github.clone', { commandId: randomUUID(), input: { url, parentDir, folderName } })
    let made = await cloneInto(name)
    // Another folder has the name, a fork of it perhaps. The next thread finds the clone by its new one.
    if (!made.ok && made.reason === 'exists' && !made.existingPath) made = await cloneInto(ownFolderName(canonicalKey))
    if (made.ok) return { ok: true, folder: made.path }
    if (made.existingPath) return { ok: true, folder: made.existingPath }
    return { ok: false, code: 'repository_missing', message: words.couldNotClone(name, machine, made.message) }
  } catch (error) {
    if (presentStudioFailure(error).kind === 'connection') throw error
    // A paired desktop lets nobody but its own person clone into it.
    return cloneItThere()
  }
}
