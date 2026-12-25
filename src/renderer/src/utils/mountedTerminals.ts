import { selectActiveWorkspaceId } from '../store/windowChatViews'
import { useWorkspaceStore } from '../store/workspaceStore'
import { PANEL_COMMAND_EVENT } from './panelCommands'

type MountedTerminal = {
  /** The workspace this pane belongs to; null panes answer only by holding focus. */
  workspaceId: string | null
  /** True while this pane (its terminal or its own chrome) holds the keyboard. */
  isFocused: () => boolean
}

/**
 * Which mounted terminal answers a command.
 *
 * Terminal commands are dispatched at the window (a keystroke through
 * `RendererCommandDispatcher`), and several terminals are mounted at once: the
 * background workspaces' panes stay in the tree. Exactly one responds: the pane
 * holding focus, failing that the most recently mounted pane in the active
 * workspace. Find and the prompt jump share this election, because a find bar
 * that opened in one pane while the jump moved another would be a bug nobody
 * could describe.
 *
 * Each list keeps ONE window listener, installed when its first pane registers
 * and removed when its last unregisters: a listener per pane would run the
 * election once per mounted terminal.
 */
export function createMountedTerminals<T extends MountedTerminal>(
  onCommand: (commandId: string | undefined, activeWorkspaceId: string | null) => void,
) {
  const entries: T[] = []

  // The active workspace is read at dispatch time rather than captured, so a
  // pane registered before the user switched workspaces does not answer for the
  // one they are looking at now.
  const listener = (event: Event): void =>
    onCommand((event as CustomEvent<{ id?: string }>).detail?.id, selectActiveWorkspaceId(useWorkspaceStore.getState()))

  return {
    /** The pane that should answer, or null when none is mounted. */
    responder: (activeWorkspaceId: string | null): T | null =>
      entries.find((entry) => entry.isFocused()) ??
      entries.findLast((entry) => entry.workspaceId !== null && entry.workspaceId === activeWorkspaceId) ??
      null,
    /** Registers a mounted pane as a possible responder; returns the unregister. */
    register: (entry: T): (() => void) => {
      if (entries.length === 0) window.addEventListener(PANEL_COMMAND_EVENT, listener)
      entries.push(entry)
      return () => {
        const index = entries.indexOf(entry)
        if (index >= 0) entries.splice(index, 1)
        if (entries.length === 0) window.removeEventListener(PANEL_COMMAND_EVENT, listener)
      }
    },
    reset: (): void => {
      entries.length = 0
      window.removeEventListener(PANEL_COMMAND_EVENT, listener)
    },
  }
}
