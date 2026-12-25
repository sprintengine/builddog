import { createMountedTerminals } from './mountedTerminals'

export const TERMINAL_FIND_COMMAND = 'terminal.find'

export type MountedTerminalFind = {
  /** The workspace this pane belongs to. */
  workspaceId: string
  /** True while this pane (its terminal or its find bar) holds the keyboard. */
  isFocused: () => boolean
  /** Show the find bar and put the caret in it, keeping any existing query. */
  openFind: () => void
}

const mountedTerminalFinds = createMountedTerminals<MountedTerminalFind>((commandId, activeWorkspaceId) => {
  if (commandId === TERMINAL_FIND_COMMAND) respondToTerminalFind(activeWorkspaceId)
})

/** Opens the find bar of the pane that answers "Find in Terminal"; null when none is mounted. */
export function respondToTerminalFind(activeWorkspaceId: string | null): MountedTerminalFind | null {
  const responder = mountedTerminalFinds.responder(activeWorkspaceId)
  responder?.openFind()
  return responder
}

export const registerMountedTerminalFind = mountedTerminalFinds.register

/** Test seam: the responder list is module state, so a test must be able to empty it. */
export const resetMountedTerminalFinds = mountedTerminalFinds.reset
