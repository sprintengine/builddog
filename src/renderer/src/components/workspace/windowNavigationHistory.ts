// A window's Back and Forward: where the window is (the page and the sidebar
// beside it), the history of where it has been, and stepping back to one of
// those places. The stack itself is `utils/workspaceNavigationHistory.ts`;
// this is the window's side of it, kept out of WorkspaceManager so the step and
// the restore can be driven against the real store in a test.
//
// The rule (owner, 2026-12-03): one history entry holds the sidebar and the
// page together, so Back always restores both. Before, an entry named only the
// page: Back after Extensions brought the chat back and left the sidebar on the
// Extensions drawer.

import { useCallback, useEffect, useRef } from 'react'
import { getRendererHost } from '../../modules'
import { SETTINGS_SURFACE_ID, USAGE_SURFACE_ID, type SidebarSection } from '../../store/slices/settingsSlice'
import { EXTENSIONS_HOME_SURFACE_ID } from './extensionsDrawer'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { settingsPageView } from '../settings/settingsSections'
import { restoreBoardLocation } from '../panels/agentChat/subagentViewStack'
import {
  EMPTY_WORKSPACE_NAVIGATION_HISTORY,
  newChatNavEntry,
  recordNavigationVisit,
  sameNavLocation,
  stepNavigationHistory,
  type NavHistoryEntry,
  type WorkspaceNavigationHistory,
} from '../../utils/workspaceNavigationHistory'

export interface WindowNavLocationInput {
  /** The door on screen, when it resolves to a surface the window mounts. */
  readonly surfaceId: string | null
  /** The view that door is standing on, for a door with views. */
  readonly surfaceView: string | null
  readonly newChatOpen: boolean
  /** The window's chat, under any door or New chat. */
  readonly workspaceId: string | null
  /** The workflow board the chat shows in its place, where it shows one (`boardLocation`). */
  readonly workspaceView?: string | null
  readonly sidebar: SidebarSection
}

/**
 * The window's current location. A door takes precedence over the workspace
 * it overlays (the door is what you are looking at), then New chat over its
 * workspace for the same reason, so opening or leaving either is itself a
 * visit. Null only before anything is active.
 */
export function windowNavLocation(input: WindowNavLocationInput): NavHistoryEntry | null {
  const { sidebar } = input
  if (input.surfaceId) {
    // The view is part of the location for a door that has views: an entry
    // that named only the door could not step back into the others.
    return { kind: 'surface', id: input.surfaceId, ...(input.surfaceView ? { view: input.surfaceView } : {}), sidebar }
  }
  if (input.newChatOpen) return newChatNavEntry(sidebar)
  if (input.workspaceId)
    return {
      kind: 'workspace',
      id: input.workspaceId,
      ...(input.workspaceView ? { view: input.workspaceView } : {}),
      sidebar,
    }
  return null
}

/**
 * The view of the open door, as history names it. Settings' view is its
 * section, which the store holds (the page writes it back as the person moves
 * between sections), so the location and the page change in one render; every
 * other door publishes its own view (`surfaceView.ts`).
 */
export function navSurfaceView(input: {
  readonly surfaceId: string | null
  readonly publishedView: string | null
  readonly settingsSection: string | null
}): string | null {
  if (input.surfaceId === SETTINGS_SURFACE_ID) return settingsPageView(input.settingsSection)
  return input.publishedView
}

/**
 * Whether Back or Forward may step to a door's entry. The app's own pages (the
 * Extensions home, Settings and Usage) resolve from the app, never from the
 * registry, so they are always there; a module's door must still be
 * registered and its module on.
 */
export function surfaceEntryReachable(
  surfaceId: string,
  getSurface: (id: string) => { readonly moduleId: string } | undefined,
  moduleEnabled: (moduleId: string) => boolean,
): boolean {
  if (surfaceId === EXTENSIONS_HOME_SURFACE_ID || surfaceId === SETTINGS_SURFACE_ID || surfaceId === USAGE_SURFACE_ID) {
    return true
  }
  const surface = getSurface(surfaceId)
  return surface !== undefined && moduleEnabled(surface.moduleId)
}

/**
 * Records every change of `location`, whatever caused it (a sidebar click, the
 * palette, a switch command, opening a door, a sync event), and returns the
 * step Back and Forward take. Pass a memoised location: the effect runs when
 * its identity changes.
 *
 * The step moves the cursor onto the entry it returns BEFORE the caller
 * restores it, so the recording effect then finds the restored location
 * already at the cursor and does not push it again. The entry the window is
 * already showing is never a step's destination.
 */
export function useWindowNavigationHistory(
  location: NavHistoryEntry | null,
): (direction: -1 | 1, isReachable: (entry: NavHistoryEntry) => boolean) => NavHistoryEntry | null {
  const historyRef = useRef<WorkspaceNavigationHistory>(EMPTY_WORKSPACE_NAVIGATION_HISTORY)
  const locationRef = useRef(location)
  locationRef.current = location

  useEffect(() => {
    if (!location) return
    historyRef.current = recordNavigationVisit(historyRef.current, location)
  }, [location])

  return useCallback((direction, isReachable) => {
    const here = locationRef.current
    const step = stepNavigationHistory(
      historyRef.current,
      direction,
      (entry) => !sameNavLocation(here, entry) && isReachable(entry),
    )
    if (!step) return null
    historyRef.current = step.history
    return step.entry
  }, [])
}

export interface ShowNavLocationDeps {
  readonly windowId: string
  /** Reopen New chat on the draft it parked. */
  readonly openNewChat: () => void
  /** Park New chat, when it is open, without throwing its draft away. */
  readonly parkNewChat: () => void
}

/**
 * Put the window back where `entry` was: the page and the sidebar together,
 * in one render, so none shows the restored page beside the sidebar being
 * left. For a chat or a door the sidebar is written in the same store change
 * as the page (the actions' `sidebarSection` target); New chat's own state is
 * the component's, so there the two writes are batched into the one render.
 */
export function showNavLocation(entry: NavHistoryEntry, deps: ShowNavLocationDeps): void {
  const store = useWorkspaceStore.getState()
  if (entry.kind === 'new-chat') {
    // Reopen on the parked draft (it closes any door itself). Opening New chat
    // shows the chats; an entry visited beside another sidebar says so, and
    // both writes land in the one render React batches them into.
    deps.openNewChat()
    if (useWorkspaceStore.getState().sidebarSection !== entry.sidebar) store.setSidebarSection(entry.sidebar)
    return
  }
  // Stepping off New chat parks it — explicitly, because Back to the very
  // workspace it sits over changes no workspace id and would otherwise leave
  // the panel showing.
  deps.parkNewChat()
  const target = { sidebarSection: entry.sidebar }
  if (entry.kind === 'workspace') {
    // Activating a workspace clears any open door as a side effect. The chat
    // goes back onto the board it showed then, or off any board.
    store.setActiveWorkspaceForWindow(deps.windowId, entry.id, target)
    restoreBoardLocation(entry.id, entry.view ?? null)
    return
  }
  if (entry.id === SETTINGS_SURFACE_ID) {
    // The Settings page's view is its section, held in the store: the page and
    // the section it was on come back in one change.
    store.openSettingsOverlay({ initialTab: entry.view ?? null }, target)
    return
  }
  const surface = getRendererHost().getGlobalSurface(entry.id)
  const view = entry.view ? surface?.views?.find((candidate) => candidate.id === entry.view) : undefined
  if (view) {
    // The entry names a view, so the step latches THAT view — the same call
    // the drawer row makes. Running `onOpen` here instead would discard the
    // latch it just needs, which is how Back out of Skills used to land on
    // Plugins.
    view.open()
  } else {
    // A plain open — "the room I was in", not "the row I clicked" — so it
    // discards stale deep-link latches the way a rail glyph does. Without this
    // a latch left by a dispatch that never mounted could reroute Back to a
    // different view than the entry names.
    surface?.onOpen?.()
  }
  // Opening the door sets the surface without touching the workspace under it.
  store.openGlobalSurface(entry.id, target)
}
