import { useEffect } from 'react'

import { formatEnvironmentRoute, parseEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import { paneChatOfRecord } from '../components/panels/agentChat/paneChat'
import { workspaceOfChatView } from '../store/windowChatViews'
import type { ChatView } from '../../../shared/chat-views'
import {
  WINDOW_STUDIO_TARGET,
  environmentTargetsToFollow,
  followEnvironmentChats,
  knowEnvironments,
  withRecordedTargets,
  type FollowedEnvironment,
} from '../studio/environmentChats'
import { chatSourcesAvailable, environmentStudioAvailable, type EnvironmentTarget } from '../studio/environmentStudio'
import { useWorkspaceStore, workspaceRegistryReady } from '../store/workspaceStore'
import { windowEnvironmentChatsCache } from '../studio/environmentChatsCache'
import { seedEnvironmentChatsOnce } from '../studio/environmentChatsSeed'
import type { Workspace } from '../../../shared/workspace'
import { currentEnvironments, useEnvironments } from './useEnvironments'

/**
 * The environments the window's views name, each once, by route
 * (`windowChatViews.ts`): a view of another environment's chat follows its
 * route whether or not the list holds it yet (a machine both paired and saved
 * over SSH, a WSL distribution the list does not say is running). A paired
 * desktop is reached only by its pairing, so its route is followed only when
 * the list holds it (`environmentTargetsToFollow`). A view keeps no name: the
 * machine's name is its record's, else its route.
 */
export function windowEnvironmentTargets(state: {
  workspaces: readonly Workspace[]
  chatViews: readonly ChatView[]
}): EnvironmentTarget[] {
  const targets = new Map<string, EnvironmentTarget>()
  for (const view of state.chatViews) {
    if (view.route === null || targets.has(view.route)) continue
    // A route that does not read (kept as its text) reaches nothing.
    const kind = parseEnvironmentRoute(view.route)?.kind
    if (!kind || kind === 'tailnet') continue
    const record = workspaceOfChatView(state, view)
    const name = record ? (paneChatOfRecord(record).environment?.name ?? view.route) : view.route
    targets.set(view.route, { route: view.route, name })
  }
  return [...targets.values()]
}

const keyOf = (targets: readonly FollowedEnvironment[]) =>
  targets.map((target) => `${target.route}\u0000${target.name}\u0000${target.resting ? 1 : 0}`).join('\u0001')

/**
 * Follow the chats of this window's own Studio and of every environment the list holds (`environmentChats.ts`),
 * for as long as it holds them, and of every environment this window still
 * keeps a copy of a chat of (until those copies go): their sessions join the
 * window's one list, and each draws its last-known rows until it answers; an
 * environment that leaves the list loses them. A web tab, which reaches no
 * other environment, follows none.
 */
export function useFollowWindowEnvironments(): void {
  const recorded = useWorkspaceStore((state) =>
    windowEnvironmentTargets(state)
      .map((target) => `${target.route}\u0000${target.name}`)
      .join('\u0001'),
  )
  const environments = useEnvironments()
  const listed = keyOf(environmentTargetsToFollow(environments))
  useEffect(() => {
    if (!chatSourcesAvailable()) return
    // A page that reaches no other environment (a web tab) follows its own Studio's chats.
    followEnvironmentChats(
      environmentStudioAvailable()
        ? withRecordedTargets(
            environmentTargetsToFollow(currentEnvironments()),
            windowEnvironmentTargets(useWorkspaceStore.getState()),
          )
        : [WINDOW_STUDIO_TARGET],
    )
  }, [recorded, listed])
  // Which environment each route is, for the rows the window last read of it:
  // seeded once from the window's own records of their chats, then drawn.
  useEffect(() => {
    if (!environmentStudioAvailable() || environments.length === 0) return
    const routes = new Map<string, string>()
    const entries = environments.map((entry) => {
      const formatted = entry.routes.map((route) => formatEnvironmentRoute(route))
      if (entry.environmentId) for (const route of formatted) routes.set(route, entry.environmentId)
      return { environmentId: entry.environmentId, routes: formatted }
    })
    let current = true
    void seedEnvironmentChatsOnce({
      ready: workspaceRegistryReady,
      workspaces: () => useWorkspaceStore.getState().workspaces,
      idOfRoute: (route) => routes.get(route) ?? null,
      cache: windowEnvironmentChatsCache(),
    }).finally(() => {
      if (current) knowEnvironments(entries)
    })
    return () => {
      current = false
    }
  }, [environments])
  useEffect(() => () => followEnvironmentChats([]), [])
}
