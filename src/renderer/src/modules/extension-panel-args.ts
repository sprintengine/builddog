// What an extension's panel was opened with (`extension.open`'s and
// `studio.openPanel`'s `args`), kept by this window for the pane tab it opened
// until the panel takes it.
//
// Each open hands the argument over once. A panel that is running and has
// been sent `hello` is told it at once (`open`), and nothing is kept. Before
// that, the argument waits for the panel's `hello`, which takes it. So a frame
// that is drawn again later (a development folder's save, a tab moved) starts
// with no argument, rather than going back to what an agent once asked it to
// show. An open without an argument clears one that is still waiting.
//
// Kept in memory by the tab's id, and nowhere else. The saved layout never
// carries it, so a tab restored when BuildDog starts again opens with none. An
// argument still waiting when its tab closes is dropped (`prunePanelOpenArgs`).

import type { JsonValue } from '../../../../packages/extension-sdk/src/json-value'

// Arguments wait only until their panel says hello, so a few are ever kept.
// Past this, the oldest of a tab that is no longer open makes way; a tab that
// is still open never loses its argument.
const MAX_ENTRIES = 64

const waiting = new Map<string, JsonValue>()
const listeners = new Map<string, Set<(args: JsonValue) => boolean>>()

/**
 * Hand the pane tab `tabId` what its panel was opened with: told to the panel
 * if it runs, and kept for its `hello` if it does not run yet. Undefined
 * clears an argument still waiting. `isOpen` says whether a tab is still in
 * a pane, for making room.
 */
export function offerPanelOpenArgs(
  tabId: string,
  args: JsonValue | undefined,
  isOpen: (tabId: string) => boolean = () => true,
): void {
  waiting.delete(tabId)
  if (args === undefined) return
  // A running panel that took it has it; nothing is kept for a later frame.
  let taken = false
  for (const listener of [...(listeners.get(tabId) ?? [])]) taken = listener(args) || taken
  if (taken) return
  waiting.set(tabId, args)
  for (const id of [...waiting.keys()]) {
    if (waiting.size <= MAX_ENTRIES) break
    if (id !== tabId && !isOpen(id)) waiting.delete(id)
  }
}

/** The argument waiting for the tab's panel, taken: the next frame of the same tab has none. */
export function takePanelOpenArgs(tabId: string): JsonValue | undefined {
  const args = waiting.get(tabId)
  waiting.delete(tabId)
  return args
}

/**
 * Hear each argument the tab is handed while its panel runs. The listener
 * answers whether the panel took it (it was sent `hello`); one that did not
 * leaves it waiting for `hello`. Returns the stop.
 */
export function onPanelOpenArgs(tabId: string, listener: (args: JsonValue) => boolean): () => void {
  let set = listeners.get(tabId)
  if (!set) listeners.set(tabId, (set = new Set()))
  set.add(listener)
  return () => {
    set.delete(listener)
    if (set.size === 0 && listeners.get(tabId) === set) listeners.delete(tabId)
  }
}

/** Whether any argument is waiting: a store change need not be looked at otherwise. */
export function hasWaitingPanelOpenArgs(): boolean {
  return waiting.size > 0
}

/** Drop the arguments of tabs that are no longer open. */
export function prunePanelOpenArgs(isOpen: (tabId: string) => boolean): void {
  for (const id of [...waiting.keys()]) if (!isOpen(id)) waiting.delete(id)
}

/** For tests: forget every argument. */
export function resetPanelOpenArgs(): void {
  waiting.clear()
  listeners.clear()
}
