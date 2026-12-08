import { chatMemoryEnvironmentOf } from '../components/panels/agentChat/chatMemoryKeys'
import { forgetConversationViews } from '../components/panels/agentChat/conversationViewState'
import { composerDraftStore } from '../components/panels/agentChat/draftStore'
import { forgetForkedAttachments } from '../components/panels/agentChat/forkedAttachments'
import { windowEnvironmentChatSnapshots, type EnvironmentChatSnapshots } from './environmentChatSnapshots'
import { windowEnvironmentChatsCache, type EnvironmentChatsCache } from './environmentChatsCache'
import {
  appliedRemovals,
  FORGOTTEN_ENVIRONMENTS_KEY,
  forgottenEnvironments,
  markEnvironmentsForgotten,
  markRemovalsApplied,
} from './forgottenEnvironments'

// What this computer keeps of a machine's chats, and lets go of only when the
// machine is removed: an SSH machine forgotten, a container deleted, a desktop
// unpaired, whoever asked for it (Settings, the account menu, an agent's tool,
// another client on the protocol). The route's owner records the removal once
// it went, the shell names the Studios whose last route that was, and the
// Studio records it (`chat_view.forget`); every window runs the same removal
// as that event reaches it (`forgetRemovedMachine`). A machine missing from
// the environment list (a start before every machine has answered, a
// distribution turned off, a store that could not be read) keeps everything.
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
  // not-copy: this names the store in a console warning only, which no person reads in the app.
  settle('drafts and pending sends', () => composerDraftStore().getState().forgetChats(isGone))
  // not-copy: this names the store in a console warning only, which no person reads in the app.
  settle('conversation views', () => forgetConversationViews(isGone))
  // not-copy: this names the store in a console warning only, which no person reads in the app.
  settle("forks' pictures", () => forgetForkedAttachments(isGone))
}

/** A store kept on disk let go of: true once it has, false (and said) when it could not. */
async function clearKept(what: string, clear: () => unknown): Promise<boolean> {
  try {
    await clear()
    return true
  } catch (error) {
    console.warn(
      `[environment-data] could not let go of a removed machine's ${what}; it is tried again at the next start:`,
      error instanceof Error ? error.message : error,
    )
    return false
  }
}

/**
 * Let go of everything this computer keeps of these removed environments'
 * chats, in every store, and refuse it from now on in every window. The
 * refusal is recorded at once; the removal counts as applied, for one
 * environment, only once every store kept on disk has let go of it, so one
 * that could not is tried again when the Studio's kept removals are next
 * reconciled. Settles when that is known.
 */
export function forgetEnvironmentOwnedData(
  environmentIds: Iterable<string>,
  stores: EnvironmentOwnedStores = windowStores(),
  /** When the removal happened: the Studio's record of it, so every window stamps the same time. */
  at: number = Date.now(),
): Promise<void> {
  const ids = new Set(environmentIds)
  if (ids.size === 0) return Promise.resolve()
  // Recorded first, so a write racing the clear below is refused.
  markEnvironmentsForgotten(ids, at)
  forgetWindowMemory(ids)
  return Promise.all(
    [...ids].map(async (id) => {
      const cleared = await Promise.all([
        clearKept('last-known list', () => stores.cache?.forget(id, at)),
        clearKept('snapshots', () => stores.snapshots?.forget(id, at)),
      ])
      if (cleared.every(Boolean)) markRemovalsApplied([id], at)
    }),
  ).then(() => undefined)
}

/**
 * A machine removed (`chat_view.forgotten`), as the event reaches this window:
 * let go of everything kept of the chats of exactly the Studios it names,
 * those whose last route went. The shell decided that against every route;
 * this window's own list (empty in a window just opened, behind after two
 * removals) decides nothing.
 */
export function forgetRemovedMachine(
  removed: { environmentIds?: readonly string[]; createdAt: number },
  stores?: EnvironmentOwnedStores,
): Promise<void> {
  // The removal's time is the event's, the same in every window, not each window's clock.
  return forgetEnvironmentOwnedData(removed.environmentIds ?? [], stores, removed.createdAt)
}

/**
 * The removals the Studio keeps (its snapshot's `removedEnvironments`), as a
 * window starts or reconnects: one no window of this computer applied yet (a
 * machine removed while none was open) lets go of that Studio's chats now, at
 * the removal's time. One applied already is never applied again, so a
 * machine paired again since keeps what came after.
 */
export function reconcileRemovedEnvironments(
  removals: readonly { environmentId: string; removedAt: number }[],
  stores?: EnvironmentOwnedStores,
): Promise<void> {
  const applied = appliedRemovals()
  const pending: Promise<void>[] = []
  for (const { environmentId, removedAt } of removals) {
    if ((applied[environmentId] ?? -Infinity) >= removedAt) continue
    pending.push(forgetEnvironmentOwnedData([environmentId], stores, removedAt))
  }
  return Promise.all(pending).then(() => undefined)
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
