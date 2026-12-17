import { useSyncExternalStore } from 'react'

import type {
  ExtensionDoorNav,
  ExtensionDoorNavEventName,
  ExtensionDoorNavEvents,
} from '../../../../packages/extension-sdk/src/door-nav'
import { extensionSurfaceId } from '../../../shared/modules/extension-ids'
import { onExtensionRetired } from './extension-surfaces'

// The lists that doors keep in the window's sidebar (`"sidebar": true`), by the
// door's surface id. The door's frame sets its list with `studio.nav.set`, and
// the sidebar draws it while the door is open (DoorNavRail.tsx). The list is
// kept here after the door closes, for as long as the window is open, so the
// next open shows it at once, before the frame has loaded and set it again.
//
// What the person does with the list (a row pressed, the "New …" row, an item
// of a row's right-click menu) is sent to the door's frame through the bridge
// that the frame attached. Nothing pressed is lost while the frame is still
// loading: it waits here for the frame to attach, and the bridge holds it
// until the frame has been greeted.
//
// A module-level map with listeners, like surfaceView.ts: the rail and the
// frame's mount are far apart in the tree, and the list is window state that
// is never persisted.

type DoorNavEntry = {
  nav: ExtensionDoorNav | null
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
  return entries.get(surfaceId) ?? EMPTY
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

/** A door's list and how often it was used, as a subscription. */
export function useDoorNav(surfaceId: string): DoorNavEntry {
  return useSyncExternalStore(
    subscribeDoorNav,
    () => entryOf(surfaceId),
    () => EMPTY,
  )
}

/** The door's frame set its list (already checked and normalized). */
export function setDoorNav(surfaceId: string, nav: ExtensionDoorNav): void {
  entries.set(surfaceId, { ...entryOf(surfaceId), nav })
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
 * it attached is sent now.
 */
export function attachDoorNavFrame(surfaceId: string, send: Send): () => void {
  frames.set(surfaceId, send)
  const queue = waiting.get(surfaceId)
  waiting.delete(surfaceId)
  for (const held of queue ?? []) send(held.event, held.payload as never)
  return () => {
    if (frames.get(surfaceId) === send) frames.delete(surfaceId)
  }
}

/** An extension taken out of the window (uninstalled, switched off, no longer approved) takes its doors' lists. */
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
  entries.clear()
  frames.clear()
  waiting.clear()
  changed()
}
