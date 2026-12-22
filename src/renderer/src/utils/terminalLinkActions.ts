import { basename } from './paths'
import { isMachinePath } from '../../../shared/machine-paths'
import { copy as appCopy } from '../../../shared/copy'

// What a clicked terminal link offers, as pure data.
//
// Clicking a terminal link used to fire one hard-wired action: a file path went
// straight to `openFileSurface` (which itself picks an editor tab or a pop-out
// window from a sticky preference the user set months ago by dragging a tab out),
// and an http link went straight to the OS browser. Both were unilateral. Now the
// click opens a chooser, and this module is the chooser's decision — hookless and
// DOM-free so the ordering rules are testable without a renderer.
//
// The ordering rule: the lead item is the one the path IS. An HTML file leads
// with "Open in browser", anything else with "Open in editor". An action that cannot apply is ABSENT, never rendered greyed.

export type TerminalLinkTarget =
  | {
      kind: 'file'
      /** Absolute, already resolved against the execution/workspace root. */
      resolvedPath: string
      isDirectory: boolean
      /** Project root the path may be relative to; null when the workspace has no folder. */
      workspaceRoot: string | null
    }
  | { kind: 'url'; url: string }

export type TerminalLinkActionId =
  | 'open-browser'
  | 'open-editor'
  | 'open-popout'
  | 'reveal-files'
  | 'reveal-system'
  | 'copy-path'
  | 'open-url'
  | 'copy-url'

export type TerminalLinkAction = {
  id: TerminalLinkActionId
  label: string
  /** Renders a MenuDivider above this item — one rule between "open" and "locate". */
  startsGroup?: boolean
}

export function isHtmlPath(resolvedPath: string): boolean {
  return /\.html?$/iu.test(basename(resolvedPath))
}

export type TerminalLinkMenuOptions = {
  /**
   * The system file manager's reveal, by the name the platform gives it
   * ("Reveal in Finder", "Show in Explorer"). Offered only where the path is
   * on this computer and the shell can open the file manager: a chat's file
   * on this disk, never a terminal's on an SSH machine or a browser tab's.
   */
  revealInSystemLabel?: string
}

/**
 * The ordered menu for a clicked link. Every list ends with the "locate" group
 * (`Reveal in Files`, the system file manager where offered, `Copy path`),
 * which is the only group a directory gets.
 */
export function terminalLinkActions(
  target: TerminalLinkTarget,
  options: TerminalLinkMenuOptions = {},
): TerminalLinkAction[] {
  if (target.kind === 'url') {
    return [
      { id: 'open-url', label: appCopy.utils.terminalLinkActions.openInBrowser },
      { id: 'copy-url', label: appCopy.utils.terminalLinkActions.copyLink },
    ]
  }

  const locate: TerminalLinkAction[] = [
    { id: 'reveal-files', label: appCopy.utils.terminalLinkActions.revealInFiles, startsGroup: true },
    ...(options.revealInSystemLabel ? [{ id: 'reveal-system' as const, label: options.revealInSystemLabel }] : []),
    { id: 'copy-path', label: appCopy.utils.terminalLinkActions.copyPath },
  ]

  // A directory has no content to render — reveal and copy are all it can do.
  if (target.isDirectory) {
    return [{ ...locate[0], startsGroup: false }, ...locate.slice(1)]
  }

  const open: TerminalLinkAction[] = [
    { id: 'open-editor', label: appCopy.utils.terminalLinkActions.openInEditor },
    { id: 'open-popout', label: appCopy.utils.terminalLinkActions.openInPopOutWindow },
  ]

  // The system browser reads this computer's files, not another machine's.
  if (isHtmlPath(target.resolvedPath) && !isMachinePath(target.resolvedPath)) {
    return [{ id: 'open-browser', label: appCopy.utils.terminalLinkActions.openInBrowser }, ...open, ...locate]
  }
  return [...open, ...locate]
}
