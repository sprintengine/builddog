import {
  distroOfHostId,
  hostIdForFolder,
  isWslHostId,
  LOCAL_HOST_ID,
  type ExecutionHostId,
} from '../../../../../shared/execution-host'
import { sameRepository, type RepositoryIdentity } from '../../../../../shared/repository-identity'
import type { MeshWorkspace } from '../../../../../shared/tailnet-mesh'
import type { EnvironmentBrowse } from '../../../studio/environmentDiscovery'
import { copy as appCopy } from '../../../../../shared/copy'
import type { MachineFolderBrowse } from './machineFolderBrowse'
import { remoteProjectsOf, type RemoteProject } from './remoteProjects'

// New chat's machine dimension, apart from the panel that draws it: which
// environment holds the project in hand, which machine on this computer a
// folder runs on, and the machine picked last this session.

/**
 * Whether another environment holds the project in hand (one-project-across-
 * machines): the machine dropdown lists each one with this, so picking one
 * keeps the project instead of asking for it again. `loading` before it has
 * been asked; `none` when there is no project to match.
 */
export type MachineAvailability =
  | { state: 'none' }
  | { state: 'loading' }
  | { state: 'has'; workspace: MeshWorkspace }
  | { state: 'lacks'; reason: string }
  | { state: 'unreachable'; reason: string }

/** An environment's last browse, stamped so a stale or failed one is asked again. */
export type MachineBrowseEntry = 'loading' | { browse: EnvironmentBrowse; at: number }
const MACHINE_BROWSE_HOLD_MS = 30_000

export function browseOf(entry: MachineBrowseEntry | undefined): EnvironmentBrowse | 'loading' | undefined {
  return entry === 'loading' || entry === undefined ? entry : entry.browse
}

export function machineBrowseStale(entry: MachineBrowseEntry | undefined, now = Date.now()): boolean {
  if (entry === undefined) return true
  if (entry === 'loading') return false
  return !entry.browse.reachable || entry.browse.unauthorized || now - entry.at > MACHINE_BROWSE_HOLD_MS
}

/** Which of a machine's workspaces is the repository in hand, if any. */
export function machineCopyOf(
  browse: Pick<EnvironmentBrowse, 'workspaces'>,
  identity: RepositoryIdentity | null,
): MeshWorkspace | null {
  if (!identity) return null
  const copies = browse.workspaces.filter((workspace) => sameRepository(workspace.repository, identity))
  // A plain checkout over a worktree of the same repository (its worktrees
  // share its remote): the copy a person means is the clone, not a branch
  // of it that happens to be open there.
  return (
    copies.find((workspace) => !/\/\.sprintengine-worktrees\//u.test(workspace.folderPath ?? '')) ?? copies[0] ?? null
  )
}

const words = appCopy.workspace.agentComposer.newChatMachines

export function machineAvailabilityOf(
  machine: { displayName: string },
  browse: EnvironmentBrowse | 'loading' | undefined,
  identity: RepositoryIdentity | null,
): MachineAvailability {
  if (!identity) return { state: 'none' }
  if (browse === undefined || browse === 'loading') return { state: 'loading' }
  if (!browse.reachable) {
    return { state: 'unreachable', reason: browse.unreachableReason ?? words.isOffline(machine.displayName) }
  }
  if (browse.unauthorized)
    return {
      state: 'unreachable',
      reason: words.refusedThisComputer(machine.displayName),
    }
  const copy = machineCopyOf(browse, identity)
  if (copy) return { state: 'has', workspace: copy }
  const gap = browse.gaps.find((entry) => entry.part === 'workspaces')
  if (gap) return { state: 'lacks', reason: gap.message }
  return { state: 'lacks', reason: words.noCopyOn(identity.name, machine.displayName) }
}

// The machine picked last, for THIS session only (never persisted), held in
// one object because the panel that writes it lives in another module. By its
// route, whatever kind of machine it is: reopening New chat keeps the target a
// person just used, while a fresh app start opens on this computer, and
// another machine is never preselected on first open. Null follows the
// folder: a folder inside a WSL distribution defaults to it, anything else
// here.
export const rememberedEnvironment: { route: string | null } = { route: null }
// The folder typed for each environment, by its route, for this session.
export const lastTypedFolders = new Map<string, string>()

/** Test seam: forget the session's remembered machine. */
export function resetRememberedMachineForTests(): void {
  rememberedEnvironment.route = null
  lastTypedFolders.clear()
}

/**
 * The machine a New chat runs on. A machine chosen in this door for the
 * folder in it now wins, whichever side of the Windows ↔ WSL line the folder
 * is on (owner ruling 2026-10-03). With none, the distribution a folder inside
 * WSL lives in, else the machine picked last, else this machine (owner
 * decision 2026-09-24): a pick carried over from another folder stands until
 * the folder names a distribution of its own.
 */
export function defaultNewChatHostId(
  folder: string | null | undefined,
  picked: ExecutionHostId | null,
  chosen: ExecutionHostId | null = null,
): ExecutionHostId {
  return chosen ?? hostIdForFolder(folder) ?? picked ?? LOCAL_HOST_ID
}

/**
 * Why a machine on this computer cannot take a folder, or null when it can.
 * A WSL machine opens its own disk and the Windows drives, and This PC opens
 * every distribution's share, but one distribution cannot open another's.
 */
export function hostRefusesFolder(host: ExecutionHostId, folder: string | null | undefined): string | null {
  const folderHost = hostIdForFolder(folder)
  if (!folderHost || !isWslHostId(host) || host === folderHost) return null
  return appCopy.workspace.agentComposer.newChatMachines.wSLCannotOpenAFolder(
    distroOfHostId(host),
    distroOfHostId(folderHost),
  )
}

/**
 * What another machine offers New chat, out of its browse: its projects (its
 * open chats folded into the folders they stand in), whether it starts a chat
 * in a folder typed for it, or why it offers nothing. The machine chip's page
 * for that machine and the project chip while it is picked both list this.
 */
export type RemoteListing = {
  projects: RemoteProject[]
  takesFolder: boolean
  /** Why the machine offers nothing now, said as itself; null when it answered. */
  error: string | null
}

export function remoteListingOf(browse: EnvironmentBrowse, machineName: string): RemoteListing {
  // A refused pairing does not answer either; it is said as itself, the one
  // failure pairing again fixes.
  if (browse.unauthorized) return { projects: [], takesFolder: false, error: words.refusedThisComputer(machineName) }
  if (!browse.reachable) {
    return {
      projects: [],
      takesFolder: false,
      error: browse.unreachableReason ?? appCopy.workspace.agentComposer.newAgentPanel.thatMachineIsOffline,
    }
  }
  // A gap is a DIFFERENT statement from an empty list: a pairing without
  // workspace:read genuinely cannot list workspaces, and "no workspaces on
  // that machine" would be false (the MeshGap contract). Say the real reason.
  const workspaceGap = browse.gaps.find((gap) => gap.part === 'workspaces')
  if (browse.workspaces.length === 0 && workspaceGap) {
    return { projects: [], takesFolder: false, error: workspaceGap.message }
  }
  return { projects: remoteProjectsOf(browse.workspaces), takesFolder: browse.takesFolder, error: null }
}

/**
 * How New chat walks a machine's folders from its folder field, out of its
 * browse: null for a machine that takes no typed folder or lists none (a
 * Studio from before `new-chat-folder-browse`), where the field takes a typed
 * path and lists nothing. The walk starts at the home folder only where this
 * desktop names any folder there.
 */
export function machineFolderBrowseOf(
  browse: EnvironmentBrowse | 'loading' | undefined,
  list: MachineFolderBrowse['list'],
): MachineFolderBrowse | null {
  if (browse === undefined || browse === 'loading' || !browse.reachable || !browse.takesFolder) return null
  return browse.folderBrowse ? { fromHome: browse.folderBrowse === 'anywhere', list } : null
}

/** A folder a person might type for a machine. */
export const MACHINE_FOLDER_EXAMPLE = '/home/dev/repo'

/** Whether a folder typed for another machine is a full path there (`/…`, or a Windows desktop's `C:\…`). */
export function typedFolderProblem(folder: string, machineName: string): string | null {
  return /^(\/[^\0\n]*|[A-Za-z]:[\\/][^\0\n]*)$/u.test(folder.trim())
    ? null
    : words.typeTheFullPath(machineName, MACHINE_FOLDER_EXAMPLE)
}
