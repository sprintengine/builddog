import { createMountedTerminals } from './mountedTerminals'

/**
 * Which pane answers "Jump to Previous/Next Prompt".
 *
 * A SIBLING list rather than a field on the find entry, because the two are
 * registered by different owners at different times: `useTerminalFind` owns the
 * find bar and registers from the hook, while prompt navigation belongs to the
 * pane's terminal and its OSC 133 marks and registers from the mount effect
 * that builds them. Folding one into the other would tie a hook's lifecycle to
 * a terminal's.
 *
 * Only `shell` panes register. An agent pane runs a CLI rather than a prompt
 * and is never sent the shell integration that emits the marks.
 */
export const TERMINAL_PROMPT_PREVIOUS_COMMAND = 'terminal.promptPrevious'
export const TERMINAL_PROMPT_NEXT_COMMAND = 'terminal.promptNext'

export type TerminalPromptDirection = 'previous' | 'next'

export type MountedTerminalPromptNavigation = {
  /** The workspace this pane belongs to; null panes answer only by holding focus. */
  workspaceId: string | null
  /** True while this pane (its terminal or its own chrome) holds the keyboard. */
  isFocused: () => boolean
  /** Scrolls to the neighbouring prompt; false when there is none that way. */
  scrollToPrompt: (direction: TerminalPromptDirection) => boolean
}

const mountedPromptNavigations = createMountedTerminals<MountedTerminalPromptNavigation>(
  (commandId, activeWorkspaceId) => {
    if (commandId === TERMINAL_PROMPT_PREVIOUS_COMMAND) respondToTerminalPromptNavigation(activeWorkspaceId, 'previous')
    if (commandId === TERMINAL_PROMPT_NEXT_COMMAND) respondToTerminalPromptNavigation(activeWorkspaceId, 'next')
  },
)

/** Jumps the prompt in the pane that answers; null when none is mounted. */
export function respondToTerminalPromptNavigation(
  activeWorkspaceId: string | null,
  direction: TerminalPromptDirection,
): MountedTerminalPromptNavigation | null {
  const responder = mountedPromptNavigations.responder(activeWorkspaceId)
  responder?.scrollToPrompt(direction)
  return responder
}

export const registerMountedTerminalPromptNavigation = mountedPromptNavigations.register

/** Test seam: the responder list is module state, so a test must be able to empty it. */
export const resetMountedTerminalPromptNavigations = mountedPromptNavigations.reset
