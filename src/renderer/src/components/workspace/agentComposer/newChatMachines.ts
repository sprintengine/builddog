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
import { resetNewChatMachineCacheForTests, savedCheckout } from './newChatMachineCache'
import type { RemoteTargetState } from './RemoteProjectPicker'
import {
  REMOTE_NO_PROJECT,
  REMOTE_TYPED_FOLDER,
  remoteProjectOfFolder,
  remoteProjectOfWorkspace,
  remoteProjectsOf,
  type RemoteProject,
} from './remoteProjects'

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
  return copies.find((workspace) => !/\/\.builddog-worktrees\//u.test(workspace.folderPath ?? '')) ?? copies[0] ?? null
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
  resetNewChatMachineCacheForTests()
}

/**
 * The machine a New chat runs on. A machine chosen in this door for the
 * folder in it now wins, whichever side of the Windows ↔ WSL line the folder
 * is on (owner ruling 2026-10-03). With none, the distribution a folder inside
 * WSL lives in, else the distribution that a folder on a Windows drive was last
 * opened on (`remembered`), else the machine picked last, else this machine (owner
 * decision 2026-09-24): a pick carried over from another folder stands until
 * the folder names a distribution of its own.
 */
export function defaultNewChatHostId(
  folder: string | null | undefined,
  picked: ExecutionHostId | null,
  chosen: ExecutionHostId | null = null,
  remembered: ExecutionHostId | null = null,
): ExecutionHostId {
  return chosen ?? hostIdForFolder(folder) ?? remembered ?? picked ?? LOCAL_HOST_ID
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
 * A place on another machine that New chat opens on: the project of a chat
 * there ("New chat in project"), or, for a chat that machine refused, the
 * folder typed for it (`folder`) or no project (`noProject`).
 */
export type RemoteSeed = { route: string; workspaceId: string; folder?: string; noProject?: true }

/** What New chat asks of another machine's answer: the project that it opens on there, if any. */
export type RemoteAsked = {
  /** The repository in hand, whose copy there is kept when the machine changes. */
  keep: RepositoryIdentity | null
  /** The place on that machine that New chat was opened on (`RemoteSeed`). */
  seed: RemoteSeed | null
  /** A folder in hand that is that machine's, as it spells it. */
  folderSeed: { route: string; folder: string } | null
  /** The machine and folder of a schedule being edited there. */
  editedOn: { route: string; folderPath: string } | null
}

/**
 * Another machine's line once its browse is in hand: the answer that it gave
 * just now, or the one that it gave last time while it is asked again. A
 * project that the person picked (`own`) is never moved by an answer. Any
 * other pick follows the answer: an explicit choice, not the first row,
 * because a project picked by list order is a launch into the wrong repository
 * waiting to happen. The exceptions are a machine with exactly one project,
 * where there is nothing to choose, and the machine's copy of the project in
 * hand, because switching the machine keeps the project.
 */
export function remoteTargetAnswered(
  current: RemoteTargetState,
  browse: EnvironmentBrowse,
  asked: RemoteAsked,
  own: boolean,
): RemoteTargetState {
  const route = current.target.route
  // A machine that offers nothing says why (`remoteListingOf`): not
  // answering, refusing this computer, or a pairing that cannot list.
  const listing = remoteListingOf(browse, current.target.name)
  if (listing.error !== null) {
    return {
      ...current,
      workspaces: [],
      projects: [],
      error: listing.error,
      ...(own ? {} : { picked: null, checkout: null, reached: false }),
    }
  }
  const takesFolder = listing.takesFolder
  // The machine's chats folded into the folders they stand in
  // (`remoteProjects`). What `workspace.list` serves is one entry per open
  // CONVERSATION over there, and this chip is choosing a project, so three
  // chats in one checkout are one row, not three.
  const projects = listing.projects
  const copy = machineCopyOf(browse, asked.keep)
  const kept = copy ? remoteProjectOfWorkspace(projects, browse.workspaces, copy.id) : null
  // The project another machine's "New chat in project" asked for: one of
  // its projects, or a folder there that none of them is yet.
  const seed = asked.seed?.route === route ? asked.seed : null
  const seeded = !seed
    ? null
    : seed.noProject
      ? REMOTE_NO_PROJECT
      : seed.folder !== undefined
        ? takesFolder
          ? REMOTE_TYPED_FOLDER
          : null
        : remoteProjectOfWorkspace(projects, browse.workspaces, seed.workspaceId)
  const folderSeed = asked.folderSeed?.route === route ? asked.folderSeed.folder : null
  const openThere = folderSeed ? remoteProjectOfFolder(projects, folderSeed) : null
  const inFolder = folderSeed ? (openThere?.workspaceId ? openThere : takesFolder ? REMOTE_TYPED_FOLDER : null) : null
  // The project a schedule being edited there runs in.
  const edited = asked.editedOn?.route === route ? remoteProjectOfFolder(projects, asked.editedOn.folderPath) : null
  // A machine with no project open that takes a folder asks for one at once.
  const typed = projects.length === 0 && takesFolder ? REMOTE_TYPED_FOLDER : null
  const picked = own
    ? current.picked
    : (edited ?? seeded ?? inFolder ?? kept ?? (projects.length === 1 ? projects[0]! : typed))
  // The branch read for the project already shown stays; another project
  // starts from the checkout that was read for it last time.
  const sameSeat = Boolean(picked?.workspaceId) && picked?.workspaceId === current.picked?.workspaceId
  const checkout = sameSeat && current.checkout ? current.checkout : savedCheckout(route, picked?.workspaceId ?? '')
  return {
    ...current,
    error: null,
    reached: true,
    takesFolder,
    workspaces: browse.workspaces,
    projects,
    picked,
    checkout,
  }
}

/**
 * How New chat walks a machine's folders from its folder field, out of its
 * browse: null for a machine that takes no typed folder or lists none (a
 * grant that starts no chat), where the field takes a typed path and lists
 * nothing. The walk starts at the home folder only where this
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
