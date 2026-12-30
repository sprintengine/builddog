import {
  formatEnvironmentRoute,
  parseEnvironmentRoute,
} from '../../../../../../packages/studio-protocol/src/environment'
import type { StudioContainerChat } from '../../../../../../packages/studio-protocol/src/environment-access'
import type { EnvironmentEntry } from '../../../../../shared/environments'
import { copy as appCopy } from '../../../../../shared/copy'
import type { Workspace } from '../../../../../shared/workspace'
import type { ChatView } from '../../../../../shared/chat-views'
import { environmentIdsOf } from '../../../../../shared/environment-keys'
import { currentEnvironments, retryEnvironmentRoute } from '../../../hooks/useEnvironments'
import { meshWorkspaceOf, tailnetScopesOfGrant } from '../../../studio/environmentDiscovery'
import {
  environmentResting,
  followedEnvironmentChats,
  followedEnvironmentTargets,
  type EnvironmentChatSource,
  type EnvironmentChatsSnapshot,
  type EnvironmentRows,
} from '../../../studio/environmentChats'
import { chatSourcesAvailable, pairedConnectionOf, WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import { isResidentsEnvironment } from '../../../studio/residents'
import { publishRemoteConversationList } from './remoteConversationFacts'
import {
  chatManageOf,
  chatLayersByAddress,
  environmentChatKey,
  environmentChatRows,
  openSpecOfConversation,
  type EnvironmentChatSourceView,
  type RemoteBrowseEntry,
  type RemoteConversation,
  type RemoteSessionOpenSpec,
} from './remoteSessionsModel'

// Every followed environment's chats, as rows by address, read now from what
// each environment's source holds (`environmentChats.ts`), the environment
// list and this window's records. The sidebar draws
// them; a chat link and the palette find a chat in the same rows, whether or
// not the sidebar is drawn.

/** One environment's rows, as the sidebar reads them. */
function browseEntryOf(snapshot: EnvironmentChatsSnapshot): RemoteBrowseEntry {
  const { rows } = snapshot
  const { browse, chatRecord } = rows
  return {
    browse: browse
      ? {
          connectionId: snapshot.route,
          reachable: browse.reachable,
          unreachableReason: browse.unreachableReason,
          unauthorized: browse.unauthorized,
          scopes: tailnetScopesOfGrant(browse.grantScopes),
          workspaces: browse.workspaces,
          gaps: browse.gaps,
          ...(browse.chatRecord ? { chatRecord: browse.chatRecord } : {}),
        }
      : null,
    loading: rows.loading,
    error: rows.error,
    at: rows.at,
    ...(rows.browseAskedAt !== undefined ? { browseAskedAt: rows.browseAskedAt } : {}),
    ...(rows.conversations ? { conversations: rows.conversations } : {}),
    ...(rows.projects ? { projects: rows.projects } : {}),
    ...(rows.projectsHeard ? { projectsHeard: true as const } : {}),
    ...(chatRecord ? { lifecycle: chatRecord.lifecycle, manage: chatManageOf(chatRecord) } : {}),
    ...(rows.access !== undefined ? { access: rows.access } : {}),
    ...(rows.listedAt !== undefined ? { listedAt: rows.listedAt } : {}),
    ...(rows.listFailure !== undefined ? { listFailure: rows.listFailure } : {}),
    ...(rows.away ? { away: true as const } : {}),
  }
}

// Each source's view and the rows it was made of, so a snapshot that moved only
// the sessions, or how current they are, hands the rows the same view.
const made = new WeakMap<EnvironmentChatSource, { rows: EnvironmentRows; view: EnvironmentChatSourceView }>()

/**
 * A resting chat container's rows, as the paired desktop that made it lists
 * them (`containerChats.list`): its one chat, and what this device may do
 * there as that desktop's list said. A running container's rows are live on
 * that desktop, so they are drawn as current.
 */
function containerEntryOf(chat: StudioContainerChat, via: EnvironmentChatsSnapshot): RemoteBrowseEntry {
  const grantScopes = via.rows.browse?.grantScopes ?? []
  return {
    browse: {
      connectionId: via.route,
      reachable: true,
      unreachableReason: null,
      unauthorized: false,
      scopes: tailnetScopesOfGrant(grantScopes),
      workspaces: chat.workspace ? meshWorkspaceOf(chat.workspace) : [],
      gaps: [],
    },
    loading: false,
    error: null,
    at: chat.readAt,
    conversations: [...chat.conversations],
    ...(via.rows.access !== undefined ? { access: via.rows.access } : {}),
    listedAt: chat.readAt,
  }
}

// A resting container's view for the listed chat it was made of.
const madeOfContainer = new WeakMap<StudioContainerChat, EnvironmentChatSourceView>()
// The container ids already asked about, so an unlisted one asks its desktop's route once.
const nudged = new Set<string>()

/** Each paired desktop's chat containers, by environment id, with the snapshot that listed them. */
function listedContainers(): Map<string, { chat: StudioContainerChat; via: EnvironmentChatsSnapshot }> {
  const listed = new Map<string, { chat: StudioContainerChat; via: EnvironmentChatsSnapshot }>()
  for (const source of followedEnvironmentChats()) {
    const via = source.snapshot()
    for (const chat of via.rows.containerChats ?? []) listed.set(chat.environmentId, { chat, via })
  }
  return listed
}

/** A container that a paired desktop lists, and this desktop's environment list does not yet: it asks that desktop again. */
function nudgeUnlisted(listed: ReadonlyMap<string, { via: EnvironmentChatsSnapshot }>): void {
  if (listed.size === 0) return
  const known = new Set(currentEnvironments().map((entry) => entry.environmentId))
  for (const [id, { via }] of listed) {
    if (known.has(id) || nudged.has(id)) continue
    nudged.add(id)
    void retryEnvironmentRoute(via.route)
  }
}

/**
 * Each followed environment's rows now, in the order the window follows them,
 * the window's own Studio's included.
 */
export function environmentChatSourceViews(): EnvironmentChatSourceView[] {
  // A host without the bridge (partial test harnesses, narrower preloads)
  // follows no environment.
  if (!chatSourcesAvailable()) return []
  const targets = followedEnvironmentTargets()
  const containers = listedContainers()
  nudgeUnlisted(containers)
  const views = followedEnvironmentChats().map((source, index) => {
    const snapshot = source.snapshot()
    const live = !environmentResting(source.route)
    const route = live ? null : parseEnvironmentRoute(source.route)
    const container = route?.kind === 'relay' ? containers.get(route.environment) : undefined
    // What the environment is called can arrive after its first view was made.
    const machineName = targets[index]?.name ?? source.route
    if (container) {
      const known = madeOfContainer.get(container.chat)
      if (known && known.route === source.route && known.machineName === machineName) return known
      const view: EnvironmentChatSourceView = {
        route: source.route,
        machineName,
        environmentId: container.chat.environmentId,
        connectionId: null,
        live: !container.chat.stopped,
        entry: containerEntryOf(container.chat, container.via),
      }
      madeOfContainer.set(container.chat, view)
      return view
    }
    const known = made.get(source)
    let view = known?.rows === snapshot.rows ? known.view : null
    if (
      !view ||
      view.live !== live ||
      view.machineName !== machineName ||
      view.environmentId !== snapshot.environmentId
    ) {
      const connectionId = pairedConnectionOf(source.route) // chat-locality-allow: a paired row's calls go over its pairing
      view = {
        route: source.route,
        machineName,
        environmentId: snapshot.environmentId,
        connectionId,
        live,
        entry: browseEntryOf(snapshot),
      }
      made.set(source, { rows: snapshot.rows, view })
      // The tabs of panes open on a paired desktop's chats read its list.
      if (connectionId && snapshot.rows.conversations)
        publishRemoteConversationList(connectionId, snapshot.rows.conversations)
    }
    return view
  })
  // The long-lived agents' chats are on their own page and in no other list: a
  // paired desktop's by what that desktop says, and this one's by its own mark.
  return withoutResidents(
    views.filter((view) => !isResidentsEnvironment(view.environmentId)),
    currentEnvironments(),
  )
}

/**
 * The views without the container that this desktop's long-lived agents share,
 * as its environment list marks it. Their chats are on a page of their own and
 * in no list, also while the agents are off.
 */
export function withoutResidents(
  views: EnvironmentChatSourceView[],
  environments: readonly EnvironmentEntry[],
): EnvironmentChatSourceView[] {
  const agents = new Set(
    environments
      .filter((entry) => entry.chatContainer?.residents)
      .flatMap((entry) => entry.routes.map(formatEnvironmentRoute)),
  )
  return agents.size === 0 ? views : views.filter((view) => !agents.has(view.route))
}

/**
 * The environment id a route's rows are keyed by: its own Studio's, once it
 * has said it, else the environment list's.
 */
export function environmentIdOfRoute(
  environments: readonly EnvironmentEntry[],
  sources: readonly Pick<EnvironmentChatSourceView, 'route' | 'environmentId'>[],
): (route: string) => string | null {
  const ids = new Map<string, string>()
  for (const entry of environments)
    if (entry.environmentId)
      for (const route of entry.routes) ids.set(formatEnvironmentRoute(route), entry.environmentId)
  for (const source of sources) if (source.environmentId) ids.set(source.route, source.environmentId)
  return (route: string) => ids.get(route) ?? null
}

/**
 * Every followed environment's chats now, by address, this computer's
 * included, each other environment's with the layer of this desktop's windows
 * that shows it, if one does.
 */
export function environmentChatsNow(
  windows: {
    workspaces: readonly Workspace[]
    chatViews: readonly ChatView[]
    ownEnvironmentId?: string | null
  },
  /** The chats each has settled instead (`environmentChatRows`' `settled`). */
  settled = false,
): RemoteConversation[] {
  const sources = environmentChatSourceViews()
  const environments = currentEnvironments()
  const layers = chatLayersByAddress(windows, environmentIdOfRoute(environments, sources))
  return environmentChatRows({ sources, environments, layers, settled })
}

/** The layer of this desktop's windows that shows the chat at an address: its pane is drawn under that id. */
export function layerOfAddress(
  windows: Parameters<typeof environmentChatsNow>[0],
  address: { environmentId: string | null; chatId: string },
): string | null {
  const environments = currentEnvironments()
  const { environmentId, chatId } = address
  if (environmentId === null || environmentIdsOf(environments)?.local === environmentId) return chatId
  const layers = chatLayersByAddress(windows, environmentIdOfRoute(environments, environmentChatSourceViews()))
  return layers.get(environmentChatKey(environmentId, '', chatId)) ?? null
}

/**
 * Resolves once this computer's own Studio has answered the window's first
 * read of its chats, or `within` ms have passed, or it is not followed: a link
 * that launched the app is looked for among the chats it lists, not among
 * none yet.
 */
export function windowChatsRead(within = 5_000): Promise<void> {
  const source = followedEnvironmentChats().find((candidate) => candidate.route === WINDOW_STUDIO_ROUTE)
  if (!source || source.snapshot().rows.at !== null) return Promise.resolve()
  return new Promise((resolve) => {
    let stop: () => void = () => {}
    const done = () => {
      clearTimeout(timer)
      stop()
      resolve()
    }
    const timer = setTimeout(done, within)
    stop = source.watch(() => {
      if (source.snapshot().rows.at !== null) done()
    })
  })
}

/**
 * The chat that the environment at `route` lists under `chatId`, as its row:
 * what a door that runs there names. Its rows are matched by the route, or by
 * the environment's id where the route that the rows were read over differs.
 */
export function chatOnRoute(
  rows: readonly RemoteConversation[],
  route: string,
  environmentId: string | null,
  chatId: string,
): RemoteConversation | null {
  return (
    rows.find(
      (row) =>
        row.workspaceId === chatId &&
        (row.route === route || (environmentId !== null && row.environmentId === environmentId)),
    ) ?? null
  )
}

/** Another environment's chat a link can open. */
export type EnvironmentChatTarget = {
  environmentId: string | null
  machineName: string
  /** What opening it asks: by its address, on the link's agent when it is listed. */
  spec: RemoteSessionOpenSpec
}

/**
 * The chats a link names among other environments' rows: the one at its
 * address, or, for a link that names no environment, each environment's chat
 * of that id (one per environment, however many routes reach it).
 */
export function chatsAtAddress(
  rows: readonly RemoteConversation[],
  link: { environmentId: string | null; chatId: string; agentId: string | null },
): EnvironmentChatTarget[] {
  const found: EnvironmentChatTarget[] = []
  const seen = new Set<string>()
  for (const row of rows) {
    if (row.workspaceId !== link.chatId) continue
    if (link.environmentId !== null && row.environmentId !== link.environmentId) continue
    const key = row.environmentId ? `id:${row.environmentId}` : `route:${row.route}`
    if (seen.has(key)) continue
    seen.add(key)
    found.push({
      environmentId: row.environmentId,
      machineName: row.machineName,
      spec: openSpecOfConversation(row, link.agentId),
    })
  }
  return found
}

/**
 * How a link opens another machine's chat a window here holds a view of at its
 * address: by that address, as its row opens it (the chat's snooze is spent),
 * on the link's agent. Its row, when its machine lists it now, says its title
 * and snooze; one whose machine is away opens from the view alone. Null when
 * no window holds a view at the address.
 */
export function heldChatOpenSpec(
  views: readonly Pick<ChatView, 'route' | 'environmentId' | 'chatId'>[],
  rows: readonly RemoteConversation[],
  address: { environmentId: string; chatId: string },
  agentId: string | null,
  machineNameOf: (route: string) => string,
): RemoteSessionOpenSpec | null {
  const held = views.find(
    (view) => view.route !== null && view.environmentId === address.environmentId && view.chatId === address.chatId,
  )
  if (!held?.route) return null
  const row = rows.find(
    (candidate) => candidate.environmentId === address.environmentId && candidate.workspaceId === address.chatId,
  )
  if (row) return openSpecOfConversation(row, agentId)
  return {
    route: held.route,
    machineName: machineNameOf(held.route),
    chatId: held.chatId,
    environmentId: held.environmentId,
    // Its machine has never listed it here: its tab is named as a chat with no list names one.
    agent: agentId
      ? { agentId, sessionId: '', title: appCopy.workspace.otherMachines.remoteSessionsModel.conversation, cli: null }
      : null,
    ...(agentId ? { agentAsked: true } : {}),
    title: held.chatId,
    workspaceName: null,
    workspaceRoot: null,
    repository: null,
  }
}
