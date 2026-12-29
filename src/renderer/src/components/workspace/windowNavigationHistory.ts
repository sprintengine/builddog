// A window's Back and Forward: where the window is (the page and the sidebar
// beside it), the history of where it has been, and stepping back to one of
// those places. The stack itself is `utils/workspaceNavigationHistory.ts`;
// this is the window's side of it, kept out of WorkspaceManager so the step and
// the restore can be driven against the real store in a test.
//
// The rule (owner, 2026-12-03): one history entry holds the sidebar and the
// page together, so Back always restores both. The sidebar follows from the
// page (the chats beside every page but Settings, whose sections take its
// column), so restoring the page restores the sidebar with it.

import { useCallback, useEffect, useRef } from 'react'
import { getRendererHost } from '../../modules'
import {
  isExtensionsFilter,
  PROJECTS_SURFACE_ID,
  RESIDENTS_SURFACE_ID,
  SETTINGS_SURFACE_ID,
  USAGE_SURFACE_ID,
} from '../../store/slices/settingsSlice'
import { EXTENSIONS_PAGE_SURFACE_ID } from './extensionsPage'
import { SCHEDULED_AGENTS_SURFACE_ID } from './scheduled/scheduledAgentsPlace'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { settingsPageView } from '../settings/settingsSections'
import {
  goToProjectsPlace,
  projectsPlaceOfView,
  projectsPlaceView,
  type ProjectsPlace,
} from '../projects/projectsPlace'
import { restoreBoardLocation } from '../panels/agentChat/subagentViewStack'
import {
  EMPTY_WORKSPACE_NAVIGATION_HISTORY,
  NEW_CHAT_NAV_ENTRY,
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
}

/**
 * The window's current location. A door takes precedence over the workspace
 * it overlays (the door is what you are looking at), then New chat over its
 * workspace for the same reason, so opening or leaving either is itself a
 * visit. Null only before anything is active.
 */
export function windowNavLocation(input: WindowNavLocationInput): NavHistoryEntry | null {
  if (input.surfaceId) {
    // The view is part of the location for a door that has views: an entry
    // that named only the door could not step back into the others.
    return { kind: 'surface', id: input.surfaceId, ...(input.surfaceView ? { view: input.surfaceView } : {}) }
  }
  if (input.newChatOpen) return NEW_CHAT_NAV_ENTRY
  if (input.workspaceId)
    return {
      kind: 'workspace',
      id: input.workspaceId,
      ...(input.workspaceView ? { view: input.workspaceView } : {}),
    }
  return null
}

/**
 * The view of the open door, as history names it. Settings' view is its
 * section, and the Extensions page's view is its filter. The store holds both
 * (each page writes it back as the person moves), so the location and the page
 * change in one render. The Projects page's view is the project it is on.
 * Every other door publishes its own view (`surfaceView.ts`).
 */
export function navSurfaceView(input: {
  readonly surfaceId: string | null
  readonly publishedView: string | null
  readonly settingsSection: string | null
  readonly extensionsFilter?: string | null
  readonly projectsPlace?: ProjectsPlace | null
}): string | null {
  if (input.surfaceId === SETTINGS_SURFACE_ID) return settingsPageView(input.settingsSection)
  if (input.surfaceId === EXTENSIONS_PAGE_SURFACE_ID) return input.extensionsFilter ?? 'all'
  if (input.surfaceId === PROJECTS_SURFACE_ID) return projectsPlaceView(input.projectsPlace ?? null)
  return input.publishedView
}

/**
 * Whether the window's latest move stays in its history entry rather than
 * adding one: a Settings section reached with the arrow keys
 * (`sectionMovedInPlace`). Only while Settings is the page showing. The flag
 * is left set when the person leaves Settings, and read on any other page it
 * would fold that page's next move (a filter on the Extensions page, say)
 * into the entry before it.
 */
export function navMovesInPlace(state: {
  readonly activeGlobalSurface: string | null
  readonly settingsOverlay: { readonly sectionMovedInPlace?: boolean }
}): boolean {
  return state.activeGlobalSurface === SETTINGS_SURFACE_ID && state.settingsOverlay.sectionMovedInPlace === true
}

/**
 * Whether Back or Forward may step to a door's entry. The app's own pages (the
 * Extensions page, Settings and Usage) resolve from the app, never from the
 * registry, so they are always there; a module's door must still be
 * registered and its module on.
 */
export function surfaceEntryReachable(
  surfaceId: string,
  getSurface: (id: string) => { readonly moduleId: string } | undefined,
  moduleEnabled: (moduleId: string) => boolean,
): boolean {
  if (
    surfaceId === EXTENSIONS_PAGE_SURFACE_ID ||
    surfaceId === SETTINGS_SURFACE_ID ||
    surfaceId === USAGE_SURFACE_ID ||
    surfaceId === SCHEDULED_AGENTS_SURFACE_ID ||
    surfaceId === RESIDENTS_SURFACE_ID ||
    surfaceId === PROJECTS_SURFACE_ID
  ) {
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
  opts?: {
    /**
     * The change to `location` moves within the door showing rather than
     * being a stop of its own (Settings' sections walked with the arrow keys).
     */
    readonly inPlace?: boolean
  },
): (direction: -1 | 1, isReachable: (entry: NavHistoryEntry) => boolean) => NavHistoryEntry | null {
  const historyRef = useRef<WorkspaceNavigationHistory>(EMPTY_WORKSPACE_NAVIGATION_HISTORY)
  const locationRef = useRef(location)
  locationRef.current = location
  // Read when the location changes, in the same render that the store wrote
  // both in, so the flag always belongs to the change it describes.
  const inPlaceRef = useRef(opts?.inPlace === true)
  inPlaceRef.current = opts?.inPlace === true

  useEffect(() => {
    if (!location) return
    historyRef.current = recordNavigationVisit(historyRef.current, location, { inPlace: inPlaceRef.current })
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
 * Put the window back where `entry` was. The sidebar follows the page, so
 * restoring the page restores the sidebar beside it in the same render.
 */
export function showNavLocation(entry: NavHistoryEntry, deps: ShowNavLocationDeps): void {
  const store = useWorkspaceStore.getState()
  if (entry.kind === 'new-chat') {
    // Reopen on the parked draft (it closes any door itself).
    deps.openNewChat()
    return
  }
  // Stepping off New chat parks it — explicitly, because Back to the very
  // workspace it sits over changes no workspace id and would otherwise leave
  // the panel showing.
  deps.parkNewChat()
  if (entry.kind === 'workspace') {
    // Activating a workspace clears any open door as a side effect. The chat
    // goes back onto the board it showed then, or off any board.
    store.setActiveWorkspaceForWindow(deps.windowId, entry.id)
    restoreBoardLocation(entry.id, entry.view ?? null)
    return
  }
  if (entry.id === SETTINGS_SURFACE_ID) {
    // The Settings page's view is its section, held in the store: the page and
    // the section it was on come back in one change.
    store.openSettingsOverlay({ initialTab: entry.view ?? null })
    return
  }
  if (entry.id === EXTENSIONS_PAGE_SURFACE_ID) {
    // The Extensions page's view is its filter, held in the store. The search
    // is not part of the entry, so the one that the person last typed stays.
    if (isExtensionsFilter(entry.view)) store.setExtensionsPageFilter(entry.view)
    store.openGlobalSurface(entry.id)
    return
  }
  if (entry.id === PROJECTS_SURFACE_ID) goToProjectsPlace(projectsPlaceOfView(entry.view))
  const surface = getRendererHost().getGlobalSurface(entry.id)
  const view = entry.view ? surface?.views?.find((candidate) => candidate.id === entry.view) : undefined
  if (view) {
    // The entry names a view, so the step latches that view, the same call
    // a deep link makes. Running `onOpen` here instead would discard the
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
  store.openGlobalSurface(entry.id)
}
