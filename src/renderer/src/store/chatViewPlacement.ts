import { formatEnvironmentRoute, type EnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type { EnvironmentEntry } from '../../../shared/environments'
import type { ChatView } from '../../../shared/chat-views'
import { currentEnvironments, watchEnvironments } from '../hooks/useEnvironments'
import { useWorkspaceStore, workspaceRegistryReady } from './workspaceStore'
import { workspaceSyncClient } from './workspaceSyncClient'
import { environmentsRemovedWith, forgetEnvironmentOwnedData } from '../studio/environmentOwnedData'

/**
 * The places a window asks the registry to make: for each route a view waits
 * on (a chat of a machine that had not said its id when its view was made),
 * the id the environment list now names it by. Each pair once.
 */
export function chatViewPlacements(
  views: readonly Pick<ChatView, 'route' | 'environmentId'>[],
  environments: readonly Pick<EnvironmentEntry, 'environmentId' | 'routes'>[],
): { route: string; environmentId: string }[] {
  const waiting = new Set<string>()
  for (const view of views) if (view.environmentId === null && view.route !== null) waiting.add(view.route)
  if (waiting.size === 0) return []
  const placements: { route: string; environmentId: string }[] = []
  for (const entry of environments) {
    if (!entry.environmentId) continue
    for (const route of entry.routes.map((each) => formatEnvironmentRoute(each))) {
      if (!waiting.has(route)) continue
      waiting.delete(route)
      placements.push({ route, environmentId: entry.environmentId })
    }
  }
  return placements
}

/**
 * Place the window's waiting views as their routes learn an id
 * (`chat_view.place`): once the registry is read, and again whenever the
 * views or the environment list change. Sent only when a view waits, since a
 * place always answers with an event. A place that did not go is asked again
 * on the next change. Forgetting a route is never done here: a route leaving
 * the list keeps its views (only Settings' forget, unpair and WSL off do).
 */
export function followChatViewPlacement(): () => void {
  let stopped = false
  const stops: (() => void)[] = []
  const asked = new Set<string>()
  const run = () => {
    if (stopped) return
    for (const placement of chatViewPlacements(useWorkspaceStore.getState().chatViews, currentEnvironments())) {
      const sent = `${placement.route}\u0000${placement.environmentId}`
      if (asked.has(sent)) continue
      asked.add(sent)
      workspaceSyncClient
        .dispatchPlaceChatViews(placement.route, placement.environmentId)
        .catch(() => undefined)
        .finally(() => asked.delete(sent))
    }
  }
  void workspaceRegistryReady.then(() => {
    if (stopped) return
    let views = useWorkspaceStore.getState().chatViews
    stops.push(
      useWorkspaceStore.subscribe((state) => {
        if (state.chatViews === views) return
        views = state.chatViews
        run()
      }),
      watchEnvironments(run),
    )
    run()
  })
  return () => {
    stopped = true
    for (const each of stops.splice(0)) each()
  }
}

/**
 * A machine the person puts away (Settings: an SSH machine forgotten, a
 * container deleted, a paired desktop revoked). Begun before the removal is
 * asked for: the environments its chats are in are named now, while the
 * window's list still holds it, since the list may have dropped it by the time
 * the removal answers. `removed()`, once the removal went, lets go of
 * everything this computer keeps of those chats (`environmentOwnedData.ts`)
 * and of every view of them in the windows (`chat_view.forget`). Only these
 * gestures forget; a route that drops off the environment list keeps its views
 * and their memory, and so does a WSL distribution turned off.
 */
export function beginMachineRemoval(route: EnvironmentRoute): { removed(): void } {
  const formatted = formatEnvironmentRoute(route)
  const named = () => environmentsRemovedWith(formatted, useWorkspaceStore.getState().chatViews, currentEnvironments())
  const before = named()
  return {
    removed: () => {
      forgetEnvironmentOwnedData(new Set([...before, ...named()]))
      void workspaceSyncClient.dispatchForgetChatViews(formatted).catch(() => undefined)
    },
  }
}
