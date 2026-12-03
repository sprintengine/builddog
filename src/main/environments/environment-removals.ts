import { randomUUID } from 'node:crypto'

import {
  formatEnvironmentRoute,
  isEnvironmentId,
  type EnvironmentRoute,
} from '../../../packages/studio-protocol/src/environment'
import type { EnvironmentRegistry } from './environment-registry'

// A machine's route removed on purpose (an SSH machine forgotten, a container
// deleted, a pairing undone), whoever asked for it, decided here: the shell
// keeps the environment registry, the one place every route to every Studio
// is known. A Studio whose LAST route went takes what every window keeps of
// its chats with it (drafts, pending sends, view memory, last-known lists,
// snapshots); one another route still reaches keeps all of it. The windows
// clear exactly the Studios named here and never judge it from their own
// list, which may be empty (a window just opened) or behind (two removals
// before it is read again).

/** One removal as the Studio records it (`chat_view.forget`). */
export type EnvironmentRemoval = {
  /** Names this removal, so a delivery tried again is recorded once. */
  removalId: string
  /** The route removed (`formatEnvironmentRoute`). */
  route: string
  /** The Studios whose last route this was. */
  environmentIds: string[]
}

export type EnvironmentRemovals = {
  /**
   * A route went. `recorded` is the Studio the route's own record named
   * before the removal (null when it never said).
   */
  removed(route: EnvironmentRoute, recorded: string | null): void
}

export function createEnvironmentRemovals(deps: {
  environments: Pick<EnvironmentRegistry, 'list' | 'rememberedEnvironmentOfRoute'>
  /** Hand the removal to the Studio's registry, which records it for every window. */
  deliver(removal: EnvironmentRemoval): Promise<unknown>
  log?(message: string): void
}): EnvironmentRemovals {
  // Routes removed that the list may still name: an owner's list is read
  // again on its own beat, so a second removal can come before the first is
  // gone from it. Dropped once the list no longer names them.
  const gone = new Set<string>()

  function lastRouteGone(candidates: Iterable<string>): string[] {
    const listed = deps.environments.list()
    // Another route the list names, not itself removed, still reaches it.
    const reachedElsewhere = (id: string) =>
      listed.some(
        (entry) => entry.environmentId === id && entry.routes.some((route) => !gone.has(formatEnvironmentRoute(route))),
      )
    return [...new Set(candidates)].filter((id) => isEnvironmentId(id) && !reachedElsewhere(id))
  }

  return {
    removed(route, recorded) {
      const key = formatEnvironmentRoute(route)
      for (const earlier of [...gone]) {
        const listed = deps.environments
          .list()
          .some((entry) => entry.routes.some((each) => formatEnvironmentRoute(each) === earlier))
        if (!listed) gone.delete(earlier)
      }
      gone.add(key)
      const removal: EnvironmentRemoval = {
        removalId: randomUUID(),
        route: key,
        // The record's own word, else what the registry remembers the route answered as.
        environmentIds: lastRouteGone(
          [recorded, deps.environments.rememberedEnvironmentOfRoute(route)].filter(
            (id): id is string => typeof id === 'string',
          ),
        ),
      }
      void deps.deliver(removal).catch((error: unknown) => {
        deps.log?.(
          `Could not record that ${key} was removed: ${error instanceof Error ? error.message : String(error)}`,
        )
      })
    },
  }
}
