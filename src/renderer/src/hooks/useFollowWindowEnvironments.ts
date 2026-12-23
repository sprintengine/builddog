import { useEffect } from 'react'

import { formatEnvironmentRoute, parseEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import { machineNameOfRoute } from '../components/panels/agentChat/paneChat'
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
import { openResident, useOpenResident, type OpenResident } from '../studio/residents'
import { useWorkspaceStore } from '../store/workspaceStore'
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
    const kind = parseEnvironmentRoute(view.route)?.kind // chat-locality-allow: a pairing is followed by its own link
    if (!kind || kind === 'tailnet' || kind === 'relay') continue
    targets.set(view.route, { route: view.route, name: machineNameOfRoute(view.route) })
  }
  return [...targets.values()]
}

/** The `relay:` route of the chat that the window shows, or null: the one paired container followed live. */
function shownRelayRoute(state: { activeChat: string | null; chatViews: readonly ChatView[] }): string | null {
  const route = state.chatViews.find((view) => view.key === state.activeChat)?.route ?? null
  return route?.startsWith('relay:') ? route : null
}

/** The computer of a paired desktop's agents, which the environment list leaves out, while one of their chats shows. */
const unlistedTargets = (resident: OpenResident | null): EnvironmentTarget[] =>
  resident?.through ? [{ route: resident.route, name: resident.name }] : []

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
  // The page of a long-lived agent shows its chat over whatever chat is behind it.
  const resident = useOpenResident()
  const shown = useWorkspaceStore(shownRelayRoute)
  const awake = resident?.route ?? shown
  const listed = keyOf([...environmentTargetsToFollow(environments, awake), ...unlistedTargets(resident)])
  useEffect(() => {
    if (!chatSourcesAvailable()) return
    // A page that reaches no other environment (a web tab) follows its own Studio's chats.
    followEnvironmentChats(
      environmentStudioAvailable()
        ? withRecordedTargets(
            environmentTargetsToFollow(
              currentEnvironments(),
              openResident()?.route ?? shownRelayRoute(useWorkspaceStore.getState()),
            ),
            [...windowEnvironmentTargets(useWorkspaceStore.getState()), ...unlistedTargets(openResident())],
          )
        : [WINDOW_STUDIO_TARGET],
    )
  }, [recorded, listed])
  // Which environment each route is, for the rows the window last read of it.
  useEffect(() => {
    if (!environmentStudioAvailable() || environments.length === 0) return
    knowEnvironments(
      environments.map((entry) => ({
        environmentId: entry.environmentId,
        routes: entry.routes.map((route) => formatEnvironmentRoute(route)),
      })),
    )
  }, [environments])
  useEffect(() => () => followEnvironmentChats([]), [])
}
