import { formatEnvironmentRoute, type EnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type { ChatView } from '../../../shared/chat-views'
import type { EnvironmentEntry } from '../../../shared/environments'
import { chatMemoryEnvironmentOf } from '../components/panels/agentChat/chatMemoryKeys'
import { forgetConversationViews } from '../components/panels/agentChat/conversationViewState'
import { composerDraftStore } from '../components/panels/agentChat/draftStore'
import { forgetForkedAttachments } from '../components/panels/agentChat/forkedAttachments'
import { windowEnvironmentChatSnapshots, type EnvironmentChatSnapshots } from './environmentChatSnapshots'
import { windowEnvironmentChatsCache, type EnvironmentChatsCache } from './environmentChatsCache'
import { FORGOTTEN_ENVIRONMENTS_KEY, forgottenEnvironments, markEnvironmentsForgotten } from './forgottenEnvironments'

// What this computer keeps of a machine's chats, and lets go of only when the
// machine is removed: an SSH machine forgotten, a container deleted, a desktop
// unpaired, whoever asked for it (Settings, the account menu, an agent's tool,
// another client on the protocol). The route's owner records the removal once
// it went (`chat_view.forget`, naming the Studios the route reached as its
// record said before), and every window runs the same removal as that event
// reaches it (`forgetRemovedMachine`). A machine missing from the environment
// list (a start before every machine has answered, a distribution turned off,
// a store that could not be read) keeps everything.
//
// Every store keyed by a chat's address goes, for that machine only, each on
// its own so one that fails leaves the others to finish:
// - in this window's memory: its agents' drafts and pending sends, how each
//   conversation was left, the pictures handed to a fork's composer;
// - shared by every window: the last-known list and the chats' snapshots.
// The removal is recorded where every window reads it
// (`forgottenEnvironments.ts`): every window refuses to write any of it again,
// and the others let go of their own memory of it when the record changes.

/** The stores a window lets go of a machine's chats from. */
export type EnvironmentOwnedStores = {
  cache: EnvironmentChatsCache | null
  snapshots: EnvironmentChatSnapshots | null
}

const windowStores = (): EnvironmentOwnedStores => ({
  cache: windowEnvironmentChatsCache(),
  snapshots: windowEnvironmentChatSnapshots(),
})

function settle(what: string, clear: () => unknown): void {
  const failed = (error: unknown) =>
    console.warn(
      `[environment-data] could not let go of a removed machine's ${what}:`,
      error instanceof Error ? error.message : error,
    )
  try {
    const done = clear()
    if (done instanceof Promise) done.catch(failed)
  } catch (error) {
    failed(error)
  }
}

/** This window's own memory of the chats of these environments: drafts, pending sends, views, forks' pictures. */
function forgetWindowMemory(environmentIds: ReadonlySet<string>): void {
  if (environmentIds.size === 0) return
  const isGone = (key: string) => {
    const environmentId = chatMemoryEnvironmentOf(key)
    return environmentId !== null && environmentIds.has(environmentId)
  }
  settle('drafts and pending sends', () => composerDraftStore().getState().forgetChats(isGone))
  settle('conversation views', () => forgetConversationViews(isGone))
  settle("forks' pictures", () => forgetForkedAttachments(isGone))
}

/**
 * Let go of everything this computer keeps of these removed environments'
 * chats, in every store, and refuse it from now on in every window.
 */
export function forgetEnvironmentOwnedData(
  environmentIds: Iterable<string>,
  stores: EnvironmentOwnedStores = windowStores(),
): void {
  const ids = new Set(environmentIds)
  if (ids.size === 0) return
  // Recorded first, so a write racing the clear below is refused.
  markEnvironmentsForgotten(ids, Date.now())
  forgetWindowMemory(ids)
  for (const id of ids) {
    settle('last-known list', () => stores.cache?.forget(id))
    settle('snapshots', () => stores.snapshots?.forget(id))
  }
}

/**
 * The environments a route removed takes with it: those its owner named
 * before the removal, and those this window's views of its chats and the
 * environment list name it by, less any another route still reaches, whose
 * chats are still there.
 */
export function environmentsRemovedWith(
  route: string,
  views: readonly Pick<ChatView, 'route' | 'environmentId'>[],
  environments: readonly Pick<EnvironmentEntry, 'environmentId' | 'routes'>[],
  named: Iterable<string> = [],
): Set<string> {
  const ids = new Set<string>(named)
  for (const view of views) if (view.route === route && view.environmentId) ids.add(view.environmentId)
  const reachedElsewhere = new Set<string>()
  for (const entry of environments) {
    if (!entry.environmentId) continue
    const routes = entry.routes.map((each: EnvironmentRoute) => formatEnvironmentRoute(each))
    if (routes.includes(route)) ids.add(entry.environmentId)
    if (routes.some((each) => each !== route)) reachedElsewhere.add(entry.environmentId)
  }
  for (const id of reachedElsewhere) ids.delete(id)
  return ids
}

/**
 * A machine removed (`chat_view.forgotten`), as the event reaches this window
 * and before its views go: let go of everything kept of the chats of the
 * environments it took (`environmentsRemovedWith`).
 */
export function forgetRemovedMachine(
  removed: { route: string; environmentIds?: readonly string[] },
  views: readonly Pick<ChatView, 'route' | 'environmentId'>[],
  environments: readonly Pick<EnvironmentEntry, 'environmentId' | 'routes'>[],
  stores?: EnvironmentOwnedStores,
): void {
  forgetEnvironmentOwnedData(
    environmentsRemovedWith(removed.route, views, environments, removed.environmentIds ?? []),
    stores,
  )
}

/**
 * Let go of this window's memory of a machine another window removed, as the
 * shared record of removals changes. Returns the unsubscriber.
 */
export function followForgottenEnvironments(): () => void {
  if (typeof window === 'undefined') return () => undefined
  let seen = forgottenEnvironments()
  const onStorage = (event: Event) => {
    if ((event as StorageEvent).key !== FORGOTTEN_ENVIRONMENTS_KEY) return
    const now = forgottenEnvironments()
    const removed = new Set(Object.keys(now).filter((id) => now[id] !== seen[id]))
    seen = now
    forgetWindowMemory(removed)
  }
  window.addEventListener('storage', onStorage)
  return () => window.removeEventListener('storage', onStorage)
}
