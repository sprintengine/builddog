// The window's own tab focus, apart from any extension's host. A surface
// panel whose extension another machine runs has no host in this window, and
// a press in it still brings a chat of this window to the front. The window
// sets it once its store has loaded (modules/index.ts), with the same
// focuser that the extensions' hosts use. This file imports nothing at run
// time, so a pane that reads it adds nothing to what the window loads first.

import type { ModuleFocusTabInput, ModuleTabFocuser, WindowOpener } from './workspace-tabs'

let focuser: ModuleTabFocuser | null = null
let layerOf: (workspaceId: string) => string | null = () => null
type PairedSubagentOpener = (target: { workspaceId: string; agentId: string }) => Promise<string | null>
let openPairedSubagent: PairedSubagentOpener = () => Promise.resolve(null)

/**
 * `layerOfChat` answers the layer that the window shows a chat as, by whatever names the chat. `pairedSubagent`
 * opens a sub-agent of a paired machine's chat that the window holds, which that machine has to be asked about.
 */
export function setWindowTabFocuser(
  next: ModuleTabFocuser,
  layerOfChat: (workspaceId: string) => string | null,
  pairedSubagent: PairedSubagentOpener,
): void {
  focuser = next
  layerOf = layerOfChat
  openPairedSubagent = pairedSubagent
}

/** Brings a chat or a file that this window holds to the front. False when it holds none, or before the window is ready. */
export function focusWindowTab(input: ModuleFocusTabInput): boolean {
  return focuser?.(input) ?? false
}

/** Brings a chat that this window holds to the front, and answers the layer it is shown as; null when it holds none. */
export async function focusWindowChat(target: { workspaceId: string; agentId: string }): Promise<string | null> {
  if (!focusWindowTab({ workspaceId: target.workspaceId, kind: 'chat', id: target.agentId }))
    return openPairedSubagent(target)
  return layerOf(target.workspaceId)
}

/** The layer that this window shows a chat as, by its layer or its address; null when it does not hold the chat. */
export function windowLayerOfChat(workspaceId: string): string | null {
  return layerOf(workspaceId)
}

// What the window opens for a surface that names a chat or a file of any
// workspace on this machine, such as a door, which is in no workspace
// (createWindowOpener in workspace-tabs.ts). The window sets it with the tab
// focuser (modules/index.ts).
let opener: WindowOpener | null = null

export function setWindowOpener(next: WindowOpener): void {
  opener = next
}

/**
 * Opens a chat of any workspace on this machine in this window, and answers the layer it is shown as. Null when
 * there is none, or before the window is ready.
 */
export async function openWindowChat(target: { workspaceId: string; agentId: string }): Promise<string | null> {
  return (await opener?.chat(target)) ? layerOf(target.workspaceId) : null
}

// What the window opens for a door that runs on another machine (a WSL
// distribution, an SSH machine, or one that a paired desktop carries) when it
// names one of that machine's chats: the chat, as its sidebar row opens it.
// WorkspaceManager sets it once it can open such a chat.
type RouteChatOpener = (target: { route: string; workspaceId: string; agentId: string }) => Promise<string | null>
let routeChatOpener: RouteChatOpener | null = null

export function setWindowRouteChatOpener(next: RouteChatOpener | null): void {
  routeChatOpener = next
}

/**
 * Opens a chat that the machine at `route` lists, in this window, and answers the layer it is shown as. Null when
 * the machine lists none, or before the window is ready.
 */
export function openWindowChatOn(target: {
  route: string
  workspaceId: string
  agentId: string
}): Promise<string | null> {
  return routeChatOpener?.(target) ?? Promise.resolve(null)
}

/** Opens a file of any workspace on this machine in this window. False when there is none, or before the window is ready. */
export function openWindowFile(target: {
  workspaceId: string
  path: string
  line?: number
  column?: number
}): Promise<boolean> {
  return opener?.file(target) ?? Promise.resolve(false)
}
