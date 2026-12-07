// What an extension's panel was opened with (`extension.open`'s and
// `studio.openPanel`'s `args`), kept by this window for the pane tab it opened:
// the panel reads it when its frame starts, and hears a later one while it is
// open (`open`).
//
// Kept in memory by the tab's id, and nowhere else. The saved layout never
// carries it, so a tab restored when BuildDog starts again opens with none,
// and a tab the person closes takes it with it: a tab opened later has
// another id. A redraw of the same tab (a development folder's save, a
// frame drawn again) is handed it again.

import type { JsonValue } from '../../../../packages/extension-sdk/src/json-value'

// Tabs are few; a bound keeps closed tabs' arguments from piling up for the session.
const MAX_ENTRIES = 64

const entries = new Map<string, JsonValue>()
const listeners = new Map<string, Set<(args: JsonValue) => void>>()

/** Hand the pane tab `tabId` an argument: kept for when its panel starts, and told to it if it runs. */
export function setPanelOpenArgs(tabId: string, args: JsonValue): void {
  entries.delete(tabId)
  entries.set(tabId, args)
  while (entries.size > MAX_ENTRIES) {
    const oldest = entries.keys().next().value
    if (oldest === undefined) break
    entries.delete(oldest)
  }
  for (const listener of [...(listeners.get(tabId) ?? [])]) listener(args)
}

/** What the pane tab's panel was last opened with, or undefined. */
export function panelOpenArgs(tabId: string): JsonValue | undefined {
  return entries.get(tabId)
}

/** Hear each argument the tab is handed from now on; returns the stop. */
export function onPanelOpenArgs(tabId: string, listener: (args: JsonValue) => void): () => void {
  let set = listeners.get(tabId)
  if (!set) listeners.set(tabId, (set = new Set()))
  set.add(listener)
  return () => {
    set.delete(listener)
    if (set.size === 0 && listeners.get(tabId) === set) listeners.delete(tabId)
  }
}

/** For tests: forget every argument. */
export function resetPanelOpenArgs(): void {
  entries.clear()
  listeners.clear()
}
