import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import type {
  StudioCapability,
  StudioMethod,
  StudioMethodParams,
  StudioMethodResult,
  StudioPushTopic,
  StudioTopicParams,
  StudioTopicPayload,
} from '../../../../packages/studio-protocol/src/public'
import { comparablePath } from '../../../shared/host-paths'
import { machinePanePathsIn, machinePanePathsOut } from '../../../shared/machine-path-edge'
import { studioGrantAllows, studioGrantAllowsTopic } from '../../../../packages/studio-protocol/src/methods'
import { machineRouteOfPath, machineSpellingOf, paneSpellingOf } from '../../../shared/machine-spelling'
import { followedEnvironmentChats, followedEnvironmentTargets } from './environmentChats'
import {
  environmentStudioOutdated,
  holdEnvironmentStudio,
  pairedConnectionOf,
  withEnvironmentStudio,
  type EnvironmentTarget,
} from './environmentStudio'
import { followOnHold } from './followOnHold'
import { windowStudioClient } from './windowStudioClient'
import { copy } from '../../../shared/copy'

// Which Studio answers the window's files, git and worktrees about a folder:
// the one on the folder's machine. A folder on this
// computer (a Windows drive included) is the window's own Studio's. A folder
// on an SSH machine, spelled `ssh://<id>/…` here, or in a WSL distribution,
// spelled by its share (`\\wsl.localhost\<distro>\…`), is asked of that
// machine's own Studio, on this window's client of it (`environmentStudio.ts`,
// the one the chat view uses), with the same `files.*` and `git.*` methods and
// the window's own grant there. A folder on a paired desktop, spelled
// `paired://<pairing>/…` here, is asked of that desktop's server the same
// way, over the connection that its chats already use, under the pairing's
// own grant: only a pairing that reaches the desktop's terminals reaches its
// files and git. Its paths are respelled at that edge
// (`machine-path-edge.ts`). Nothing here tells the methods apart: each is
// asked where its folders are.
//
// A folder on this computer's drives (`C:\code\repo`) names no machine by its
// spelling. It is a WSL distribution's when a chat that distribution lists
// runs in it (its rows, `environmentChats.ts`), so its files and git are asked
// there, where its agents work: a worktree made there names its checkout as
// Linux spells it, which this computer's git cannot read. A distribution wins
// over this computer for a folder both work in, as the desktop's git has since
// the owner's ruling of 2026-10-03.

/**
 * The members of what a pane sends that name a folder or file by path, and
 * those that hold such members (a worktree step's `input`, a pool `action`).
 */
const PATH_MEMBERS: ReadonlySet<string> = new Set([
  'input',
  'action',
  'path',
  'rootPath',
  'parentPath',
  'toFolder',
  'folderPath',
  'repoRoot',
  'checkoutPath',
  'worktreePath',
  'containerPath',
  'destinationPath',
  'protectedPaths',
  'roots',
  'ref',
])

/** How long one ask of a machine waits: a search or a commit there takes as long as here. */
const MACHINE_ASK_MS = 120_000

/**
 * How long a push, fetch or pull there is waited for. A large push over a slow
 * line, or the repository's own checks before it, take many minutes; the
 * person has a Stop beside it, so the wait is not what ends one that hangs.
 */
const REMOTE_GIT_ASK_MS = 60 * 60_000
const REMOTE_GIT: ReadonlySet<StudioMethod> = new Set(['git.push', 'git.fetch', 'git.pullWithStash'])

const ABSOLUTE = /^(?:\/|[A-Za-z]:[\\/]|\\\\)/u
const DRIVE = /^[A-Za-z]:[\\/]/u

/**
 * The route of the WSL distribution one of whose listed chats runs in the
 * folder on this computer's drives that `path` is in; null for none.
 */
export function distributionOfDrivePath(path: string): string | null {
  const target = comparablePath(path)
  for (const source of followedEnvironmentChats()) {
    if (!source.route.startsWith('wsl:')) continue
    const spelling = machineSpellingOf(source.route, () => source.welcome()?.environment.driveMountRoot)
    if (!spelling) continue
    for (const workspace of source.snapshot().rows.browse?.workspaces ?? []) {
      const own = workspace.folderPath
      if (!own) continue
      const folder = comparablePath(own.startsWith('/') ? spelling.fromMachine(own) : own)
      if (!DRIVE.test(folder)) continue
      if (target === folder || target.startsWith(`${folder}/`)) return source.route
    }
  }
  return null
}

/** Two machines, or a machine and this computer, named in one ask; or a machine path that names none. */
const MIXED_MACHINES = copy.studio.paneStudio.thatNamesFilesOnTwo

/** `machine` is the route of the machine an ask's folders are on. */
type Where = { machine: string } | { machine: null } | { mixed: true }

/** The machines (by route; '' for an `ssh://` path naming none) and whether this computer, named by what is asked. */
type Named = { routes: Set<string>; local: boolean }

function namedIn(params: unknown, named: Named = { routes: new Set(), local: false }): Named {
  const look = (value: unknown, depth: number): void => {
    if (typeof value === 'string') {
      const route = machineRouteOfPath(value)
      const distribution = route === null && DRIVE.test(value) ? distributionOfDrivePath(value) : null
      if (route !== null) named.routes.add(route ?? '')
      else if (distribution) named.routes.add(distribution)
      else if (ABSOLUTE.test(value)) named.local = true
      return
    }
    if (depth > 2) return
    if (Array.isArray(value)) for (const entry of value) look(entry, depth + 1)
    else if (typeof value === 'object' && value !== null)
      for (const [member, entry] of Object.entries(value)) if (PATH_MEMBERS.has(member)) look(entry, depth + 1)
  }
  if (typeof params === 'object' && params !== null)
    for (const [member, value] of Object.entries(params)) if (PATH_MEMBERS.has(member)) look(value, 0)
  return named
}

function whereOf({ routes, local }: Named): Where {
  if (routes.size === 0) return { machine: null }
  const [route] = [...routes]
  if (routes.size > 1 || local || !route) return { mixed: true }
  return { machine: route }
}

/** Whether a paired device's grant is what this window holds there: on the desktop, or on a server that it carries. */
const paired = (route: string): boolean => pairedConnectionOf(route) !== null || route.startsWith('relay:')

/** The machine a route reaches, named as the window names it. */
function machineTargetOf(route: string): EnvironmentTarget {
  if (route.startsWith('ssh:')) return { route, name: copy.studio.paneStudio.theSSHMachine }
  if (route.startsWith('wsl:')) return { route, name: `WSL: ${route.slice('wsl:'.length)}` }
  const followed = followedEnvironmentTargets().find((target) => target.route === route)
  return { route, name: followed?.name ?? copy.studio.paneStudio.thePairedComputer }
}

/** Why a machine's server does not serve what a pane asks: it is older than this app. */
function outdatedWords(target: EnvironmentTarget): string {
  if (target.route.startsWith('ssh:')) return copy.studio.paneStudio.theBuildDogServerOnThat
  if (target.route.startsWith('wsl:')) return copy.studio.paneStudio.theBuildDogServerInThat
  return environmentStudioOutdated(target.name)
}

/** The machine an ask's folders are on, from the members that name one; this computer's for none. */
export function machineOfAsk(params: unknown): Where {
  return whereOf(namedIn(params))
}

/**
 * Ask `method` of the Studio whose machine the folders in `params` are on,
 * held to a capability its welcome must name (else `unserved`, in words).
 */
export function askStudioOfPaths<M extends StudioMethod>(
  method: M,
  params: StudioMethodParams<M>,
  capability: StudioCapability,
  unserved: string,
): Promise<StudioMethodResult<M>> {
  return askStudioWhere(machineOfAsk(params), method, params, capability, unserved)
}

/**
 * Ask `method` of the Studio on the machine `path` is on, whatever `params`
 * name: a pool lease given back or caught up names no folder, only the lease
 * that machine's pool handed out. Anything `params` names by path must be on
 * that machine too.
 */
export function askStudioAtPath<M extends StudioMethod>(
  path: string,
  method: M,
  params: StudioMethodParams<M>,
  capability: StudioCapability,
  unserved: string,
): Promise<StudioMethodResult<M>> {
  return askStudioWhere(whereOf(namedIn(params, namedIn({ path }))), method, params, capability, unserved)
}

async function askStudioWhere<M extends StudioMethod>(
  where: Where,
  method: M,
  params: StudioMethodParams<M>,
  capability: StudioCapability,
  unserved: string,
): Promise<StudioMethodResult<M>> {
  if ('mixed' in where) throw new Error(MIXED_MACHINES)
  if (where.machine === null) {
    const client = await windowStudioClient()
    if (!client.supports(capability)) throw new Error(unserved)
    return client.request(method, params)
  }
  const target = machineTargetOf(where.machine)
  return withEnvironmentStudio(
    target,
    async (client: StudioClient) => {
      if (!client.supports(capability)) throw new Error(outdatedWords(target))
      if (paired(target.route) && !studioGrantAllows(client.grant, method))
        throw new Error(copy.studio.paneStudio.thisPairingDoesNotReach(target.name))
      const spelling = paneSpellingOf(target.route, () => client.welcome.environment.driveMountRoot)
      if (!spelling) throw new Error(MIXED_MACHINES)
      const answer = await (client.request as (method: string, params: unknown) => Promise<unknown>)(
        method,
        machinePanePathsIn(spelling, params),
      )
      return machinePanePathsOut(spelling, answer) as StudioMethodResult<M>
    },
    { timeoutMs: REMOTE_GIT.has(method) ? REMOTE_GIT_ASK_MS : MACHINE_ASK_MS },
  )
}

/**
 * Follow a push topic about a folder on another machine (an SSH machine's
 * `ssh://<id>/…`, a paired desktop's `paired://<pairing>/…`) on that
 * machine's own Studio, over the connection that its chats use, kept open
 * while the follow lasts. `params` name the folder as this computer spells
 * it, and go there as that machine spells it. A stream replays nothing, so
 * `onReopen` is called each time the connection opens again after a drop:
 * whatever changed meanwhile was never pushed. A machine that does not serve
 * the topic, or whose pairing does not reach it, is followed silently: its
 * views read again when they are asked to, as they did before.
 */
export function followMachinePush<T extends StudioPushTopic>(input: {
  path: string
  topic: T
  params: StudioTopicParams<T>
  capability: StudioCapability
  onPayload: (payload: StudioTopicPayload<T>) => void
  onReopen: () => void
}): () => void {
  const route = machineRouteOfPath(input.path)
  if (!route) return () => undefined
  const hold = holdEnvironmentStudio(machineTargetOf(route))
  const stop = followOnHold(
    hold,
    (client) => {
      if (!client.supports(input.capability) || !studioGrantAllowsTopic(client.grant, input.topic)) return null
      const spelling = paneSpellingOf(route, () => client.welcome.environment.driveMountRoot)
      if (!spelling) return null
      return client.subscribe(input.topic, machinePanePathsIn(spelling, input.params), { onPayload: input.onPayload })
    },
    input.onReopen,
  )
  return () => {
    stop()
    hold.release()
  }
}
