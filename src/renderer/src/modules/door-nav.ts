import { useSyncExternalStore } from 'react'

import {
  doorNavProblem,
  normalizeDoorNav,
  type ExtensionDoorNav,
  type ExtensionDoorNavEventName,
  type ExtensionDoorNavEvents,
} from '../../../../packages/extension-sdk/src/door-nav'
import type { JoinedDoorNav } from '../../../../packages/surface-reader/src/door-nav-join'
import { extensionSurfaceId } from '../../../shared/modules/extension-ids'
import { onExtensionRetired } from './extension-surfaces'

// The lists that doors keep in the window's sidebar (`"sidebar": true`), by the
// door's surface id. The door's frame sets its list with `studio.nav.set`, and
// the sidebar draws it while the door is open (DoorNavRail.tsx). The list is
// kept here after the door closes, so the next open shows it at once, before
// the frame has loaded and set it again.
//
// The last list that each door set is also remembered in the window's local
// storage, so that it outlives a restart. Resting on a door's rail glyph shows
// it in the rail's pop-out (sidebarHoverReveal.tsx) before the door has been
// opened in this session, and the door's first open shows it at once too.
//
// What the person does with the list (a row pressed, the "New …" row, an item
// of a row's right-click menu) is sent to the door's frame through the bridge
// that the frame attached. Nothing pressed is lost while the frame is still
// loading: it waits here for the frame to attach, and the bridge holds it
// until the frame has been greeted.
//
// A module-level map with listeners, like surfaceView.ts: the rail and the
// frame's mount are far apart in the tree.

type DoorNavEntry = {
  /** A frame's list, or one that the window joined from several servers, whose rows may be away. */
  nav: JoinedDoorNav | null
  /** Rises each time the person uses the list, so that a phone-width window can show the page. */
  presses: number
}

type Send = <E extends ExtensionDoorNavEventName>(event: E, payload: ExtensionDoorNavEvents[E]) => void

const entries = new Map<string, DoorNavEntry>()
const frames = new Map<string, Send>()
const waiting = new Map<string, Array<{ event: ExtensionDoorNavEventName; payload: unknown }>>()
const listeners = new Set<() => void>()
const EMPTY: DoorNavEntry = { nav: null, presses: 0 }

/** The most uses of a list that wait for a frame that has not attached yet. */
const MAX_WAITING = 16

function changed(): void {
  for (const listener of [...listeners]) listener()
}

function entryOf(surfaceId: string): DoorNavEntry {
  const entry = entries.get(surfaceId)
  if (entry) return entry
  const stored = storedNav(surfaceId)
  if (!stored) return EMPTY
  const loaded = { nav: stored, presses: 0 }
  entries.set(surfaceId, loaded)
  return loaded
}

// Where each door's last list is remembered, by its surface id.
const STORED_PREFIX = 'door-nav:'
/** A list larger than this is not remembered: it would crowd the window's storage. */
const MAX_STORED_CHARS = 64 * 1024
// What was last written for each door, so an unchanged list is not written again.
const written = new Map<string, string>()
// Doors whose storage has been read and held nothing, so it is not read again.
const absent = new Set<string>()

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}

function storedNav(surfaceId: string): ExtensionDoorNav | null {
  if (absent.has(surfaceId)) return null
  const nav = readStoredNav(surfaceId)
  if (!nav) absent.add(surfaceId)
  return nav
}

function readStoredNav(surfaceId: string): ExtensionDoorNav | null {
  try {
    const raw = storage()?.getItem(STORED_PREFIX + surfaceId) ?? null
    if (!raw) return null
    const value: unknown = JSON.parse(raw)
    // Checked as a frame's list is: the storage is the window's, but nothing
    // read back from it is trusted to be the shape that was written.
    if (doorNavProblem(value) !== null) return null
    written.set(surfaceId, raw)
    return normalizeDoorNav(value as ExtensionDoorNav)
  } catch {
    return null
  }
}

function rememberNav(surfaceId: string, nav: JoinedDoorNav): void {
  const raw = JSON.stringify(nav)
  absent.delete(surfaceId)
  if (written.get(surfaceId) === raw) return
  written.set(surfaceId, raw)
  try {
    if (raw.length > MAX_STORED_CHARS) storage()?.removeItem(STORED_PREFIX + surfaceId)
    else storage()?.setItem(STORED_PREFIX + surfaceId, raw)
  } catch {
    // Storage that is full or refused only costs the list after a restart.
  }
}

export function getDoorNav(surfaceId: string): DoorNavEntry {
  return entryOf(surfaceId)
}

export function subscribeDoorNav(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Whether a door has a list to show in the rail's pop-out. */
export function useDoorHasNav(surfaceId: string): boolean {
  return useSyncExternalStore(
    subscribeDoorNav,
    () => (entryOf(surfaceId).nav?.items.length ?? 0) > 0,
    () => false,
  )
}

/** A door's list and how often it was used, as a subscription. */
export function useDoorNav(surfaceId: string): DoorNavEntry {
  return useSyncExternalStore(
    subscribeDoorNav,
    () => entryOf(surfaceId),
    () => EMPTY,
  )
}

/** The door's frame set its list (already checked and normalized), or the window joined one. */
export function setDoorNav(surfaceId: string, nav: JoinedDoorNav): void {
  entries.set(surfaceId, { ...entryOf(surfaceId), nav })
  rememberNav(surfaceId, nav)
  changed()
}

/** The door's frame, or the person, selected a row, or none. */
export function selectDoorNavRow(surfaceId: string, id: string | null): void {
  const entry = entryOf(surfaceId)
  const nav = entry.nav ?? { items: [] }
  if ((nav.selected ?? null) === id && entry.nav) return
  entries.set(surfaceId, { ...entry, nav: { ...nav, selected: id } })
  changed()
}

function tell<E extends ExtensionDoorNavEventName>(surfaceId: string, event: E, payload: ExtensionDoorNavEvents[E]) {
  const entry = entryOf(surfaceId)
  entries.set(surfaceId, { ...entry, presses: entry.presses + 1 })
  const send = frames.get(surfaceId)
  if (send) send(event, payload)
  else {
    const queue = waiting.get(surfaceId) ?? []
    if (queue.length >= MAX_WAITING) queue.shift()
    queue.push({ event, payload })
    waiting.set(surfaceId, queue)
  }
  changed()
}

/** The person pressed a row: it is selected, and the frame hears `nav.select`. */
export function pressDoorNavRow(surfaceId: string, id: string): void {
  const entry = entryOf(surfaceId)
  if (entry.nav) entries.set(surfaceId, { ...entry, nav: { ...entry.nav, selected: id } })
  tell(surfaceId, 'nav.select', { id })
}

/** The person pressed the list's `create` row: the frame hears `nav.create`. */
export function pressDoorNavCreate(surfaceId: string): void {
  tell(surfaceId, 'nav.create', {})
}

/** The person chose `action` in row `id`'s right-click menu: the frame hears `nav.menu`. */
export function chooseDoorNavMenu(surfaceId: string, id: string, action: string): void {
  tell(surfaceId, 'nav.menu', { id, action })
}

/**
 * The door's frame is drawn and listens: what the person does with the list
 * is sent through `send` until the returned detach. What was pressed before
 * it attached is sent now. `row` is a row that the frame is told first, as
 * `nav.select`, unless what waits for it starts by choosing a row itself.
 */
export function attachDoorNavFrame(surfaceId: string, send: Send, row?: string | null): () => void {
  frames.set(surfaceId, send)
  const queue = waiting.get(surfaceId)
  waiting.delete(surfaceId)
  const first = queue?.[0]?.event
  if (row && first !== 'nav.select' && first !== 'nav.create') send('nav.select', { id: row })
  for (const held of queue ?? []) send(held.event, held.payload as never)
  return () => {
    if (frames.get(surfaceId) === send) frames.delete(surfaceId)
  }
}

/**
 * An extension taken out of the window (uninstalled, switched off, no longer
 * approved, or changed and about to be registered again) takes its doors'
 * lists out of the window. The remembered copies stay: an extension that is
 * changed or switched back on shows its last lists again, and one that is gone
 * has no door to show them in.
 */
export function forgetDoorNavs(extensionKey: string): void {
  const prefix = extensionSurfaceId(extensionKey, '')
  let any = false
  for (const id of [...entries.keys()]) {
    if (!id.startsWith(prefix)) continue
    entries.delete(id)
    waiting.delete(id)
    any = true
  }
  if (any) changed()
}

onExtensionRetired(forgetDoorNavs)

/** For tests: forget every list. */
export function resetDoorNavs(): void {
  const store = storage()
  if (store) {
    const keys = Array.from({ length: store.length }, (_, index) => store.key(index))
    for (const key of keys) if (key?.startsWith(STORED_PREFIX)) store.removeItem(key)
  }
  written.clear()
  absent.clear()
  entries.clear()
  frames.clear()
  waiting.clear()
  changed()
}
