import type { WindowAtPoint } from '../../../../shared/ipc/window'
import { windowTakesTab, type DraggedTab } from './tabDropTarget'

// What a tab that is being dragged says about itself to the other windows of
// the app, so that the window where it would land can light up while the tab
// is over it (`TabDropOutline.tsx`).
//
// While a drag is over a window, the window can read the names of the drag's
// types but not the data under them. So the tab is written into the name of a
// type of its own, as hex, which keeps the name in lower case: the browser
// lowers the case of every type name. The data under that type is empty.

const TAB_DRAG_SIGNAL_PREFIX = 'application/x-builddog-tab-drag.'

export type TabDragSignal = {
  tab: DraggedTab
  /** The chat that the tab belongs to. */
  workspaceId: string
  /** The id of the workspace window that the tab came from. */
  windowId: string
}

/** A window of the app that a tab may be let go over: what main calls it, and the chat a pop-out holds. */
export type DropWindow = { at: WindowAtPoint; workspaceId: string | null }

function toHex(text: string): string {
  return Array.from(new TextEncoder().encode(text), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function fromHex(hex: string): string | null {
  if (hex.length % 2 !== 0 || !/^[0-9a-f]*$/u.test(hex)) return null
  const bytes = new Uint8Array(hex.length / 2)
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(hex.slice(index * 2, index * 2 + 2), 16)
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}

function readTab(value: unknown): DraggedTab | null {
  if (!value || typeof value !== 'object') return null
  const tab = value as Record<string, unknown>
  if (tab.kind === 'file') return tab.onServer === true ? { kind: 'file', onServer: true } : { kind: 'file' }
  if (tab.kind === 'chat') return { kind: 'chat' }
  if (tab.kind === 'tool' && typeof tab.paneTabId === 'string' && typeof tab.poppedOut === 'boolean')
    return { kind: 'tool', paneTabId: tab.paneTabId, poppedOut: tab.poppedOut }
  return null
}

/** The name of the type that carries the tab. */
export function tabDragSignalType(signal: TabDragSignal): string {
  return TAB_DRAG_SIGNAL_PREFIX + toHex(JSON.stringify(signal))
}

/** The tab that a drag carries, read from the names of its types; null when it carries none. */
export function readTabDragSignal(types: readonly string[]): TabDragSignal | null {
  const type = types.find((candidate) => candidate.startsWith(TAB_DRAG_SIGNAL_PREFIX))
  if (!type) return null
  const json = fromHex(type.slice(TAB_DRAG_SIGNAL_PREFIX.length))
  if (json === null) return null
  try {
    const parsed = JSON.parse(json) as Record<string, unknown>
    const tab = readTab(parsed.tab)
    if (!tab || typeof parsed.workspaceId !== 'string' || typeof parsed.windowId !== 'string') return null
    return { tab, workspaceId: parsed.workspaceId, windowId: parsed.windowId }
  } catch {
    return null
  }
}

/**
 * Whether a drag carries a tab of another window. The window that the tab came
 * from decides where it goes when its drag ends (`tabDropTarget.ts`), so a
 * drop target in this window leaves it alone, or the tab would go twice.
 */
export function isTabOfAnotherWindow(types: readonly string[], windowId: string): boolean {
  const signal = readTabDragSignal(types)
  return signal !== null && signal.windowId !== windowId
}

/**
 * Whether this window takes the tab that a drag with these types carries, by
 * the same rule that decides where the tab goes when it is let go. A pop-out
 * window takes a tool of the chat whose tabs it holds.
 */
export function windowTakesDrag(types: readonly string[], self: DropWindow): boolean {
  const signal = readTabDragSignal(types)
  if (!signal) return false
  const { at } = self
  return windowTakesTab(signal.tab, at, {
    ownWindowId: signal.windowId,
    isPopOutOfChat: (popOutId) =>
      at.kind === 'pane' && at.popOutId === popOutId && self.workspaceId === signal.workspaceId,
  })
}
