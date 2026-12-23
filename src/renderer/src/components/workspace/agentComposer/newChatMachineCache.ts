import { environmentRouteOf, type EnvironmentEntry } from '../../../../../shared/environments'
import type { AgentCliAvailabilityMap } from '../../../../../shared/electron-api'
import type { RepositoryIdentity } from '../../../../../shared/repository-identity'
import type { MeshWorkspace, MeshWorkspaceCheckout } from '../../../../../shared/tailnet-mesh'
import type { EnvironmentBrowse } from '../../../studio/environmentDiscovery'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import type { AgentReportedModels } from './agentReportedModels'
import { rememberCustomAgentNames } from '../../../utils/customAgentNames'

// The last answer that each machine gave New chat, kept for the life of the
// window and in the window's storage, so that New chat opens complete in its
// first frame and asks again in the background. Without it the panel filled
// in piece by piece: the machine, then its projects, then the branch, the
// models and the Worktree switch, each one a request to another machine that
// was made again every time that the panel opened.
//
// What is kept: the machines that were listed, each machine's projects (its
// browse), the checkout of each project that was picked there, which agent
// CLIs it has and the models that its agents name, and where each project's
// Worktree switch was left. Only answers are kept. A machine that did not
// answer leaves its last answer in place, and the panel says that it is
// unavailable when the fresh answer says so. Every entry for a machine that
// is no longer listed is dropped when the list is read, and each kind of
// entry is held to a few dozen, the oldest going first.

export const NEW_CHAT_MACHINES_KEY = 'builddog-new-chat-machines'

/** How many entries of one kind are kept: enough for every machine's recent projects, and small on disk. */
const MOST_ENTRIES = 40

type Held = {
  machines: EnvironmentEntry[]
  browses: Record<string, { browse: EnvironmentBrowse; at: number }>
  /** By `${route}\n${workspaceId}`. */
  checkouts: Record<string, MeshWorkspaceCheckout>
  /** By the machine's route (a WSL distribution's host id is its route). */
  clis: Record<string, AgentCliAvailabilityMap>
  /** By the models' scope key: the machine's route, or `local`, then `\u0000` and the folder. */
  models: Record<string, AgentReportedModels>
  /** By `${route}\n${folder}`, as `newChatWorktreePlaceKey` writes it. */
  worktrees: Record<string, boolean>
}

const empty = (): Held => ({ machines: [], browses: {}, checkouts: {}, clis: {}, models: {}, worktrees: {} })

let held: Held | null = null
// Which repository each local folder is, as New chat last read it: only for
// the life of the window, since this computer answers it quickly.
const identities = new Map<string, RepositoryIdentity | null>()

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : (window.localStorage ?? null)
  } catch {
    // A sandboxed or storage-disabled context throws on the accessor itself.
    return null
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}

function load(): Held {
  const raw = storage()?.getItem(NEW_CHAT_MACHINES_KEY)
  if (!raw) return empty()
  try {
    const parsed = record(JSON.parse(raw))
    return {
      machines: Array.isArray(parsed.machines) ? (parsed.machines as EnvironmentEntry[]) : [],
      browses: record(parsed.browses) as Held['browses'],
      checkouts: record(parsed.checkouts) as Held['checkouts'],
      clis: record(parsed.clis) as Held['clis'],
      models: record(parsed.models) as Held['models'],
      worktrees: record(parsed.worktrees) as Held['worktrees'],
    }
  } catch {
    return empty()
  }
}

function cache(): Held {
  held ??= load()
  return held
}

/** A chat's row on disk holds only what New chat folds projects by: its folder, repository and worktree. */
function slimWorkspace(workspace: MeshWorkspace): MeshWorkspace {
  const worktree = workspace.row?.worktree
  return {
    id: workspace.id,
    name: workspace.name,
    mode: workspace.mode,
    folderPath: workspace.folderPath,
    repository: workspace.repository,
    ...(workspace.dog ? { dog: workspace.dog } : {}),
    ...(workspace.resident ? { resident: workspace.resident } : {}),
    ...(worktree ? { row: { worktree } } : {}),
  }
}

function save(): void {
  const current = cache()
  const browses = Object.fromEntries(
    Object.entries(current.browses).map(([route, entry]) => [
      route,
      { ...entry, browse: { ...entry.browse, workspaces: entry.browse.workspaces.map(slimWorkspace) } },
    ]),
  )
  try {
    storage()?.setItem(NEW_CHAT_MACHINES_KEY, JSON.stringify({ ...current, browses }))
  } catch {
    // A full store keeps the answers for this window only.
  }
}

/** Set one entry as the newest of its kind, and let go of the oldest past the bound. */
function put<T>(entries: Record<string, T>, key: string, value: T): void {
  delete entries[key]
  entries[key] = value
  const keys = Object.keys(entries)
  for (const old of keys.slice(0, Math.max(0, keys.length - MOST_ENTRIES))) delete entries[old]
}

/** The machines as they were last listed, for a panel that opens before this window has read them. */
export function savedMachines(): readonly EnvironmentEntry[] {
  return cache().machines
}

/** Keep the machines just listed, and drop what is kept for any machine that is not among them. */
export function rememberMachines(machines: readonly EnvironmentEntry[]): void {
  const current = cache()
  const routes = new Set([WINDOW_STUDIO_ROUTE, 'local', ...machines.map((entry) => environmentRouteOf(entry))])
  const listed = (key: string, end: string) => routes.has(end ? key.slice(0, Math.max(0, key.indexOf(end))) : key)
  const prune = <T>(entries: Record<string, T>, end: string) =>
    Object.fromEntries(Object.entries(entries).filter(([key]) => listed(key, end)))
  held = {
    machines: [...machines],
    browses: prune(current.browses, ''),
    checkouts: prune(current.checkouts, '\n'),
    clis: prune(current.clis, ''),
    models: prune(current.models, '\u0000'),
    worktrees: prune(current.worktrees, '\n'),
  }
  save()
}

/** Each machine's last answered browse, stamped with when it was read. */
export function savedBrowses(): ReadonlyMap<string, { browse: EnvironmentBrowse; at: number }> {
  return new Map(Object.entries(cache().browses))
}

/** Keep a machine's browse, when it answered; a machine that did not keeps its last answer. */
export function rememberBrowse(browse: EnvironmentBrowse, at: number): void {
  if (!browse.reachable || browse.unauthorized) return
  put(cache().browses, browse.route, { browse, at })
  save()
}

export function savedCheckout(route: string, workspaceId: string): MeshWorkspaceCheckout | null {
  return workspaceId ? (cache().checkouts[`${route}\n${workspaceId}`] ?? null) : null
}

export function rememberCheckout(route: string, workspaceId: string, checkout: MeshWorkspaceCheckout): void {
  put(cache().checkouts, `${route}\n${workspaceId}`, checkout)
  save()
}

// The agents that the person added on another machine are known by name from its answer alone.
const nameAdded = (map: AgentCliAvailabilityMap): void =>
  rememberCustomAgentNames(Object.values(map).flatMap(({ cli, name }) => (name ? [{ id: cli, name }] : [])))

export function savedClis(machine: string): AgentCliAvailabilityMap | null {
  const saved = cache().clis[machine] ?? null
  if (saved) nameAdded(saved)
  return saved
}

export function rememberClis(machine: string, map: AgentCliAvailabilityMap): void {
  nameAdded(map)
  put(cache().clis, machine, map)
  save()
}

export function savedModels(scopeKey: string): AgentReportedModels | null {
  return cache().models[scopeKey] ?? null
}

/**
 * Keep the models that the agents in a scope named. A CLI that is still being
 * asked keeps the list it named last time, and a CLI that no longer names its
 * own models is dropped.
 */
export function rememberModels(scopeKey: string, reported: AgentReportedModels): void {
  const before = cache().models[scopeKey] ?? {}
  const kept = Object.fromEntries(Object.entries(reported).map(([cli, models]) => [cli, models ?? before[cli] ?? null]))
  if (Object.values(kept).every((models) => models === null)) return
  put(cache().models, scopeKey, kept)
  save()
}

/** Where the Worktree switch was last left at a place (`newChatWorktreePlaceKey`), or null when it is not known. */
export function savedWorktree(placeKey: string): boolean | null {
  return cache().worktrees[placeKey] ?? null
}

export function rememberWorktreeAnswer(placeKey: string, on: boolean): void {
  put(cache().worktrees, placeKey, on)
  save()
}

/** Which repository a local folder is, as New chat last read it: undefined when it has not. */
export function savedFolderIdentity(folder: string | null | undefined): RepositoryIdentity | null | undefined {
  return folder ? identities.get(folder) : undefined
}

export function rememberFolderIdentity(folder: string, identity: RepositoryIdentity | null): void {
  identities.set(folder, identity)
}

/** Test seam: forget what this window holds and read the disk again, as a window that has just opened does. */
export function reopenNewChatMachineCacheForTests(): void {
  held = null
  identities.clear()
}

/** Test seam: forget every answer, in memory and on disk. */
export function resetNewChatMachineCacheForTests(): void {
  held = empty()
  identities.clear()
  try {
    storage()?.removeItem(NEW_CHAT_MACHINES_KEY)
  } catch {
    // Nothing kept.
  }
}
