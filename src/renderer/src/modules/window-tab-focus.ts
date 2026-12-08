// The window's own tab focus, apart from any extension's host. A surface
// panel whose extension another machine runs has no host in this window, and
// a press in it still brings a chat of this window to the front. The window
// sets it once its store has loaded (modules/index.ts), with the same
// focuser that the extensions' hosts use. This file imports nothing at run
// time, so a pane that reads it adds nothing to what the window loads first.

import type { ModuleFocusTabInput, ModuleTabFocuser } from './workspace-tabs'

let focuser: ModuleTabFocuser | null = null

export function setWindowTabFocuser(next: ModuleTabFocuser): void {
  focuser = next
}

/** Brings a chat or a file that this window holds to the front. False when it holds none, or before the window is ready. */
export function focusWindowTab(input: ModuleFocusTabInput): boolean {
  return focuser?.(input) ?? false
}
