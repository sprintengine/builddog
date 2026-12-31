import type {
  RepositoryCloneResult,
  VersionControlForgeId,
  VersionControlProviderProbe,
  VersionControlRepository,
} from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import {
  resolveVersionControlRow,
  versionControlProviderSpec,
  type VersionControlProbeStatus,
} from '../settings/versionControlProviders'

// The clone step's logic, kept apart from its drawing so that it can be
// tested: which state a provider's row is in, the repositories across every
// signed-in provider, what the search keeps, and how a date reads.

const words = copy.setup.clone

/** The providers that a row is drawn for, in order. */
export const CLONE_FORGES: readonly VersionControlForgeId[] = ['gh', 'glab', 'tea']

// not-copy-block: Each tool's own install page, which a browser opens.
export const FORGE_INSTALL_PAGES: Record<VersionControlForgeId, string> = {
  gh: 'https://cli.github.com',
  glab: 'https://gitlab.com/gitlab-org/cli#installation',
  tea: 'https://gitea.com/gitea/tea#installation',
}

/** What is happening in a row that the probe does not know about. */
export type ForgeRowAction =
  | { kind: 'installing' }
  | { kind: 'manual'; message: string }
  | { kind: 'install-failed'; message: string }
  | { kind: 'signing-in'; id: string | null; url: string | null; code: string | null }
  | { kind: 'sign-in-failed'; message: string }

export type ForgeRow =
  | { kind: 'checking' }
  | { kind: 'missing' }
  /** It is missing, and the managed policy lets BuildDog install nothing; `message` says so. */
  | { kind: 'refused'; message: string }
  | { kind: 'probe-failed' }
  | { kind: 'signed-out' }
  | { kind: 'signed-in'; login: string }
  | ForgeRowAction

/** A row's state: what the person started wins over what the last probe said. */
export function forgeRow(
  forge: VersionControlForgeId,
  probes: readonly VersionControlProviderProbe[],
  status: VersionControlProbeStatus,
  action: ForgeRowAction | undefined,
  platform: string,
  installsRefused: string | null = null,
): ForgeRow {
  if (action) return action
  const probe = probes.find((each) => each.id === forge && !each.machine)
  const view = resolveVersionControlRow(versionControlProviderSpec(forge), probe, status, platform)
  switch (view.kind) {
    case 'checking':
      return { kind: 'checking' }
    case 'authenticated':
      return { kind: 'signed-in', login: view.login }
    case 'unauthenticated':
    case 'available':
      return { kind: 'signed-out' }
    case 'not-installed':
      return installsRefused ? { kind: 'refused', message: installsRefused } : { kind: 'missing' }
    case 'probe-failed':
      return { kind: 'probe-failed' }
  }
}

/** The command that installs a tool here, as Settings names it, or null. */
export function installCommand(forge: VersionControlForgeId, platform: string): string | null {
  return versionControlProviderSpec(forge).installCommand[platform] ?? null
}

/** A provider's name, as its row says it. */
export function forgeName(forge: VersionControlForgeId): string {
  return forge === 'tea' ? words.giteaName : versionControlProviderSpec(forge).label
}

/** The host of a Gitea or Forgejo server, from whatever was typed: an address, a link or a bare host. */
export function serverHost(typed: string): string {
  return typed
    .trim()
    .toLowerCase()
    .replace(/^[a-z]+:\/\//u, '')
    .replace(/[/?#].*$/u, '')
}

/** One repository that the list shows, with the provider that it came from. */
export type CloneEntry = VersionControlRepository & { forge: VersionControlForgeId; key: string }

export function cloneEntryKey(forge: VersionControlForgeId, fullName: string): string {
  return `${forge}:${fullName}`
}

/** Every signed-in provider's repositories as one list, most recently changed first, each once. */
export function mergeRepositories(
  lists: Partial<Record<VersionControlForgeId, readonly VersionControlRepository[]>>,
): CloneEntry[] {
  const seen = new Set<string>()
  const entries: CloneEntry[] = []
  for (const forge of CLONE_FORGES) {
    for (const repository of lists[forge] ?? []) {
      const key = cloneEntryKey(forge, repository.fullName)
      if (seen.has(key)) continue
      seen.add(key)
      entries.push({ ...repository, forge, key })
    }
  }
  return entries.sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''))
}

/** The repositories whose name has every word that was typed, in any order. */
export function filterRepositories<T extends Pick<VersionControlRepository, 'fullName'>>(
  entries: readonly T[],
  query: string,
): T[] {
  const terms = query.toLowerCase().split(/\s+/u).filter(Boolean)
  if (terms.length === 0) return [...entries]
  return entries.filter((entry) => {
    const name = entry.fullName.toLowerCase()
    return terms.every((term) => name.includes(term))
  })
}

const DAY_MS = 24 * 60 * 60 * 1000

function startOfDay(date: Date): number {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
}

/**
 * When a repository last changed, as a person says it: today, on Friday, last week, in November, in 2024.
 * The day and the month are in English, as the sentence around them is.
 */
export function updatedWords(updatedAt: string | null, now: Date = new Date()): string | null {
  if (!updatedAt) return null
  const then = new Date(updatedAt)
  if (Number.isNaN(then.getTime())) return null
  const days = Math.round((startOfDay(now) - startOfDay(then)) / DAY_MS)
  if (days <= 0) return words.updatedToday
  if (days === 1) return words.updatedYesterday
  if (days < 7) return words.updatedOn(new Intl.DateTimeFormat('en', { weekday: 'long' }).format(then))
  if (days < 14) return words.updatedLastWeek
  if (then.getFullYear() === now.getFullYear())
    return words.updatedIn(new Intl.DateTimeFormat('en', { month: 'long' }).format(then))
  return words.updatedIn(String(then.getFullYear()))
}

/** A folder as a person reads it, with their home folder written as `~`. */
export function folderWords(path: string): string {
  return path.replace(/^(?:\/Users\/[^/]+|\/home\/[^/]+|[A-Za-z]:\\Users\\[^\\]+)(?=$|[/\\])/u, '~')
}

/** The project that a clone becomes: its folder's name and where it is. */
export type ClonedProject = { name: string; path: string }

/** Add the projects that were cloned to those that were before, each folder once. */
export function addClonedProjects(before: readonly ClonedProject[], added: readonly ClonedProject[]): ClonedProject[] {
  const paths = new Set(before.map((project) => project.path))
  return [...before, ...added.filter((project) => !paths.has(project.path) && paths.add(project.path))]
}

/**
 * The folder that a clone's answer leaves to open: the new clone, or a clone
 * of the same repository that was already there. A different folder in its
 * place is a failure, so it has none.
 */
export function clonedPath(result: RepositoryCloneResult): string | null {
  if (result.ok) return result.path
  return (result.reason === 'exists' && result.existingPath) || null
}
